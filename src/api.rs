use std::{
    net::{Ipv4Addr, TcpListener},
    sync::Arc,
    thread::{self, JoinHandle},
    time::Duration,
};

use anyhow::{Context, Result, ensure};
use axum::{
    Router,
    body::to_bytes,
    extract::{Request, State},
    http::{HeaderMap, HeaderName, HeaderValue, StatusCode, Uri, header},
    response::{IntoResponse, Response},
};
use serde::Deserialize;
use serde_json::json;
use tokio::sync::oneshot;
use tracing::{info, warn};

use crate::{Event, Notify};
use crate::layers::{self, Layers, Rule};

pub const DEFAULT_PORT: u16 = 47613;
const MAX_BODY: usize = 64 * 1024;
const ORIGINS: [&str; 2] = ["http://localhost:3017", "http://127.0.0.1:3017"];

pub fn default_origins() -> Vec<String> {
    ORIGINS.into_iter().map(str::to_owned).collect()
}

fn valid_origin(origin: &str) -> bool {
    origin.split_once("://").is_some_and(|(scheme, authority)| {
        matches!(scheme, "http" | "https")
            && !authority.contains(['/', '?', '#', '@', '*', ','])
            && authority.parse::<axum::http::uri::Authority>().is_ok()
            && origin.parse::<Uri>().is_ok()
    })
}

#[derive(Clone)]
struct Api {
    layers: Arc<Layers>,
    notify: Notify,
    origins: Vec<String>,
    hosts: [String; 2],
}

pub struct Server {
    stop: Option<oneshot::Sender<()>>,
    thread: Option<JoinHandle<()>>,
}

impl Server {
    pub fn start(port: u16, origins: Vec<String>, layers: Arc<Layers>, notify: Notify) -> Result<Self> {
        ensure!(port != 0, "api_port must be nonzero");
        ensure!(origins.iter().all(|origin| valid_origin(origin)), "allowed_origins must be exact HTTP(S) origins (no path, wildcard, or trailing slash)");
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port))
            .with_context(|| format!("binding helper API to 127.0.0.1:{port}"))?;
        listener.set_nonblocking(true)?;
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build()?;
        let (stop, stopped) = oneshot::channel();
        let state = Api { layers, notify, origins, hosts: [format!("127.0.0.1:{port}"), format!("localhost:{port}")] };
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
        Ok(Self { stop: Some(stop), thread: Some(thread) })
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

fn matching_origin<'a>(origins: &[String], headers: &'a HeaderMap) -> Result<Option<&'a HeaderValue>, ()> {
    let origin = one_header(headers, header::ORIGIN)?;
    if origin.is_none_or(|value| origins.iter().any(|allowed| value == allowed.as_str())) {
        Ok(origin)
    } else {
        Err(())
    }
}

async fn request(State(state): State<Api>, request: Request) -> Response {
    // Only our literal loopback address is served, including for requests without Origin.
    let host = one_header(request.headers(), header::HOST).ok().flatten();
    if !host.is_some_and(|value| state.hosts.iter().any(|host| value == host.as_str()))
        || request.uri().authority().is_some()
    {
        return failure(StatusCode::FORBIDDEN, "invalid Host");
    }
    let Ok(origin) = matching_origin(&state.origins, request.headers()) else {
        return failure(StatusCode::FORBIDDEN, "origin not allowlisted");
    };
    let origin = origin.cloned();
    let mut response = route(&state, request, origin.is_some()).await;
    let headers = response.headers_mut();
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(header::VARY, HeaderValue::from_static("Origin, Access-Control-Request-Method, Access-Control-Request-Headers, Access-Control-Request-Private-Network"));
    if let Some(origin) = origin {
        headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin);
        headers.insert("access-control-allow-private-network", HeaderValue::from_static("true"));
    }
    response
}

async fn route(state: &Api, request: Request, has_origin: bool) -> Response {
    let path = request.uri().path();
    let allowed_methods = match path {
        "/v1/status" | "/v1/apps" => "GET",
        "/v1/apps/refresh" => "POST",
        "/v1/rules" => "GET, PUT",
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
        ("GET", "/v1/rules") => serialized(state.layers.rules_json()),
        ("PUT", "/v1/rules") => put(state, request).await,
        ("OPTIONS", _) if has_origin => preflight(request.headers(), allowed_methods),
        _ => failure(StatusCode::METHOD_NOT_ALLOWED, "method not allowed"),
    }
}

fn preflight(headers: &HeaderMap, allowed_methods: &'static str) -> Response {
    let method = one_header(headers, header::ACCESS_CONTROL_REQUEST_METHOD).ok().flatten();
    let valid_method = method.is_some_and(|m| allowed_methods.split(", ").any(|allowed| m == allowed));
    let valid_headers = one_header(headers, header::ACCESS_CONTROL_REQUEST_HEADERS).is_ok_and(|value| {
        value.is_none_or(|value| value.to_str().is_ok_and(|value| value.split(',').all(|s| s.trim().eq_ignore_ascii_case("content-type"))))
    });
    if !valid_method || !valid_headers {
        return failure(StatusCode::FORBIDDEN, "preflight method or headers not allowed");
    }
    let mut response = StatusCode::NO_CONTENT.into_response();
    let headers = response.headers_mut();
    headers.insert(header::ACCESS_CONTROL_ALLOW_METHODS, HeaderValue::from_static(allowed_methods));
    headers.insert(header::ACCESS_CONTROL_ALLOW_HEADERS, HeaderValue::from_static("Content-Type"));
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
    if !is_json(request.headers()) {
        return failure(StatusCode::UNSUPPORTED_MEDIA_TYPE, "Content-Type must be application/json");
    }
    let body = match tokio::time::timeout(Duration::from_secs(3), to_bytes(request.into_body(), MAX_BODY)).await {
        Ok(Ok(body)) => body,
        Ok(Err(_)) => return failure(StatusCode::PAYLOAD_TOO_LARGE, "invalid or oversized request body (limit 64 KiB)"),
        Err(_) => return failure(StatusCode::REQUEST_TIMEOUT, "reading the body timed out"),
    };
    match parse_rules(&body) {
        Ok(rules) => match state.layers.save(rules) {
            Ok(json) => serialized(Ok(json)),
            Err(err) => {
                warn!(error = %format_args!("{err:#}"), "PUT /v1/rules failed");
                failure(StatusCode::INTERNAL_SERVER_ERROR, "could not save config.toml; check the helper log")
            }
        },
        Err(err) => failure(StatusCode::BAD_REQUEST, &err.to_string()),
    }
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
    fn exact_origin_allowlist_rejects_null_lookalikes_and_duplicates() {
        let origins = default_origins();
        let mut headers = HeaderMap::new();
        assert_eq!(matching_origin(&origins, &headers), Ok(None));
        for value in ["null", "http://localhost:3017/", "http://localhost:3017.example.com", "http://127.0.0.1:3018"] {
            headers.insert(header::ORIGIN, HeaderValue::from_static(value));
            assert_eq!(matching_origin(&origins, &headers), Err(()));
        }
        headers.insert(header::ORIGIN, HeaderValue::from_static(ORIGINS[0]));
        assert!(matching_origin(&origins, &headers).is_ok());
        headers.append(header::ORIGIN, HeaderValue::from_static(ORIGINS[1]));
        assert_eq!(matching_origin(&origins, &headers), Err(()));
        assert!(!valid_origin("https://site.example/path"));
        assert!(!valid_origin("https://login@site.example"));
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
}
