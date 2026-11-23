# Charybdis Configurator

Local web configurator for BastardKB Charybdis Mini (3x6) and Nano (3x5) running
the `ec11` QMK keymaps from `../qmk_userspace` (VIA + BastardKB `argos` and
`bk_pointing_device` modules, EC11 encoder on the left half). It talks to the
keyboard over WebHID, so it needs Chrome or Edge. The UI follows BastardKB's
Argos (daisyUI `dim` theme, DM Sans).

Pages: Keymap (layers, keycode picker with keyboard languages, encoder
press/CCW/CW per layer), Combos, Macros, Keyboard settings (trackball modes,
term settings, export/import of the whole configuration), RGB configuration
(global effects, per-key and per-layer colours), Key actions (tap dance), Test
keyboard (browser key events, or the live VIA matrix while QMK Secure is
unlocked: hold both outermost top keys).

## Run

```sh
pnpm install
pnpm dev            # http://localhost:3000
```

Open it in Chrome or Edge and press **Connect**, or **Load example keymap** to
try everything against the in-memory firmware simulator (`app/lib/sim/device.ts`,
loaded with the real ec11 keymaps).

```sh
pnpm test           # protocol, simulator, keycode, layout and macro tests
pnpm typecheck
pnpm generate       # static build in .output/public
```

## Notes

- Every change is written to the keyboard immediately (VIA/Argos store it in
  EEPROM), except global RGB settings (**Save to keyboard**), macros and tap
  dances, which are written on **Save**/**Confirm**.
- The HID transport sends one request at a time and matches replies by their
  echoed header. If a reply times out it stops talking to the keyboard until you
  press **Reconnect**, instead of guessing which reply belongs to which request.
- Byte-level protocol notes with firmware references: `docs/protocol.md`.
