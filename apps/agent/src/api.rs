use std::{
    borrow::Cow,
    net::{Ipv4Addr, TcpListener},
    sync::Arc,
    thread::{self, JoinHandle},
    time::Duration,
};

use anyhow::{Context, Result, ensure};
use axum::{
    Router,
    body::{Bytes, to_bytes},
    extract::{Request, State},
    http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde::Deserialize;
use serde_json::json;
use tokio::sync::oneshot;
use tracing::{info, warn};

use crate::{Event, Notify, hud, layers::{self, Layers, Rule, RulesSnapshot}, sites::{self, Access, Sites}};
use crate::protocol_generated::{
    HUD_LAYOUT_MAX_BYTES, HUD_LAYOUT_PATH, HUD_SETTINGS_MAX_BYTES, HUD_SETTINGS_PATH, HUD_STATUS_PATH,
};

// 4096 rules fit even when both 255-byte strings use six-byte JSON escapes.
const MAX_BODY: usize = 16 * 1024 * 1024;
const ORIGINS: [&str; 2] = ["http://localhost:3017", "http://127.0.0.1:3017"];

pub fn default_origins() -> Vec<String> {
    ORIGINS.into_iter().map(str::to_owned).collect()
}


#[derive(Clone)]
struct Api {
    layers: Arc<Layers>,
    hud: Arc<hud::Store>,
    notify: Notify,
    sites: Arc<Sites>,
    hosts: [String; 2],
}

pub struct Server {
    pub sites: Arc<Sites>,
    stop: Option<oneshot::Sender<()>>,
    thread: Option<JoinHandle<()>>,
}

impl Server {
    pub fn start(port: u16, origins: Vec<String>, layers: Arc<Layers>, hud: Arc<hud::Store>, notify: Notify) -> Result<Self> {
        ensure!(port != 0, "api_port must be nonzero");
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port))
            .with_context(|| format!("binding helper API to 127.0.0.1:{port}"))?;
        listener.set_nonblocking(true)?;
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build()?;
        let (stop, stopped) = oneshot::channel();
        let sites = Arc::new(Sites::new(origins, Arc::clone(&layers), Arc::clone(&notify))?);
        let state = Api { layers, hud, notify, sites: Arc::clone(&sites), hosts: [format!("127.0.0.1:{port}"), format!("localhost:{port}")] };
        let thread = thread::Builder::new().name("app-layer-api".into()).spawn(move || {
            runtime.block_on(async move {
                let task = tokio::spawn(async move {
                    let result = async {
                        let listener = tokio::net::TcpListener::from_std(listener)?;
                        let router = Router::new().fallback(request).with_state(state);
                        info!(port, "app layer API listening on loopback");
                        axum::serve(listener, router).await
                    }.await;
                    if let Err(err) = result {
                        warn!(%err, "app layer API stopped");
                    }
                });
                let _ = stopped.await;
                task.abort();
            });
        })?;
        Ok(Self { sites, stop: Some(stop), thread: Some(thread) })
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        if let Some(stop) = self.stop.take() {
            let _ = stop.send(());
        }
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

fn one_header(headers: &HeaderMap, name: HeaderName) -> Result<Option<&HeaderValue>, ()> {
    let mut all = headers.get_all(name).into_iter();
    let first = all.next();
    if all.next().is_some() { Err(()) } else { Ok(first) }
}


async fn request(State(state): State<Api>, request: Request) -> Response {
    // Only our literal loopback address is served, including for requests without Origin.
    let host = one_header(request.headers(), header::HOST).ok().flatten();
    if !host.is_some_and(|value| state.hosts.iter().any(|host| value == host.as_str()))
        || request.uri().authority().is_some()
    {
        return failure(StatusCode::FORBIDDEN, "invalid Host");
    }
    let Ok(origin) = one_header(request.headers(), header::ORIGIN) else {
        return failure(StatusCode::FORBIDDEN, "invalid Origin");
    };
    let origin = origin.cloned();
    let mut response = match origin.as_ref() {
        None => route(&state, request, false).await,
        Some(value) => match state.sites.request(value.to_str().unwrap_or_default()) {
            Access::Allowed => route(&state, request, true).await,
            Access::Denied { pairing } => {
                let eligible = value.to_str().is_ok_and(sites::eligible);
                if eligible && request.method() == axum::http::Method::OPTIONS {
                    // Browsers never expose a failed preflight's body. Permit only preflight,
                    // leaving the actual request to return the readable permission state.
                    route(&state, request, true).await
                } else {
                    let mut denied = (StatusCode::FORBIDDEN, axum::Json(json!({ "error": "origin_not_allowed", "pairing": pairing }))).into_response();
                    response_headers(&mut denied, origin.filter(|_| eligible), false);
                    return denied;
                }
            }
        },
    };
    response_headers(&mut response, origin, true);
    response
}

fn response_headers(response: &mut Response, origin: Option<HeaderValue>, preflight: bool) {
    let headers = response.headers_mut();
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(header::VARY, HeaderValue::from_static("Origin, Access-Control-Request-Method, Access-Control-Request-Headers, Access-Control-Request-Private-Network"));
    if let Some(origin) = origin {
        headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin);
        if preflight {
            headers.insert("access-control-allow-private-network", HeaderValue::from_static("true"));
            headers.insert(header::ACCESS_CONTROL_EXPOSE_HEADERS, HeaderValue::from_static("ETag"));
        }
    }
}

async fn route(state: &Api, request: Request, has_origin: bool) -> Response {
    let path = request.uri().path();
    let allowed_methods = match path {
        "/v1/status" | "/v1/apps" | HUD_STATUS_PATH => "GET",
        "/v1/apps/refresh" => "POST",
        "/v1/rules" => "GET, PUT",
        HUD_LAYOUT_PATH | HUD_SETTINGS_PATH => "PUT",
        _ => return failure(StatusCode::NOT_FOUND, "unknown API endpoint"),
    };
    match (request.method().as_str(), path) {
        ("GET", "/v1/status") => serialized(state.layers.status_json()),
        ("GET", "/v1/apps") => serialized(state.layers.apps_json()),
        ("POST", "/v1/apps/refresh") => {
            let (done, refreshed) = oneshot::channel();
            (state.notify)(Event::RefreshApps(done));
            match refreshed.await {
                Ok(()) => serialized(state.layers.apps_json()),
                Err(_) => failure(StatusCode::SERVICE_UNAVAILABLE, "app tracker unavailable"),
            }
        }
        ("GET", "/v1/rules") => rules_response(StatusCode::OK, state.layers.rules()),
        ("PUT", "/v1/rules") => put(state, request).await,
        ("GET", HUD_STATUS_PATH) => serialized(state.hud.status_json()),
        ("PUT", HUD_LAYOUT_PATH) => put_hud_layout(state, request).await,
        ("PUT", HUD_SETTINGS_PATH) => put_hud_settings(state, request).await,
        ("OPTIONS", _) if has_origin => preflight(request.headers(), allowed_methods),
        _ => failure(StatusCode::METHOD_NOT_ALLOWED, "method not allowed"),
    }
}

fn preflight(headers: &HeaderMap, allowed_methods: &'static str) -> Response {
    let method = one_header(headers, header::ACCESS_CONTROL_REQUEST_METHOD).ok().flatten();
    let valid_method = method.is_some_and(|m| allowed_methods.split(", ").any(|allowed| m == allowed));
    let valid_headers = one_header(headers, header::ACCESS_CONTROL_REQUEST_HEADERS).is_ok_and(|value| {
        value.is_none_or(|value| value.to_str().is_ok_and(|value| value.split(',').all(|s| {
            let name = s.trim();
            name.eq_ignore_ascii_case("content-type")
                || (allowed_methods == "GET, PUT" && name.eq_ignore_ascii_case("if-match"))
        })))
    });
    if !valid_method || !valid_headers {
        return failure(StatusCode::FORBIDDEN, "preflight method or headers not allowed");
    }
    let mut response = StatusCode::NO_CONTENT.into_response();
    let headers = response.headers_mut();
    headers.insert(header::ACCESS_CONTROL_ALLOW_METHODS, HeaderValue::from_static(allowed_methods));
    headers.insert(header::ACCESS_CONTROL_ALLOW_HEADERS, HeaderValue::from_static(
        if allowed_methods == "GET, PUT" { "Content-Type, If-Match" } else { "Content-Type" }
    ));
    response
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RequestRule { app: String, name: String, layer: u8 }

fn parse_rules(body: &[u8]) -> Result<Vec<Rule>> {
    let mut rules: Vec<_> = serde_json::from_slice::<Vec<RequestRule>>(body)?
        .into_iter().map(|rule| Rule { app: rule.app, name: rule.name, layer: rule.layer }).collect();
    layers::validate(&mut rules)?;
    Ok(rules)
}

fn is_json(headers: &HeaderMap) -> bool {
    one_header(headers, header::CONTENT_TYPE).is_ok_and(|value| {
        value.and_then(|value| value.to_str().ok()).is_some_and(|value| {
            value.split(';').next().unwrap_or_default().trim().eq_ignore_ascii_case("application/json")
        })
    })
}

async fn put(state: &Api, request: Request) -> Response {
    let expected = match one_header(request.headers(), header::IF_MATCH) {
        Ok(None) => return failure(StatusCode::PRECONDITION_REQUIRED, "If-Match is required"),
        Ok(Some(value)) => match value.to_str().ok().and_then(parse_revision) {
            Some(revision) => revision,
            None => return failure(StatusCode::BAD_REQUEST, "If-Match must be a quoted rule revision"),
        },
        Err(()) => return failure(StatusCode::BAD_REQUEST, "duplicate If-Match"),
    };
    if !is_json(request.headers()) {
        return failure(StatusCode::UNSUPPORTED_MEDIA_TYPE, "Content-Type must be application/json");
    }
    let body = match tokio::time::timeout(Duration::from_secs(3), to_bytes(request.into_body(), MAX_BODY)).await {
        Ok(Ok(body)) => body,
        Ok(Err(_)) => return failure(StatusCode::PAYLOAD_TOO_LARGE, "invalid or oversized request body (limit 16 MiB)"),
        Err(_) => return failure(StatusCode::REQUEST_TIMEOUT, "reading the body timed out"),
    };
    match parse_rules(&body) {
        Ok(rules) => match state.layers.save(expected, rules) {
            Ok((saved, snapshot)) => {
                if saved { (state.notify)(Event::RulesChanged); }
                rules_response(if saved { StatusCode::OK } else { StatusCode::CONFLICT }, snapshot)
            }
            Err(err) => {
                warn!(error = %format_args!("{err:#}"), "PUT /v1/rules failed");
                failure(StatusCode::INTERNAL_SERVER_ERROR, "could not save config.toml; check the helper log")
            }
        },
        Err(err) => failure(StatusCode::BAD_REQUEST, &err.to_string()),
    }
}

async fn hud_body<T: serde::de::DeserializeOwned>(request: Request, max: usize) -> Result<(T, Bytes), (StatusCode, Cow<'static, str>)> {
    if !is_json(request.headers()) {
        return Err((StatusCode::UNSUPPORTED_MEDIA_TYPE, "Content-Type must be application/json".into()));
    }
    let bytes = match tokio::time::timeout(Duration::from_secs(3), to_bytes(request.into_body(), max)).await {
        Ok(Ok(bytes)) => bytes,
        Ok(Err(_)) => return Err((StatusCode::PAYLOAD_TOO_LARGE, "invalid or oversized HUD request body".into())),
        Err(_) => return Err((StatusCode::REQUEST_TIMEOUT, "reading the body timed out".into())),
    };
    let value = serde_json::from_slice(&bytes).map_err(|err| (StatusCode::BAD_REQUEST, Cow::Owned(err.to_string())))?;
    Ok((value, bytes))
}

async fn put_hud_layout(state: &Api, request: Request) -> Response {
    let (value, bytes) = match hud_body::<hud::Layout>(request, HUD_LAYOUT_MAX_BYTES).await {
        Ok(parsed) => parsed,
        Err((code, message)) => return failure(code, &message),
    };
    if let Err(err) = value.validate() { return failure(StatusCode::BAD_REQUEST, &err.to_string()); }
    match state.hud.save(value, &bytes) {
        Ok(()) => {
            (state.notify)(Event::HudChanged);
            StatusCode::NO_CONTENT.into_response()
        }
        Err(err) => {
            warn!(%err, "could not write HUD layout");
            failure(StatusCode::INTERNAL_SERVER_ERROR, "could not save HUD layout; check the helper log")
        }
    }
}

async fn put_hud_settings(state: &Api, request: Request) -> Response {
    let value = match hud_body::<hud::SettingsPatch>(request, HUD_SETTINGS_MAX_BYTES).await {
        Ok((value, _)) => value,
        Err((code, message)) => return failure(code, &message),
    };
    match state.hud.update(value) {
        Ok(Ok(settings)) => {
            (state.notify)(Event::HudChanged);
            serialized(serde_json::to_vec(settings.as_ref()))
        }
        Ok(Err(err)) => failure(StatusCode::BAD_REQUEST, &err.to_string()),
        Err(err) => {
            warn!(%err, "could not write HUD settings");
            failure(StatusCode::INTERNAL_SERVER_ERROR, "could not save HUD settings; check the helper log")
        }
    }
}

fn parse_revision(value: &str) -> Option<u64> {
    let digits = value.strip_prefix('"')?.strip_suffix('"')?;
    if !digits.bytes().all(|byte| byte.is_ascii_digit()) { return None; }
    let revision = digits.parse().ok()?;
    if digits.starts_with('0') && digits.len() > 1 { return None; }
    Some(revision)
}

fn rules_response(status: StatusCode, snapshot: Arc<RulesSnapshot>) -> Response {
    (status, [(header::ETAG, format!("\"{}\"", snapshot.revision))], axum::Json(snapshot.as_ref())).into_response()
}

fn serialized(json: serde_json::Result<Vec<u8>>) -> Response {
    match json {
        Ok(json) => ([(header::CONTENT_TYPE, "application/json")], json).into_response(),
        Err(_) => failure(StatusCode::INTERNAL_SERVER_ERROR, "could not serialize response"),
    }
}

fn failure(code: StatusCode, error: &str) -> Response {
    (code, axum::Json(json!({ "error": error }))).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pairing_preflight_claims_one_origin_and_only_the_approved_origin_gets_data() {
        use axum::body::Body;
        use std::sync::atomic::{AtomicUsize, Ordering};

        let dir = tempfile::tempdir().unwrap();
        let layers = Arc::new(Layers::new(dir.path().join("config.toml"), Vec::new(), 0));
        let asks = Arc::new(AtomicUsize::new(0));
        let count = Arc::clone(&asks);
        let notify: Notify = Arc::new(move |event| {
            if matches!(event, Event::AskSite(_)) { count.fetch_add(1, Ordering::Relaxed); }
        });
        let sites = Arc::new(Sites::new(default_origins(), Arc::clone(&layers), Arc::clone(&notify)).unwrap());
        let hud = Arc::new(hud::Store::open(dir.path().join("hud-layouts"), Default::default(), Arc::clone(&layers)));
        let state = Api { layers, hud, notify, sites: Arc::clone(&sites), hosts: ["127.0.0.1:47613".into(), "localhost:47613".into()] };
        let call = |method: &'static str, origin: &'static str| request(State(state.clone()),
            Request::builder().method(method).uri("/v1/status")
                .header(header::HOST, "127.0.0.1:47613").header(header::ORIGIN, origin)
                .header(header::ACCESS_CONTROL_REQUEST_METHOD, "GET").body(Body::empty()).unwrap());
        let runtime = tokio::runtime::Builder::new_current_thread().build().unwrap();
        runtime.block_on(async {
            const FIRST: &str = "https://first.example";
            const OTHER: &str = "https://other.example";
            let body = |response: Response| async move {
                let bytes = to_bytes(response.into_body(), MAX_BODY).await.unwrap();
                serde_json::from_slice::<serde_json::Value>(&bytes).unwrap()
            };
            let before = call("GET", FIRST).await;
            assert_eq!(before.status(), StatusCode::FORBIDDEN);
            assert_eq!(body(before).await["pairing"], false);
            assert_eq!(asks.load(Ordering::Relaxed), 0);
            sites.toggle_pairing();
            let preflight = call("OPTIONS", FIRST).await;
            assert_eq!(preflight.status(), StatusCode::NO_CONTENT);
            assert_eq!(preflight.headers()["access-control-allow-private-network"], "true");
            let pending = call("GET", FIRST).await;
            assert_eq!(pending.status(), StatusCode::FORBIDDEN);
            assert_eq!(body(pending).await, json!({ "error": "origin_not_allowed", "pairing": true }));
            assert_eq!(body(call("GET", OTHER).await).await["pairing"], false);
            assert_eq!(asks.load(Ordering::Relaxed), 1);
            assert_eq!(call("GET", ORIGINS[0]).await.status(), StatusCode::OK);
        });
    }

    #[test]
    fn hud_routes_limit_access_and_persist_valid_layout_and_settings() {
        use axum::body::Body;

        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.toml");
        let layouts_path = dir.path().join("hud-layouts");
        let layers = Arc::new(Layers::new(path.clone(), Vec::new(), 0));
        let notify: Notify = Arc::new(|_| {});
        let sites = Arc::new(Sites::new(default_origins(), Arc::clone(&layers), Arc::clone(&notify)).unwrap());
        let hud = Arc::new(hud::Store::open(layouts_path.clone(), Default::default(), Arc::clone(&layers)));
        let state = Api { layers: Arc::clone(&layers), hud, notify, sites, hosts: ["127.0.0.1:47613".into(), "localhost:47613".into()] };
        let call = |method: &'static str, path: &'static str, origin: &'static str, body: &'static str| {
            request(State(state.clone()), Request::builder().method(method).uri(path)
                .header(header::HOST, "127.0.0.1:47613").header(header::ORIGIN, origin)
                .header(header::CONTENT_TYPE, "application/json").body(Body::from(body)).unwrap())
        };
        let runtime = tokio::runtime::Builder::new_current_thread().enable_time().build().unwrap();
        runtime.block_on(async {
            let layout = r##"{"vid":43256,"pid":4,"name":"Split","keys":[{"id":"k0","x":0,"y":0,"w":1,"h":1}],"layers":[{"index":1,"name":"Nav","color":"#0ff","legends":{"k0":{"label":"↑"}}}]}"##;
            assert_eq!(call("PUT", "/v1/hud/layout", "https://unpaired.example", layout).await.status(), StatusCode::FORBIDDEN);
            assert!(!layouts_path.exists());
            assert_eq!(call("PUT", "/v1/hud/layout", ORIGINS[0], "{}").await.status(), StatusCode::BAD_REQUEST);
            assert_eq!(call("PUT", "/v1/hud/layout", ORIGINS[0], layout).await.status(), StatusCode::NO_CONTENT);
            assert!(layouts_path.join("a8f8-0004.json").is_file());
            assert_eq!(call("PUT", "/v1/hud/settings", ORIGINS[0], r#"{"size":3}"#).await.status(), StatusCode::BAD_REQUEST);
            assert_eq!(call("PUT", "/v1/hud/settings", ORIGINS[0], r#"{"position":"top","delayMs":200,"excludedLayers":[3,3]}"#).await.status(), StatusCode::OK);
            let response = call("GET", "/v1/hud", ORIGINS[0], "").await;
            assert_eq!(response.status(), StatusCode::OK);
            let json = serde_json::from_slice::<serde_json::Value>(&to_bytes(response.into_body(), MAX_BODY).await.unwrap()).unwrap();
            assert_eq!(json["settings"]["position"], "top");
            assert_eq!(json["settings"]["delayMs"], 200);
            assert_eq!(json["settings"]["excludedLayers"], json!([3]));
            assert_eq!(json["layouts"], json!([{"vid": 43256, "pid": 4, "name": "Split"}]));
            let settings = crate::devices::Config::read(&path).unwrap().hud;
            let after_restart = hud::Store::open(layouts_path, settings, layers);
            let persisted = serde_json::from_slice::<serde_json::Value>(&after_restart.status_json().unwrap()).unwrap();
            assert_eq!(persisted, json);
        });
    }

    #[test]
    fn if_match_requires_a_single_strong_quoted_revision() {
        assert_eq!(parse_revision("\"0\""), Some(0));
        assert_eq!(parse_revision("\"123\""), Some(123));
        for invalid in ["0", "*", "W/\"0\"", "\"1\",\"2\"", "\"\"", "\"01\"", "\"+1\""] {
            assert_eq!(parse_revision(invalid), None, "{invalid}");
        }
    }

    #[test]
    fn rejects_non_json_content_type_and_malformed_rule_lists() {
        let mut headers = HeaderMap::new();
        assert!(!is_json(&headers));
        headers.insert(header::CONTENT_TYPE, HeaderValue::from_static("text/plain"));
        assert!(!is_json(&headers));
        headers.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json; charset=utf-8"));
        assert!(is_json(&headers));
        assert!(parse_rules(br#"[{"app":"editor","name":"Editor","layer":0}]"#).is_ok());
        assert!(parse_rules(br#"[{"app":"editor","layer":1}]"#).is_err());
        assert!(parse_rules(br#"[{"app":"editor","name":"Editor","layer":255}]"#).is_err());
        assert!(parse_rules(br#"{"app_layers":[]}"#).is_err());
    }

    #[test]
    fn rule_request_accepts_4096_rules_and_rejects_more() {
        let rules: Vec<_> = (0..=layers::MAX_RULES)
            .map(|i| Rule { app: format!("app-{i:04}"), name: "\\".repeat(255), layer: 0 })
            .collect();
        let at_limit = serde_json::to_vec(&rules[..layers::MAX_RULES]).unwrap();
        assert!(at_limit.len() > 64 * 1024 && at_limit.len() <= MAX_BODY);
        assert_eq!(parse_rules(&at_limit).unwrap().len(), 4096);
        assert!(parse_rules(&serde_json::to_vec(&rules).unwrap()).is_err());
    }
}
