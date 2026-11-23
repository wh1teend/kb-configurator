use std::time::{Duration, Instant};

pub const REPORT_SIZE: usize = 32;
const CHUNK_SIZE: usize = REPORT_SIZE - 6;
pub const MAX_TEXT: usize = 126;
const EXPIRY: Duration = Duration::from_millis(500);

struct Event {
    started: Option<Instant>,
    slot: u8,
    len: usize,
    next: usize,
    bytes: [u8; MAX_TEXT],
}

pub struct Reports([Event; 256]);

impl Default for Reports {
    fn default() -> Self {
        Self(std::array::from_fn(|_| Event {
            started: None,
            slot: 0,
            len: 0,
            next: 0,
            bytes: [0; MAX_TEXT],
        }))
    }
}

impl Reports {
    pub fn push(&mut self, report: &[u8], now: Instant) -> Option<&str> {
        let &[0xA7, b'T', id, slot, len, offset, ref chunk @ ..] = report else {
            return None;
        };
        let (len, offset) = (usize::from(len), usize::from(offset));
        if chunk.len() != CHUNK_SIZE
            || slot >= 32
            || len > MAX_TEXT
            || offset >= len
            || !offset.is_multiple_of(CHUNK_SIZE)
        {
            return None;
        }

        let event = &mut self.0[usize::from(id)];
        if event.started.is_none_or(|start| now.duration_since(start) >= EXPIRY) {
            if offset != 0 {
                return None;
            }
            event.started = Some(now);
            event.slot = slot;
            event.len = len;
            event.next = 0;
        }
        if event.slot != slot || event.len != len || event.next != offset {
            return None;
        }

        // Keep completed IDs until expiry too, so retransmissions cannot type twice.
        let end = (offset + CHUNK_SIZE).min(len);
        event.bytes[offset..end].copy_from_slice(&chunk[..end - offset]);
        event.next = end;
        if end == len {
            std::str::from_utf8(&event.bytes[..len]).ok()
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
        let chunk = &text[offset..(offset + CHUNK_SIZE).min(text.len())];
        report[6..6 + chunk.len()].copy_from_slice(chunk);
        report
    }

    #[test]
    fn assembles_maximum_bytes_with_split_codepoints() {
        let now = Instant::now();
        let mut reports = Reports::default();
        let text = "ё😀".repeat(21);
        assert_eq!(text.len(), MAX_TEXT);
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
}
