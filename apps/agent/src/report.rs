use std::time::{Duration, Instant};

use crate::protocol_generated::{
    EVENT_MAGIC, REPORT_SIZE, TEXT_EVENT_V1, TEXT_EVENT_V2, TEXT_SLOT_CHUNK_SIZE, TEXT_SLOT_MAX_LEN,
    TEXT_SLOT_V1_COUNT, TEXT_SLOT_V1_MAX_LEN,
};

#[cfg(test)]
const V1_CHUNK: usize = REPORT_SIZE - 6;
const MIN_EXPIRY: Duration = Duration::from_millis(500);

#[derive(Default)]
struct Event {
    deadline: Option<Instant>,
    slot: u8,
    len: usize,
    next: usize,
    bytes: Vec<u8>,
}

pub struct Reports {
    legacy: [Event; 256],
    extended: [Event; 256],
    completed: Vec<u8>,
}

impl Default for Reports {
    fn default() -> Self {
        Self {
            legacy: std::array::from_fn(|_| Event::default()),
            extended: std::array::from_fn(|_| Event::default()),
            completed: Vec::new(),
        }
    }
}

struct Packet<'a> {
    extended: bool,
    id: u8,
    slot: u8,
    len: usize,
    offset: usize,
    chunk: &'a [u8],
}

impl<'a> Packet<'a> {
    fn parse(report: &'a [u8]) -> Option<Self> {
        if report.len() != REPORT_SIZE {
            return None;
        }
        let (extended, id, slot, len, offset, chunk, max) = match *report {
            [EVENT_MAGIC, TEXT_EVENT_V1, id, slot, len, offset, ref chunk @ ..] if slot < TEXT_SLOT_V1_COUNT =>
                (false, id, slot, usize::from(len), usize::from(offset), chunk, TEXT_SLOT_V1_MAX_LEN),
            [EVENT_MAGIC, TEXT_EVENT_V2, id, slot, len_lo, len_hi, off_lo, off_hi, ref chunk @ ..] =>
                (true, id, slot, usize::from(u16::from_le_bytes([len_lo, len_hi])),
                    usize::from(u16::from_le_bytes([off_lo, off_hi])), chunk, TEXT_SLOT_MAX_LEN),
            _ => return None,
        };
        if len > max || offset >= len || !offset.is_multiple_of(chunk.len()) {
            return None;
        }
        Some(Self { extended, id, slot, len, offset, chunk })
    }

    fn expiry(&self) -> Duration {
        if self.extended {
            // Keep v1's 500 ms deadline; longer v2 events get 100 ms per report.
            MIN_EXPIRY.max(Duration::from_millis(100 * self.len.div_ceil(TEXT_SLOT_CHUNK_SIZE) as u64))
        } else {
            MIN_EXPIRY
        }
    }
}

impl Reports {
    pub fn push<'a>(&'a mut self, report: &'a [u8], now: Instant) -> Option<&'a str> {
        let packet = Packet::parse(report)?;
        let Packet { extended, id, slot, len, offset, chunk } = packet;
        let events = if extended { &mut self.extended } else { &mut self.legacy };
        let event = &mut events[usize::from(id)];
        if event.deadline.is_none_or(|deadline| now >= deadline) {
            event.bytes.clear();
            if offset != 0 {
                return None;
            }
            event.deadline = Some(now + packet.expiry());
            event.slot = slot;
            event.len = len;
            event.next = 0;
            if len > chunk.len() && event.bytes.capacity() < len {
                if self.completed.capacity() >= len {
                    event.bytes = std::mem::take(&mut self.completed);
                    event.bytes.clear();
                } else {
                    event.bytes.reserve_exact(len);
                }
            }
        }
        if event.slot != slot || event.len != len || event.next != offset {
            return None;
        }

        // Keep completed IDs until expiry too, so retransmissions cannot type twice.
        let end = (offset + chunk.len()).min(len);
        let bytes = &chunk[..end - offset];
        event.next = end;
        if offset == 0 && end == len {
            return std::str::from_utf8(bytes).ok();
        }
        event.bytes.extend_from_slice(bytes);
        if end == len {
            self.completed = std::mem::take(&mut event.bytes);
            std::str::from_utf8(&self.completed).ok()
        } else {
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn packet(id: u8, slot: u8, text: &[u8], offset: usize) -> [u8; REPORT_SIZE] {
        let mut report = [0; REPORT_SIZE];
        report[..6].copy_from_slice(&[0xA7, b'T', id, slot, text.len() as u8, offset as u8]);
        let chunk = &text[offset..(offset + V1_CHUNK).min(text.len())];
        report[6..6 + chunk.len()].copy_from_slice(chunk);
        report
    }

    #[test]
    fn assembles_maximum_bytes_with_split_codepoints() {
        let now = Instant::now();
        let mut reports = Reports::default();
        let text = "ё😀".repeat(21);
        assert_eq!(text.len(), TEXT_SLOT_V1_MAX_LEN);
        for offset in [0, 26, 52, 78] {
            assert_eq!(reports.push(&packet(42, 31, text.as_bytes(), offset), now), None);
        }
        assert_eq!(
            reports.push(&packet(42, 31, text.as_bytes(), 104), now),
            Some(text.as_str())
        );
    }

    #[test]
    fn interleaves_ids_including_wraparound() {
        let now = Instant::now();
        let mut reports = Reports::default();
        let a = b"abcdefghijklmnopqrstuvwxyzA";
        let b = b"abcdefghijklmnopqrstuvwxyzB";
        assert_eq!(reports.push(&packet(255, 1, a, 0), now), None);
        assert_eq!(reports.push(&packet(0, 1, b, 0), now), None);
        assert_eq!(reports.push(&packet(0, 1, b, 26), now), std::str::from_utf8(b).ok());
        assert_eq!(reports.push(&packet(255, 1, a, 26), now), std::str::from_utf8(a).ok());
    }

    #[test]
    fn ignores_wrong_order_duplicate_and_mismatched_chunks() {
        let now = Instant::now();
        let mut reports = Reports::default();
        let text = b"abcdefghijklmnopqrstuvwxyz!";
        let first = packet(9, 1, text, 0);
        let last = packet(9, 1, text, 26);
        assert_eq!(reports.push(&last, now), None);
        assert_eq!(reports.push(&first, now), None);
        assert_eq!(reports.push(&first, now), None);
        assert_eq!(reports.push(&packet(9, 2, text, 26), now), None);
        assert_eq!(reports.push(&packet(9, 1, b"abcdefghijklmnopqrstuvwxyz!?", 26), now), None);
        assert_eq!(reports.push(&last, now), std::str::from_utf8(text).ok());
        assert_eq!(reports.push(&first, now), None);
        assert_eq!(reports.push(&last, now), None);
        let single = packet(10, 1, b"hi", 0);
        assert_eq!(reports.push(&single, now), Some("hi"));
        assert_eq!(reports.push(&single, now), None);
    }

    #[test]
    fn expires_from_first_chunk_not_last_duplicate() {
        let now = Instant::now();
        let mut reports = Reports::default();
        let text = b"abcdefghijklmnopqrstuvwxyz!";
        let first = packet(1, 0, text, 0);
        let last = packet(1, 0, text, 26);
        assert_eq!(reports.push(&first, now), None);
        assert_eq!(reports.push(&first, now + Duration::from_millis(499)), None);
        let expiry = now + Duration::from_millis(500);
        assert_eq!(reports.push(&last, expiry), None);
        assert_eq!(reports.push(&first, expiry), None);
        assert_eq!(reports.push(&last, expiry), std::str::from_utf8(text).ok());
    }

    #[test]
    fn rejects_bad_framing_and_utf8_without_poisoning_other_ids() {
        let now = Instant::now();
        let mut reports = Reports::default();
        let valid = packet(1, 0, b"hello", 0);
        for (index, value) in [(0, 0x90), (1, 0), (3, 32), (4, 0), (4, 127), (5, 1), (5, 26)] {
            let mut garbage = valid;
            garbage[index] = value;
            assert_eq!(reports.push(&garbage, now), None);
        }
        assert_eq!(reports.push(&valid[..31], now), None);
        assert_eq!(reports.push(&packet(2, 0, &[0xFF], 0), now), None);
        assert_eq!(reports.push(&valid, now), Some("hello"));
    }

    fn v2_packet(id: u8, slot: u8, text: &[u8], offset: usize) -> [u8; REPORT_SIZE] {
        let mut report = [0; REPORT_SIZE];
        report[..4].copy_from_slice(&[0xA7, b'U', id, slot]);
        report[4..6].copy_from_slice(&(text.len() as u16).to_le_bytes());
        report[6..8].copy_from_slice(&(offset as u16).to_le_bytes());
        let chunk = &text[offset..(offset + TEXT_SLOT_CHUNK_SIZE).min(text.len())];
        report[8..8 + chunk.len()].copy_from_slice(chunk);
        report
    }

    #[test]
    fn v2_reassembles_all_43_packets_with_utf8_split_across_chunks() {
        let now = Instant::now();
        let mut reports = Reports::default();
        let text = format!("x{}abc", "ё😀".repeat(170));
        assert_eq!(text.len(), TEXT_SLOT_MAX_LEN);
        for (i, offset) in (0..text.len()).step_by(TEXT_SLOT_CHUNK_SIZE).enumerate() {
            let expected = (i == 42).then_some(text.as_str());
            assert_eq!(
                reports.push(&v2_packet(255, 255, text.as_bytes(), offset), now + Duration::from_millis(i as u64 * 80)),
                expected
            );
        }
        assert_eq!(reports.push(&v2_packet(255, 255, text.as_bytes(), 1008), now + Duration::from_millis(3_361)), None);
    }

    #[test]
    fn v2_interleaves_events_and_ignores_out_of_order_or_duplicate_chunks() {
        let now = Instant::now();
        let mut reports = Reports::default();
        let a = [b'a'; 49];
        let b = [b'b'; 25];
        let old = [b'v'; 27];
        assert_eq!(reports.push(&v2_packet(255, 1, &a, 48), now), None);
        assert_eq!(reports.push(&v2_packet(255, 1, &a, 0), now), None);
        assert_eq!(reports.push(&v2_packet(255, 1, &a, 0), now), None);
        assert_eq!(reports.push(&packet(255, 1, &old, 0), now), None);
        assert_eq!(reports.push(&v2_packet(0, 2, &b, 0), now), None);
        assert_eq!(reports.push(&v2_packet(255, 1, &a, 48), now), None);
        assert_eq!(reports.push(&v2_packet(255, 2, &a, 24), now), None);
        assert_eq!(reports.push(&packet(255, 1, &old, 26), now), std::str::from_utf8(&old).ok());
        assert_eq!(reports.push(&v2_packet(0, 2, &b, 24), now), std::str::from_utf8(&b).ok());
        assert_eq!(reports.push(&v2_packet(255, 1, &a, 24), now), None);
        assert_eq!(reports.push(&v2_packet(255, 1, &a, 48), now), std::str::from_utf8(&a).ok());
    }

    #[test]
    fn v2_timeout_scales_from_the_first_packet_and_never_extends_on_progress() {
        let now = Instant::now();
        let mut reports = Reports::default();
        let text = [b'a'; 145]; // Seven packets, so 700 ms.
        let deadline = now + Duration::from_millis(700);
        for offset in (0..144).step_by(TEXT_SLOT_CHUNK_SIZE) {
            let at = if offset == 0 { now } else { deadline - Duration::from_millis(1) };
            assert_eq!(reports.push(&v2_packet(1, 0, &text, offset), at), None);
        }
        assert_eq!(reports.push(&v2_packet(1, 0, &text, 144), deadline), None);
        assert_eq!(reports.push(&v2_packet(1, 0, b"new event", 0), deadline), Some("new event"));
    }

    #[test]
    fn v2_rejects_oversize_misaligned_and_invalid_utf8_reports() {
        let now = Instant::now();
        let mut reports = Reports::default();
        assert_eq!(reports.push(&v2_packet(0, 255, &[0; 1025], 0), now), None);
        assert_eq!(reports.push(&v2_packet(0, 255, b"text", 1), now), None);
        assert_eq!(reports.push(&v2_packet(0, 255, &[0xFF], 0), now), None);
        assert_eq!(reports.push(&v2_packet(1, 255, b"text", 0), now), Some("text"));
    }
}
