use std::time::{Duration, Instant};

use hidapi::{HidDevice, HidError, HidResult};

use crate::{
    layers::LayerChange,
    protocol_generated::{
        LAYER_META_EVENTS_VERSION, LAYER_META_HOST_VERSION, LAYER_META_LONG_NAME_VERSION,
        LAYER_NAME_MAX_BYTES, LAYER_NAME_V1_V2_MAX_BYTES, NO_LAYER, RAW_HID_REPORT_ID, REPORT_SIZE,
        VIA_CUSTOM_CHANNEL, VIA_GET_CUSTOM, VIA_LAYER_META_EVENTS, VIA_LAYER_META_HOST,
        VIA_LAYER_META_INFO, VIA_LAYER_META_NAME, VIA_SET_CUSTOM, VIA_UNHANDLED,
    },
};

pub fn dispatch(change: LayerChange, layer: u8, device: Option<&HidDevice>, trace: bool) -> HidResult<()> {
    let packet = Command::Set(layer).packet();
    let started = trace.then(|| change.started.elapsed().as_micros());
    let result = match device {
        Some(device) => write_packet(device, &packet),
        None => { std::hint::black_box(&packet); Ok(()) }
    };
    if let Some(write_call_us) = started {
        tracing::info!(layer, source = change.source, write_call_us,
            write_complete_us = change.started.elapsed().as_micros(), mock = device.is_none(),
            success = result.is_ok(), "HOST_LAYER dispatch");
    }
    result
}

pub const ACK_WAIT: Duration = Duration::from_millis(200);

#[derive(Clone, Copy)]
pub enum Command {
    Info,
    Name { layer: u8, max_len: u8 },
    Get,
    Set(u8),
    Events(bool),
}

impl Command {
    fn packet(self) -> [u8; REPORT_SIZE + 1] {
        let mut packet = [0; REPORT_SIZE + 1];
        // HIDAPI writes include an initial report ID (zero for this unnumbered QMK interface).
        packet[0] = RAW_HID_REPORT_ID;
        match self {
            Self::Info => packet[1..4].copy_from_slice(&[VIA_GET_CUSTOM, VIA_CUSTOM_CHANNEL, VIA_LAYER_META_INFO]),
            Self::Name { layer, .. } => packet[1..5].copy_from_slice(&[VIA_GET_CUSTOM, VIA_CUSTOM_CHANNEL, VIA_LAYER_META_NAME, layer]),
            Self::Get => packet[1..4].copy_from_slice(&[VIA_GET_CUSTOM, VIA_CUSTOM_CHANNEL, VIA_LAYER_META_HOST]),
            Self::Set(layer) => packet[1..5].copy_from_slice(&[VIA_SET_CUSTOM, VIA_CUSTOM_CHANNEL, VIA_LAYER_META_HOST, layer]),
            Self::Events(enabled) => packet[1..5].copy_from_slice(&[VIA_SET_CUSTOM, VIA_CUSTOM_CHANNEL, VIA_LAYER_META_EVENTS, u8::from(enabled)]),
        }
        packet
    }

    pub fn reply(self, report: &[u8]) -> Option<Reply> {
        if report.len() != REPORT_SIZE || report[1] != VIA_CUSTOM_CHANNEL {
            return None;
        }
        match self {
            Self::Info if report[2] == VIA_LAYER_META_INFO => match report[0] {
                VIA_GET_CUSTOM if report[3] >= LAYER_META_HOST_VERSION && report[4] >= 1 && (1..=report[4]).contains(&report[5]) => {
                    let limit = if report[3] >= LAYER_META_LONG_NAME_VERSION { LAYER_NAME_MAX_BYTES } else { LAYER_NAME_V1_V2_MAX_BYTES };
                    let name_max = report[6].min(limit);
                    Some(Reply::Supported { max: report[4], visible: report[5], name_max, events: report[3] >= LAYER_META_EVENTS_VERSION })
                }
                VIA_GET_CUSTOM | VIA_UNHANDLED => Some(Reply::Unsupported),
                _ => None,
            },
            Self::Name { layer, max_len } if report[2] == VIA_LAYER_META_NAME && report[3] == layer => match report[0] {
                VIA_GET_CUSTOM => {
                    let len = usize::from(report[4]);
                    let name = if let Some(bytes) = report[5..].get(..len).filter(|_| len <= usize::from(max_len)) {
                        std::str::from_utf8(bytes).ok().map(str::trim)
                            .filter(|name| !name.is_empty() && !name.chars().any(char::is_control))
                            .map(str::to_owned)
                    } else { None };
                    Some(Reply::Name(name))
                }
                VIA_UNHANDLED => Some(Reply::Name(None)),
                _ => None,
            },
            Self::Get if report[0] == VIA_GET_CUSTOM && report[2] == VIA_LAYER_META_HOST => Some(Reply::HostLayer(report[3])),
            Self::Set(layer) if report[2] == VIA_LAYER_META_HOST && report[3] == layer => match report[0] {
                VIA_SET_CUSTOM => Some(Reply::Applied),
                VIA_UNHANDLED => Some(Reply::Rejected),
                _ => None,
            },
            _ => None,
        }
    }

    pub fn write(self, device: &HidDevice) -> HidResult<()> {
        write_packet(device, &self.packet())
    }

    pub fn exchange(
        self,
        device: &HidDevice,
        read: &mut impl FnMut(&mut [u8], i32) -> HidResult<usize>,
    ) -> HidResult<Option<Reply>> {
        self.write(device)?;
        let deadline = Instant::now() + ACK_WAIT;
        let mut report = [0; REPORT_SIZE + 1];
        loop {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() { return Ok(None); }
            let size = read(&mut report, remaining.as_millis().max(1) as i32)?;
            if let Some(reply) = self.reply(&report[..size]) { return Ok(Some(reply)); }
        }
    }
}

fn write_packet(device: &HidDevice, packet: &[u8]) -> HidResult<()> {
    let written = device.write(packet)?;
    // windows-native reports zero when overlapped I/O completes synchronously.
    if written == packet.len() || (cfg!(windows) && written == 0) {
        Ok(())
    } else {
        Err(HidError::HidApiError { message: format!("short HID write: {written} bytes") })
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Reply {
    Supported { max: u8, visible: u8, name_max: u8, events: bool },
    Unsupported,
    Name(Option<String>),
    HostLayer(u8),
    Applied,
    Rejected,
}

pub fn for_keyboard(request: u8, max: u8) -> u8 {
    if request < max { request } else { NO_LAYER }
}

#[derive(Default)]
pub struct LayerSync {
    desired: Option<u8>,
    last_layer: Option<u8>,
}

impl LayerSync {
    pub fn next(&mut self, request: Option<u8>, observed: Option<u8>) -> Option<u8> {
        if let Some(layer) = request {
            self.desired = Some(layer);
        }
        if let Some(layer) = observed {
            self.last_layer = Some(layer);
        } else if request.is_none() {
            return None;
        }
        let desired = self.desired?;
        if self.last_layer == Some(desired) {
            return None;
        }
        self.last_layer = Some(desired);
        Some(desired)
    }

    pub fn cleared(&mut self) {
        self.last_layer = Some(NO_LAYER);
    }
}

const CATALOG_REFRESH: Duration = Duration::from_secs(10);

pub struct Catalog {
    pub visible: u8,
    name_max: u8,
    names: Option<Vec<Option<String>>>,
    index: u8,
    pending: Option<(Command, Instant)>,
    next: Instant,
}

impl Catalog {
    pub fn new(visible: u8, name_max: u8) -> Self {
        Self {
            visible, name_max, names: Some(vec![None; usize::from(visible)]), index: 0,
            pending: None, next: Instant::now(),
        }
    }

    pub fn tick(&mut self, device: &HidDevice) -> Option<Vec<Option<String>>> {
        let now = Instant::now();
        if self.pending.is_some_and(|(_, deadline)| now < deadline) { return None; }
        self.pending = None;
        if now < self.next { return None; }
        let command = if let Some(names) = &self.names {
            if usize::from(self.index) == names.len() {
                self.next = now + CATALOG_REFRESH;
                return self.names.take();
            }
            let layer = self.index;
            self.index += 1;
            Command::Name { layer, max_len: self.name_max }
        } else {
            self.next = now + CATALOG_REFRESH;
            Command::Info
        };
        if command.write(device).is_ok() {
            self.pending = Some((command, now + ACK_WAIT));
        }
        None
    }

    pub fn record(&mut self, report: &[u8]) {
        let Some((command, _)) = self.pending else { return; };
        let Some(reply) = command.reply(report) else { return; };
        self.pending = None;
        match (command, reply) {
            (Command::Info, Reply::Supported { visible, name_max, .. }) => *self = Self::new(visible, name_max),
            (Command::Name { layer, .. }, Reply::Name(name)) => {
                if let Some(names) = &mut self.names {
                    names[usize::from(layer)] = name;
                }
            }
            _ => {}
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn host_layer_requests_use_the_via_channel_and_zero_report_id() {
        assert_eq!(&Command::Info.packet()[..5], &[0, 8, 0, 0x74, 0]);
        assert_eq!(&Command::Name { layer: 3, max_len: 16 }.packet()[..5], &[0, 8, 0, 0x75, 3]);
        assert_eq!(&Command::Get.packet()[..5], &[0, 8, 0, 0x77, 0]);
        assert_eq!(&Command::Set(3).packet()[..5], &[0, 7, 0, 0x77, 3]);
        assert_eq!(&Command::Set(NO_LAYER).packet()[..5], &[0, 7, 0, 0x77, 0xFF]);
        assert_eq!(&Command::Events(true).packet()[..5], &[0, 7, 0, 0x73, 1]);
        assert_eq!(&Command::Events(false).packet()[..5], &[0, 7, 0, 0x73, 0]);
        assert!(Command::Set(3).packet()[5..].iter().all(|&b| b == 0));
    }

    #[test]
    fn requires_a_valid_v2_info_and_ignores_unrelated_reports() {
        let mut info = [0; REPORT_SIZE];
        info[..7].copy_from_slice(&[8, 0, 0x74, 1, 8, 6, 16]);
        assert_eq!(Command::Info.reply(&info), Some(Reply::Unsupported));
        info[3] = 2;
        assert_eq!(Command::Info.reply(&info), Some(Reply::Supported { max: 8, visible: 6, name_max: 16, events: false }));
        info[3] = 4;
        assert_eq!(Command::Info.reply(&info), Some(Reply::Supported { max: 8, visible: 6, name_max: 16, events: true }));
        info[5] = 9;
        assert_eq!(Command::Info.reply(&info), Some(Reply::Unsupported));
        info[0] = 0xA7;
        assert_eq!(Command::Info.reply(&info), None);
    }

    #[test]
    fn layer_names_must_match_the_requested_index_and_be_valid_utf8() {
        let mut report = [0; REPORT_SIZE];
        let command = Command::Name { layer: 3, max_len: 16 };
        report[..8].copy_from_slice(&[8, 0, 0x75, 3, 3, b'W', b'e', b'b']);
        assert_eq!(command.reply(&report), Some(Reply::Name(Some("Web".into()))));
        assert_eq!(Command::Name { layer: 4, max_len: 16 }.reply(&report), None);
        report[5] = 0xFF;
        assert_eq!(command.reply(&report), Some(Reply::Name(None)));
        report[4] = 17;
        assert_eq!(command.reply(&report), Some(Reply::Name(None)));
    }

    #[test]
    fn long_names_require_v3_info_and_respect_the_advertised_capacity() {
        let mut info = [0; REPORT_SIZE];
        info[..7].copy_from_slice(&[8, 0, 0x74, 2, 32, 32, 24]);
        let mut report = [0; REPORT_SIZE];
        report[..5].copy_from_slice(&[8, 0, 0x75, 31, 24]);
        let name = "é😀".repeat(4);
        assert_eq!(name.len(), 24);
        report[5..29].copy_from_slice(name.as_bytes());
        for (version, advertised, limit) in [(2, 24, 16), (3, 20, 20), (3, 24, 24), (3, 255, 24)] {
            info[3] = version;
            info[6] = advertised;
            let Some(Reply::Supported { max: 32, visible: 32, name_max, .. }) = Command::Info.reply(&info) else {
                panic!("INFO should support layer metadata v{version}");
            };
            assert_eq!(name_max, limit);
            let command = Command::Name { layer: 31, max_len: name_max };
            assert_eq!(command.reply(&report), Some(Reply::Name((limit == 24).then(|| name.clone()))));
        }
        report[4] = 25;
        assert_eq!(Command::Name { layer: 31, max_len: 24 }.reply(&report), Some(Reply::Name(None)));
    }

    #[test]
    fn get_reads_the_device_layer_and_ignores_other_reports() {
        let mut report = [0; REPORT_SIZE];
        report[..4].copy_from_slice(&[8, 0, 0x77, 0xFF]);
        assert_eq!(Command::Get.reply(&report), Some(Reply::HostLayer(NO_LAYER)));
        report[3] = 3;
        assert_eq!(Command::Get.reply(&report), Some(Reply::HostLayer(3)));
        for command in [7, 0xFF, 0xA7] {
            report[0] = command;
            assert_eq!(Command::Get.reply(&report), None);
        }
    }

    #[test]
    fn restores_a_layer_lost_to_suspend_without_rewriting_a_matching_layer() {
        let mut sync = LayerSync::default();
        assert_eq!(sync.next(Some(3), None), Some(3));
        assert_eq!(sync.next(Some(3), None), None);
        assert_eq!(sync.next(None, Some(3)), None);
        assert_eq!(sync.next(None, None), None);
        assert_eq!(sync.next(None, Some(NO_LAYER)), Some(3));
        assert_eq!(sync.next(None, Some(3)), None);
        assert_eq!(LayerSync::default().next(Some(3), None), Some(3));
    }

    #[test]
    fn reconciliation_clears_unwanted_overlays_and_prefers_fresh_focus() {
        let mut sync = LayerSync::default();
        assert_eq!(sync.next(Some(NO_LAYER), None), Some(NO_LAYER));
        assert_eq!(sync.next(None, Some(2)), Some(NO_LAYER));
        assert_eq!(sync.next(Some(4), None), Some(4));
        assert_eq!(sync.next(Some(5), Some(NO_LAYER)), Some(5));
    }

    #[test]
    fn set_matches_layer_byte_and_handles_rejection() {
        let mut echo = [0; REPORT_SIZE];
        echo[..4].copy_from_slice(&[7, 0, 0x77, 3]);
        assert_eq!(Command::Set(3).reply(&echo), Some(Reply::Applied));
        assert_eq!(Command::Set(4).reply(&echo), None);
        echo[0] = 0xFF;
        assert_eq!(Command::Set(3).reply(&echo), Some(Reply::Rejected));
        assert_eq!(for_keyboard(8, 8), NO_LAYER);
        assert_eq!(for_keyboard(7, 8), 7);
    }
}
