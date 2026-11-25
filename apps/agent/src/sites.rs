use std::{collections::HashSet, sync::{Arc, Mutex}, thread, time::{Duration, Instant}};

use anyhow::{Result, ensure};
use axum::http::uri::Authority;
use tracing::warn;

use crate::{Event, Notify, layers::Layers};

pub fn eligible(origin: &str) -> bool {
    let Some((scheme, address)) = origin.split_once("://") else { return false; };
    if address.contains(['/', '?', '#', '@', '*', ',', '%']) { return false; }
    let Ok(authority) = address.parse::<Authority>() else { return false; };
    if authority.host().is_empty() || (authority.port().is_none() && authority.as_str() != authority.host()) { return false; }
    scheme == "https" || (scheme == "http" && matches!(authority.host(), "localhost" | "127.0.0.1"))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Access {
    Allowed,
    Denied { pairing: bool },
}

const PAIRING_WINDOW: Duration = Duration::from_secs(120);

#[derive(Default)]
enum Pairing {
    #[default]
    Closed,
    Waiting(Instant),
    Asking(String),
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum PairingStatus {
    Closed,
    Waiting(Instant),
    Asking,
}

#[derive(Default)]
struct State {
    allowed: Vec<String>,
    seen: HashSet<String>,
    pairing: Pairing,
}

impl State {
    fn request(&mut self, origin: &str, now: Instant) -> (Access, Option<String>) {
        if self.allowed.iter().any(|allowed| allowed == origin) {
            return (Access::Allowed, None);
        }
        let denied = |pairing| Access::Denied { pairing };
        if !eligible(origin) { return (denied(false), None); }
        if let Pairing::Asking(site) = &self.pairing {
            return (denied(site == origin), None);
        }
        if self.status(now) != PairingStatus::Closed && self.seen.insert(origin.to_owned()) {
            self.pairing = Pairing::Asking(origin.to_owned());
            return (denied(true), Some(origin.to_owned()));
        }
        (denied(false), None)
    }

    fn status(&self, now: Instant) -> PairingStatus {
        match self.pairing {
            Pairing::Waiting(deadline) if now < deadline => PairingStatus::Waiting(deadline),
            Pairing::Asking(_) => PairingStatus::Asking,
            _ => PairingStatus::Closed,
        }
    }

    fn toggle(&mut self, now: Instant) {
        self.pairing = match self.status(now) {
            PairingStatus::Closed => Pairing::Waiting(now + PAIRING_WINDOW),
            PairingStatus::Waiting(_) => Pairing::Closed,
            PairingStatus::Asking => return,
        };
    }
}

pub struct Sites {
    state: Mutex<State>,
    save_guard: Mutex<()>,
    layers: Arc<Layers>,
    notify: Notify,
}

impl Sites {
    pub fn new(allowed: Vec<String>, layers: Arc<Layers>, notify: Notify) -> Result<Self> {
        ensure!(allowed.iter().all(|origin| eligible(origin)), "allowed_origins must be exact HTTPS or loopback HTTP origins");
        Ok(Self { state: Mutex::new(State { allowed, ..State::default() }), layers, notify, save_guard: Mutex::new(()) })
    }

    pub fn request(&self, origin: &str) -> Access {
        let (access, prompt) = self.state.lock().unwrap_or_else(|err| err.into_inner()).request(origin, Instant::now());
        if let Some(origin) = prompt {
            (self.notify)(Event::TrustChanged);
            (self.notify)(Event::AskSite(origin));
        }
        access
    }

    pub fn pairing(&self) -> PairingStatus {
        self.state.lock().unwrap_or_else(|err| err.into_inner()).status(Instant::now())
    }

    pub fn toggle_pairing(&self) {
        self.state.lock().unwrap_or_else(|err| err.into_inner()).toggle(Instant::now());
    }

    pub fn allowed(&self) -> Vec<String> {
        self.state.lock().unwrap_or_else(|err| err.into_inner()).allowed.clone()
    }

    pub fn remove(&self, origin: &str) -> Result<()> {
        let _save = self.save_guard.lock().unwrap_or_else(|err| err.into_inner());
        let mut allowed = self.allowed();
        allowed.retain(|entry| entry != origin);
        self.layers.save_origins(&allowed)?;
        let mut state = self.state.lock().unwrap_or_else(|err| err.into_inner());
        state.allowed = allowed;
        Ok(())
    }

    pub fn prompt(self: &Arc<Self>, origin: String) {
        let sites = Arc::clone(self);
        let failure_origin = origin.clone();
        if let Err(err) = thread::Builder::new().name("site-permission".into()).spawn(move || {
            let allow = dialog(&origin).unwrap_or_else(|err| {
                warn!(%err, "native permission dialog unavailable; access denied for this run");
                false
            });
            sites.finish(origin, allow);
        }) {
            warn!(%err, "cannot start permission dialog");
            self.finish(failure_origin, false);
        }
    }

    fn finish(&self, origin: String, allow: bool) {
        if allow {
            let _save = self.save_guard.lock().unwrap_or_else(|err| err.into_inner());
            let mut allowed = self.allowed();
            allowed.push(origin);
            match self.layers.save_origins(&allowed) {
                Ok(()) => self.state.lock().unwrap_or_else(|err| err.into_inner()).allowed = allowed,
                Err(err) => warn!(%err, "could not persist trusted site; access denied"),
            }
        }
        self.state.lock().unwrap_or_else(|err| err.into_inner()).pairing = Pairing::Closed;
        (self.notify)(Event::TrustChanged);
    }
}

fn dialog(origin: &str) -> Result<bool> {
    let title = concat!(env!("CARGO_PKG_NAME"), " — Trusted sites");
    let question = format!("{} wants your permission to let {origin} read your running apps and edit per-app layer rules.", crate::APP_NAME);
    #[cfg(not(target_os = "linux"))]
    {
        use rfd::{MessageButtons, MessageDialogResult, MessageLevel};
        let buttons = MessageButtons::OkCancelCustom("Deny".into(), "Allow".into());
        #[cfg(target_os = "macos")]
        let result = tokio::runtime::Builder::new_current_thread().build()?.block_on(
            rfd::AsyncMessageDialog::new().set_title(title).set_description(question)
                .set_level(MessageLevel::Warning).set_buttons(buttons).show()
        );
        #[cfg(target_os = "windows")]
        let result = rfd::MessageDialog::new().set_title(title).set_description(question)
            .set_level(MessageLevel::Warning).set_buttons(buttons).show();
        Ok(matches!(result, MessageDialogResult::Custom(label) if label == "Allow"))
    }
    #[cfg(target_os = "linux")]
    {
        let status = std::process::Command::new("zenity").args([
            "--question", "--no-markup", "--ok-label=Allow", "--cancel-label=Deny", "--title", title, "--text", &question,
        ]).status()?;
        Ok(status.success())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_flood_of_distinct_origins_can_claim_only_an_explicit_pairing_window() {
        let now = Instant::now();
        let mut state = State::default();
        let rejected = Access::Denied { pairing: false };
        assert_eq!(state.request("https://first.example", now), (rejected, None));
        state.toggle(now);
        assert_eq!(state.request("https://first.example", now), (Access::Denied { pairing: true }, Some("https://first.example".into())));
        assert_eq!(state.request("https://first.example", now), (Access::Denied { pairing: true }, None));
        for i in 0..100 {
            assert_eq!(state.request(&format!("https://{i}.example"), now), (Access::Denied { pairing: false }, None));
        }
        state.pairing = Pairing::Closed;
        assert_eq!(state.request("https://second.example", now), (Access::Denied { pairing: false }, None));
        state.toggle(now);
        assert_eq!(state.request("https://first.example", now), (Access::Denied { pairing: false }, None));
        assert_eq!(state.request("https://second.example", now + PAIRING_WINDOW), (Access::Denied { pairing: false }, None));
        state.toggle(now + PAIRING_WINDOW);
        state.toggle(now + PAIRING_WINDOW);
        assert_eq!(state.request("https://second.example", now + PAIRING_WINDOW), (Access::Denied { pairing: false }, None));
    }

    #[test]
    fn approval_and_removal_preserve_the_persisted_rule_revision() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.toml");
        let layers = Arc::new(Layers::new(path.clone(), Vec::new(), 0));
        let sites = Sites::new(Vec::new(), Arc::clone(&layers), Arc::new(|_| {})).unwrap();
        let origin = "https://configurator.example";
        assert!(layers.save(0, Vec::new()).unwrap().0);
        sites.toggle_pairing();
        assert_eq!(sites.request(origin), Access::Denied { pairing: true });
        sites.finish(origin.into(), true);
        assert_eq!(sites.request(origin), Access::Allowed);
        let config = crate::devices::Config::read(&path).unwrap();
        assert_eq!(config.allowed_origins, [origin]);
        assert_eq!(config.app_rules_revision, 1);
        sites.remove(origin).unwrap();
        assert_eq!(sites.request(origin), Access::Denied { pairing: false });
        let config = crate::devices::Config::read(&path).unwrap();
        assert!(config.allowed_origins.is_empty());
        assert_eq!(config.app_rules_revision, 1);
    }

    #[test]
    fn only_exact_https_and_http_loopback_origins_can_prompt() {
        for origin in ["https://example.com", "https://[::1]:1234", "http://localhost", "http://127.0.0.1:8000"] {
            assert!(eligible(origin), "{origin}");
        }
        for origin in ["null", "http://example.com", "http://localhost.example.com", "http://[::1]", "https://user@example.com", "https://example.com/", "https://example.com:invalid", "https://example.com:99999", "https://a.com?x", "http://127.1"] {
            let now = Instant::now();
            let mut state = State::default();
            state.toggle(now);
            assert_eq!(state.request(origin, now), (Access::Denied { pairing: false }, None), "{origin}");
        }
    }
}
