# bastard-agent

Text Slots keys on a supported QMK keyboard send the stored UTF-8 text to bastard-agent over USB. The agent enters it into the focused application using the OS input API, without changing your keyboard layout or clipboard. The text stays on the keyboard; use the BastardKB Configurator to assign and edit slots.

bastard-agent supports Text Slots event v2 (256 slots, up to 1024 UTF-8 bytes per slot, subject to available keyboard storage) and v1 (32 slots, up to 126 UTF-8 bytes per slot).

## Install and run

Use the `bastard-agent-<target>` **Release builds** GitHub Actions artifact for your OS and architecture, or build from this directory with a current stable Rust toolchain:

```sh
cargo build --release --locked
```

Keep the executable in a permanent location if you plan to enable **Start at login**. Run only one instance to avoid typing a slot twice.

### macOS

1. Install the Xcode Command Line Tools (`xcode-select --install`) if building from source.
2. Build the app with `sh macos/bundle.sh` (or `moon run agent:bundle` from the monorepo root). It creates `target/release/BastardAgent.app`: the release binary, its icon and `Info.plist`, ad-hoc signed. Move it to `/Applications` and open it. It lives in the menu bar only, with no Dock icon.
3. On the first launch, follow the Accessibility prompt and allow **BastardAgent** in **System Settings → Privacy & Security → Accessibility**. Open the app from `/Applications` before enabling **Start at login**, so the login item points there.

macOS keeps the Accessibility grant only while the app's signing identity stays the same. `bundle.sh` signs with `BASTARD_AGENT_SIGN_IDENTITY`, or with a `BastardAgent Dev` code signing identity if your login keychain has one; a self-signed certificate with the Code Signing extended key usage is enough. Then you grant Accessibility once and later builds keep it. Without such an identity the app is ad-hoc signed, every build is a new identity, and macOS asks again; if typing stops, remove BastardAgent from the list, add it again and restart it. The bare `target/release/bastard-agent` binary still runs from a terminal, but then macOS attributes Accessibility to the terminal. `macos/make-icon.sh` regenerates `macos/AppIcon.icns` from the configurator logo.

### Windows

Copy `bastard-agent.exe` (built under `target\release` if building from source) to a permanent folder and double-click it. Look in the system tray overflow if the icon is hidden. A source build needs the Rust MSVC toolchain and Visual Studio Build Tools with **Desktop development with C++**.

Windows blocks normal apps from sending input to higher-integrity windows, including elevated applications. No administrator rights are needed for ordinary use or for **Start at login**.

### Linux

A source build needs the `libxkbcommon` development package, for example `sudo apt install libxkbcommon-dev` on Debian/Ubuntu or `sudo dnf install libxkbcommon-devel` on Fedora. A downloaded binary needs the corresponding runtime library. The tray uses a StatusNotifierItem host (built into KDE Plasma; on GNOME use an AppIndicator extension). Without one, use `--headless` or `--print`.

Install `/etc/udev/rules.d/70-text-slots.rules` with this rule to allow the active local desktop user to open the USB interfaces:

```udev
SUBSYSTEM=="hidraw", ATTRS{idVendor}=="a8f8", TAG+="uaccess"
```

If you configure other VID/PID pairs, add one rule per pair with both `ATTRS{idVendor}` and `ATTRS{idProduct}` in lower-case hexadecimal. Apply it with `sudo udevadm control --reload-rules`, then unplug and reconnect the keyboard. `uaccess` applies to a local session; an SSH/service-only account may need an administrator to assign an appropriate narrowly scoped group rule. Do not run the helper as root. For a downloaded binary, run `chmod +x bastard-agent` if needed, then `./bastard-agent` from your graphical session.

Install `zenity` if you want to approve configurator websites from the graphical permission dialog. Without a graphical session or `zenity`, edit `allowed_origins` manually and restart the helper.

- **X11:** Uses XTEST with a temporarily mapped spare keycode so characters do not depend on the active keyboard layout. The X server must support XTEST and have a free keycode.
- **Wayland:** Tries Enigo’s Wayland backend first (requires a compositor that exposes the virtual keyboard protocol), then falls back to XWayland if it cannot initialize. XWayland can type only into X11/XWayland apps. Native GNOME Wayland apps are unsupported: Mutter does not expose the required virtual keyboard or background clipboard data-control protocols, and Enigo’s libei backend can inject only keys present in the compositor’s keymap, not arbitrary Unicode. Use an Xorg session, when available, or an XWayland app on GNOME. Wayland input support varies by compositor and is not hardware-tested here.

## Tray and CLI

The tray menu shows the version and connected keyboard count, then **Layer for <app>** (the foreground app's layer rule) and **Per-app layers**, then **Layer overlay** (show/hide and position) and **Show layer in menu bar**, then **Pause / Resume**, a **Settings** submenu (**Start at login**, **Allow a new site…**, **Trusted sites**, **Refresh app list**, **Open log folder**), and **Quit BastardAgent**. Pausing discards slot presses and clears the keyboard's active app layer. Disabling **Per-app layers** also clears the app layer but leaves text typing enabled. The helper rescans about every two seconds and shares the raw HID device with VIA and the Configurator rather than claiming exclusive access.

On macOS the menu bar shows the current layer name next to the logo (from the keyboard's layer metadata, or `Layer N`). Uncheck **Show layer in menu bar** to keep only the icon; the choice is saved as `tray_layer = false` in `config.toml`. `assets/make-tray-icon.sh` regenerates the icon mask `src/tray-icon.a8` from `assets/logo.svg`.

```sh
bastard-agent --headless  # type and switch app layers without a tray; run in a desktop session
bastard-agent --print     # print slot text; no typing, HID writes, app tracking, API, or tray
bastard-agent --hud-demo  # preview sample layers without a keyboard, typing, or an API server
```

Diagnostics go to stderr in these modes as well as to rotating log files. `--print` is useful without a graphical session. Press Ctrl+C to stop. On Windows, run the release GUI-subsystem executable from a console with `Start-Process -Wait -NoNewWindow .\bastard-agent.exe -ArgumentList '--print'` in PowerShell, so it can attach to the existing console. Treat connected keyboards as trusted: any matching raw HID interface can send text to the focused application. Test in a text editor before using a new slot in a terminal or a form. Some applications or protected fields reject simulated input. The typing backend does not support NUL characters.

## Configuration

The default accepts VID `0xA8F8` on HID usage page `0xFF60`, usage `0x61`. Additional USB VID/PID pairs must also expose this same HID usage. To add a pair, create `config.toml` in the appropriate directory and restart:

| OS | Config directory | Log directory |
| --- | --- | --- |
| macOS | `~/Library/Application Support/bastard-agent` | `~/Library/Logs/bastard-agent` |
| Windows | `%APPDATA%\bastard-agent` | `%LOCALAPPDATA%\bastard-agent\logs` |
| Linux | `${XDG_CONFIG_HOME:-~/.config}/bastard-agent` | `${XDG_STATE_HOME:-~/.local/state}/bastard-agent/logs` |

Upgrading from `text-slots-helper`: quit the old app and launch `bastard-agent` from its permanent location. If the new config directory does not exist, the agent copies the previous `config.toml`, preserving trusted sites and rules. It leaves the old config and logs intact. The first tray or headless launch moves any enabled **Start at login** registration to the new name and executable.

```toml
[[devices]]
vid = 0x1209
pid = 0x1234
```

On Linux, add `input_backend = "x11"` or `input_backend = "wayland"` at the top of the file (before `[[devices]]`) to force one backend. The default `"auto"` chooses based on the desktop session and enables the Wayland-to-XWayland fallback.

## Per-app layers

Run the helper normally or with `--headless`, connect a keyboard with layer metadata protocol v2 or newer, then open **Apps** in the BastardKB Configurator. Foreground changes apply immediately on macOS, Windows and X11. Each app can overlay one layer until it loses focus. Apps without a rule leave no overlay. Rules use macOS bundle IDs or lowercase executable filenames (including `.exe` on Windows); the optional `name` is a label.

The helper updates the app list on macOS app launches and exits, Windows window show/destroy events (coalesced for about 300 ms), and X11 client-list changes. **Refresh app list** in the tray and **Refresh apps** in the configurator force a rescan. The app list contains app IDs and names, not window titles or executable paths.

To assign a layer without opening the configurator, focus the app first, then choose **Layer for &lt;App&gt;** in the tray. The tray shows **In front: &lt;App&gt;** and checks the current assignment. It uses the attached keyboards’ visible layer names (up to 24 UTF-8 bytes on layer metadata v3, or 16 on v2), falling back to **Layer N**. If several supported keyboards are attached, it offers the layers visible on all of them. Choose **None** to remove a rule.

Every two seconds the helper checks the foreground app and verifies the overlay on connected v2 keyboards, restoring it if USB suspend cleared it. It also reapplies the desired overlay at reconnect.

You can also edit the configuration directly. Put `api_port` and `allowed_origins` before any `[[app_layers]]` or `[[devices]]` table. Restart the helper after editing the file.

```toml
api_port = 47613
allowed_origins = ["http://localhost:3017", "http://127.0.0.1:3017"]

[[app_layers]]
app = "com.apple.TextEdit"
name = "TextEdit"
layer = 3
```

On Linux the app tracker requires an X11 session and a window manager with EWMH active-window and client-list support. App tracking is unavailable on Wayland, even if text typing works there.

To measure the host-side dispatch path without a v2 keyboard, launch with `TEXT_SLOTS_TRACE_LAYERS=1` and switch between apps assigned different layers. The logs include `HOST_LAYER dispatch` entries with `source="notification"` and `write_call_us`. The entry marked `mock=true` is a simulated write, not USB latency. If a v2 keyboard is present, `mock=false` entries also report when its HID write returns.

## Layer overlay

Run the helper in the tray with layer metadata v4 firmware and connect the keyboard in the BastardKB Configurator once to send its layout. The configurator updates the saved layout when the keymap or layer names change. The overlay shows the top active non-default layer when you hold it for 150 ms by default, and immediately hides when you return to the default layer. It follows the display under the pointer, stays above normal windows, and does not take focus or block clicks. The **Layer overlay** submenu toggles it and moves it. `--hud-demo` previews the overlay without a keyboard.

The overlay is available on macOS, Windows and composited X11 sessions; it is not available on Wayland (including XWayland). The loopback layout API still works on Wayland and in `--headless`, but those modes do not display an overlay.

Adjust the settings in the configurator or add a `[hud]` table to `config.toml` and restart the agent. Size is a scale from 0.5 to 2; opacity runs from 0.2 to 1. `delayMs` is 0–2000, and `excludedLayers` lists layer indexes (0–31) that should never display the overlay.

```toml
[hud]
enabled = true
position = "bottom" # "top" and "center" are also available
size = 1.0
opacity = 0.94
delayMs = 150
excludedLayers = []
```

### Local API

The helper only listens on loopback (`127.0.0.1:47613` by default) and rejects other Host headers. `GET /v1/status` returns the foreground app, pause state, connected keyboards with their `hostLayers` flag, `appsRefreshedAt`, and `rulesRevision`. `GET /v1/apps` returns the cached `{ "apps": [...], "refreshedAt": "UTC RFC 3339 timestamp" }` snapshot. `appsRefreshedAt` matches the snapshot timestamp. Send a bodyless `POST /v1/apps/refresh` for a new snapshot.

`GET /v1/rules` returns `{ "revision": 0, "rules": [] }` with `ETag: "0"` (example). `PUT /v1/rules` accepts a JSON array of `{ "app": "id", "name": "Label", "layer": 3 }` and requires `If-Match` set to that quoted ETag. Use `[]` to clear all rules. A stale revision returns HTTP 409 with the current envelope and ETag, without saving. API and tray writes share one persistent revision in `config.toml`. The limit is 4096 rules and 16 MiB per request.

`GET /v1/hud` returns `{ "settings": {…}, "layouts": [{ "vid": 43256, "pid": 1, "name": "Keyboard" }] }`. `PUT /v1/hud/settings` accepts any subset of the `[hud]` settings as JSON, persists them, and returns the updated settings object. `PUT /v1/hud/layout` accepts `{ vid, pid, name, keys: [{ id, x, y, w, h, r, rx, ry }], layers: [{ index, name, color, legends: { [keyId]: { label, sub? } } }] }` and returns HTTP 204. Geometry is in key units; rotation is in degrees around `(rx, ry)`. Layout files are stored as `hud-layouts/<vid>-<pid>.json` in the config directory, with VID and PID in hexadecimal. The request limit is 2 MiB. These routes use the same Host and Origin checks as the app-layer API.

The default web origins are `http://localhost:3017` and `http://127.0.0.1:3017`. To trust another exact HTTPS origin or an HTTP origin on `localhost` or `127.0.0.1`, open the tray menu and choose **Allow a new site…**. Return to the configurator within two minutes. Only the first eligible unknown origin can open an **Allow** / **Deny** dialog; the window closes after the decision. Click **Allow** only if the dialog shows the exact site you intended. **Allow** persists the origin to `allowed_origins`; **Deny** is remembered for this helper run. You can cancel a waiting window from the tray or revoke an origin using **Trusted sites**. In `--headless` mode, edit `allowed_origins` and restart the helper instead.

Unknown eligible sites receive a readable HTTP 403 with `error: "origin_not_allowed"` and `pairing: true` only while their dialog awaits a decision. Otherwise `pairing` is `false`. A valid CORS/private-network preflight can claim an explicitly opened window, but it returns no data and grants no permission. Ineligible origins cannot claim a window. Local commands such as `curl` may call the API without an `Origin`.

VIA and Argos may take an unsolicited Text Slots or layer-state report as a command reply. Avoid pressing slot keys or changing layers while those apps read or save settings. The BastardKB Configurator recognizes and routes these reports separately.
