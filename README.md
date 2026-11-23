# Charybdis Configurator

Local web configurator for BastardKB Charybdis Mini (3x6) and Nano (3x5) running
the `ec11` QMK keymaps from `../qmk_userspace` (VIA + BastardKB `argos` and
`bk_pointing_device` modules, EC11 encoder on the left half). It talks to the
keyboard over WebHID, so it needs Chrome or Edge.

Pages: keymap (with encoder press/CCW/CW per layer), macros, lighting (RGB
matrix + per-key colours per layer), combos, tap dance, timing, trackball modes.

## Run

```sh
pnpm install
pnpm dev            # http://localhost:3000
```

Open it in Chrome or Edge and press **Connect**, or use a **Demo** button to try
everything against the in-memory firmware simulator (`app/lib/sim/device.ts`).

```sh
pnpm test           # protocol, simulator, keycode, layout and macro tests
pnpm typecheck
pnpm generate       # static build in .output/public
```

## Notes

- Every change is written to the keyboard immediately (VIA/Argos store it in
  EEPROM), except global RGB settings, which need **Save to keyboard**.
- The HID transport sends one request at a time and matches replies by their
  echoed header. If a reply times out it stops talking to the keyboard until you
  press **Reconnect**, instead of guessing which reply belongs to which request.
- Byte-level protocol notes with firmware references: `docs/protocol.md`.
