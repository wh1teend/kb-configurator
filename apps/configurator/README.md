# BastardKB Configurator

Local WebHID configurator for BastardKB Charybdis and Dilemma keyboards running
VIA-compatible QMK firmware. Use Chrome or Edge to connect. Some features
require Argos-enabled firmware. The Charybdis `ec11` keymaps in `../../firmware/qmk`
include Argos support.

The interface uses shadcn-vue, Tailwind CSS, and Lucide icons with a fixed
dark theme. English and Russian are available from the connect page and the
sidebar; both use the bundled Onest Variable font. The language choice does not
change physical key legends or the keyboard layout language.

- **Keymap**: Layers, keycodes, and encoder press and rotation assignments.
- **Combos**, **Macros**, and **Key actions**: Configure combos, macros, and Tap Dance.
- **Keyboard settings** and **RGB configuration**: Adjust pointing controls,
  timing, lighting, and per-key colours; import or export configuration from Settings.
- **Apps**: Map foreground apps to layers and configure the desktop layer
  overlay in the optional `bastard-agent` helper. When the helper has granted
  this site access, the configurator sends the connected keyboard's layout and
  updates it after keymap edits. The overlay needs layer metadata v4 firmware.
- **Test keyboard**: Inspect browser key events or the live VIA matrix while QMK
  Secure is unlocked (hold both outermost top keys).
- **Design**: Preview and save a custom VIA v3 keyboard definition in your browser.

## Run

```sh
pnpm install
pnpm dev            # http://localhost:3000
```

Open it in Chrome or Edge and press **Connect**, or pick an example keymap to
try everything against the in-memory firmware simulator (`app/lib/sim/device.ts`,
loaded with the real ec11 keymaps).

On Charybdis, choose a pointing device or encoder for each half; they share
the same spot. On Dilemma, choose the pointing device and encoder separately.

```sh
pnpm test           # protocol, simulator, keycode, layout and macro tests
pnpm typecheck
pnpm generate       # static build in .output/public
```

## Notes

- Most VIA and Argos edits are written to the keyboard as you make them.
  Global RGB settings, macros, and Tap Dance actions have their own save controls.
  Apps saves rules and overlay settings in `bastard-agent`, and Design saves
  definitions in the browser.
- The HID transport sends one request at a time and matches replies by their
  echoed header. If a reply times out it stops talking to the keyboard until you
  press **Reconnect**, instead of guessing which reply belongs to which request.
- [UI conventions and translations](docs/ui.md)
- [Byte-level protocol notes and firmware references](../../docs/protocol/raw-hid.md)
