use anyhow::{Context, Result, ensure};
use x11rb::{
    connection::Connection,
    protocol::{
        xproto::{ConnectionExt as _, KEY_PRESS_EVENT, KEY_RELEASE_EVENT},
        xtest::ConnectionExt as _,
    },
    rust_connection::RustConnection,
};
use xkeysym::Keysym;

use crate::protocol_generated::TEXT_SLOT_MAX_LEN;

pub struct X11Input {
    display: RustConnection,
    root: u32,
}

impl X11Input {
    pub fn new() -> Result<Self> {
        let (display, screen) = x11rb::connect(None)?;
        display.xtest_get_version(2, 2)?.reply().context("XTEST is unavailable")?;
        let root = display.setup().roots[screen].root;
        Ok(Self { display, root })
    }

    pub fn type_text(&self, text: &str) -> Result<()> {
        ensure!(text.len() <= TEXT_SLOT_MAX_LEN, "slot text exceeds the protocol limit");
        let mut symbols = [0; TEXT_SLOT_MAX_LEN];
        let mut len = 0;
        for (ch, symbol) in text.chars().zip(&mut symbols) {
            *symbol = Keysym::from_char(ch).raw();
            ensure!(*symbol != 0, "the slot contains a character that has no X11 keysym");
            len += 1;
        }

        let setup = self.display.setup();
        let first = setup.min_keycode;
        let count = setup.max_keycode - first + 1;
        let keyboard = self.display.get_keyboard_mapping(first, count)?;
        let modifiers = self.display.get_modifier_mapping()?.reply()?;
        let layout = keyboard.reply()?;
        let width = layout.keysyms_per_keycode;
        let keycode = unused_keycode(first, width, &layout.keysyms, &modifiers.keycodes)
            .context("X11 has no free keycode for temporary text input")?;

        let mut mapping = [0u32; u8::MAX as usize];
        let mapping = &mut mapping[..usize::from(width)];
        let mut last = 0;
        let result: Result<()> = (|| {
            for &sym in &symbols[..len] {
                if sym != last {
                    // The same symbol in every level/group ignores the active XKB layout.
                    mapping.fill(sym);
                    self.display.change_keyboard_mapping(1, keycode, width, mapping)?.check()?;
                    last = sym;
                }
                self.display.xtest_fake_input(KEY_PRESS_EVENT, keycode, 0, self.root, 0, 0, 0)?;
                // Leave the mapping in place while the focused client handles the press.
                self.display.xtest_fake_input(KEY_RELEASE_EVENT, keycode, 12, self.root, 0, 0, 0)?.check()?;
            }
            Ok(())
        })();
        let restore: Result<()> = (|| {
            // A layout change may already have replaced our temporary mapping.
            let current = self.display.get_keyboard_mapping(keycode, 1)?.reply()?;
            if last != 0 && current.keysyms.first() == Some(&last)
                && current.keysyms.iter().all(|&sym| sym == last || sym == 0)
            {
                mapping.fill(0);
                self.display.change_keyboard_mapping(1, keycode, width, mapping)?.check()?;
            }
            Ok(())
        })();
        result.and(restore).context("injecting text through X11")
    }
}

fn unused_keycode(first: u8, width: u8, symbols: &[u32], modifiers: &[u8]) -> Option<u8> {
    if width == 0 {
        return None;
    }
    symbols.chunks_exact(usize::from(width)).enumerate().rev().find_map(|(index, row)| {
        let keycode = first.checked_add(u8::try_from(index).ok()?)?;
        (row.iter().all(|&sym| sym == 0) && !modifiers.contains(&keycode)).then_some(keycode)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_uses_a_keycode_with_no_symbols_or_modifiers() {
        // 8 is a nonblank key; 10 is reserved as a modifier. Only 9 is safe to change.
        assert_eq!(unused_keycode(8, 2, &[0, 1, 0, 0, 0, 0], &[10]), Some(9));
        assert_eq!(unused_keycode(8, 2, &[0, 1, 0, 0, 0, 0], &[9, 10]), None);
        assert_eq!(unused_keycode(8, 0, &[], &[]), None);
    }
}
