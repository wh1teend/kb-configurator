# Text Slots helper

Text Slots keys on a supported QMK keyboard send the stored UTF-8 text to this helper over USB. The helper enters it into the focused application using the OS input API, without changing your keyboard layout or clipboard. The text stays on the keyboard; use the Charybdis Configurator to assign and edit slots.

## Install and run

Use the executable from the **Release builds** GitHub Actions artifact for your OS and architecture, or build from this directory with a current stable Rust toolchain:

```sh
cargo build --release --locked
```

Keep the executable in a permanent location if you plan to enable **Start at login**. Run only one instance to avoid typing a slot twice.

### macOS

1. Install the Xcode Command Line Tools (`xcode-select --install`) if building from source.
2. Copy `target/release/text-slots-helper` (or the downloaded executable) somewhere permanent, then launch it. If needed, use `chmod +x text-slots-helper` before running `./text-slots-helper`.
3. On the first run, follow the Accessibility prompt. In **System Settings → Privacy & Security → Accessibility**, allow the helper. macOS may show your terminal as the requesting app for a command-line launch; grant the permission to the requester you trust. Launch the helper directly from its permanent path before enabling login startup. If it still cannot type, grant the executable itself access and restart it.

The tray-only app appears in the menu bar. A new build or a moved executable may need another Accessibility grant.

### Windows

Copy `text-slots-helper.exe` (built under `target\release` if building from source) to a permanent folder and double-click it. Look in the system tray overflow if the icon is hidden. A source build needs the Rust MSVC toolchain and Visual Studio Build Tools with **Desktop development with C++**.

Windows blocks normal apps from sending input to higher-integrity windows, including elevated applications. No administrator rights are needed for ordinary use or for **Start at login**.

### Linux

A source build needs the `libxkbcommon` development package, for example `sudo apt install libxkbcommon-dev` on Debian/Ubuntu or `sudo dnf install libxkbcommon-devel` on Fedora. A downloaded binary needs the corresponding runtime library. The tray uses a StatusNotifierItem host (built into KDE Plasma; on GNOME use an AppIndicator extension). Without one, use `--headless` or `--print`.

Install `/etc/udev/rules.d/70-text-slots.rules` with this rule to allow the active local desktop user to open the USB interfaces:

```udev
SUBSYSTEM=="hidraw", ATTRS{idVendor}=="a8f8", TAG+="uaccess"
```

If you configure other VID/PID pairs, add one rule per pair with both `ATTRS{idVendor}` and `ATTRS{idProduct}` in lower-case hexadecimal. Apply it with `sudo udevadm control --reload-rules`, then unplug and reconnect the keyboard. `uaccess` applies to a local session; an SSH/service-only account may need an administrator to assign an appropriate narrowly scoped group rule. Do not run the helper as root. For a downloaded binary, run `chmod +x text-slots-helper` if needed, then `./text-slots-helper` from your graphical session.

- **X11:** Uses XTEST with a temporarily mapped spare keycode so characters do not depend on the active keyboard layout. The X server must support XTEST and have a free keycode.
- **Wayland:** Tries Enigo’s Wayland backend first (requires a compositor that exposes the virtual keyboard protocol), then falls back to XWayland if it cannot initialize. XWayland can type only into X11/XWayland apps. Native GNOME Wayland apps are unsupported: Mutter does not expose the required virtual keyboard or background clipboard data-control protocols, and Enigo’s libei backend can inject only keys present in the compositor’s keymap, not arbitrary Unicode. Use an Xorg session, when available, or an XWayland app on GNOME. Wayland input support varies by compositor and is not hardware-tested here.

## Tray and CLI

The tray displays the connected keyboard count, foreground app and its matching layer rule, **Per-app layers**, **Pause / Resume**, **Start at login**, **Open log folder**, and **Quit**. Pausing discards slot presses and clears the keyboard's active app layer. Disabling **Per-app layers** also clears the app layer but leaves text typing enabled. The helper rescans about every two seconds and shares the raw HID device with VIA and the Configurator rather than claiming exclusive access.

```sh
text-slots-helper --headless  # type and switch app layers without a tray; run in a desktop session
text-slots-helper --print     # print slot text; no typing, HID writes, app tracking, API, or tray
```

Diagnostics go to stderr in these modes as well as to rotating log files. `--print` is useful without a graphical session. Press Ctrl+C to stop either command. On Windows, run the release GUI-subsystem executable from a console with `Start-Process -Wait -NoNewWindow .\text-slots-helper.exe -ArgumentList '--print'` in PowerShell, so it can attach to the existing console. Treat connected keyboards as trusted: any matching raw HID interface can send text to the focused application. Test in a text editor before using a new slot in a terminal or a form. Some applications or protected fields reject simulated input. The typing backend does not support NUL characters.

## Configuration

The default accepts VID `0xA8F8` on HID usage page `0xFF60`, usage `0x61`. Additional USB VID/PID pairs must also expose this same HID usage. To add a pair, create `config.toml` in the appropriate directory and restart:

| OS | Config directory | Log directory |
| --- | --- | --- |
| macOS | `~/Library/Application Support/text-slots-helper` | `~/Library/Logs/text-slots-helper` |
| Windows | `%APPDATA%\text-slots-helper` | `%LOCALAPPDATA%\text-slots-helper\logs` |
| Linux | `${XDG_CONFIG_HOME:-~/.config}/text-slots-helper` | `${XDG_STATE_HOME:-~/.local/state}/text-slots-helper/logs` |

```toml
[[devices]]
vid = 0x1209
pid = 0x1234
```

On Linux, add `input_backend = "x11"` or `input_backend = "wayland"` at the top of the file (before `[[devices]]`) to force one backend. The default `"auto"` chooses based on the desktop session and enables the Wayland-to-XWayland fallback.

## Per-app layers

Run the helper normally or with `--headless`, connect a keyboard with layer metadata protocol v2 or newer, then open **Apps** in the Charybdis Configurator. Foreground changes apply immediately on macOS, Windows and X11. Each app can overlay one layer until it loses focus. Apps without a rule leave no overlay. Rules use macOS bundle IDs or lowercase executable filenames (including `.exe` on Windows); the optional `name` is a label.

The running-app list is a snapshot taken when the helper starts. Use **Refresh app list** in the tray or **Refresh apps** in the configurator to find apps you opened since then. Refreshing the list is not needed for existing rules to apply. Every two seconds the helper checks the foreground app and verifies the overlay on connected v2 keyboards, restoring it if USB suspend cleared it. It also reapplies the desired overlay at reconnect.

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

### Local API

The helper listens on `127.0.0.1:47613` by default. Keep the default port when using the configurator. `GET /v1/status` returns the foreground app, pause state, connected keyboards with their `hostLayers` support flag, and `appsRefreshedAt`. `GET /v1/apps` returns the cached `{ "apps": [...], "refreshedAt": "UTC RFC 3339 timestamp" }` snapshot. `appsRefreshedAt` is the snapshot's `refreshedAt`; clients can check it to know when to reload the cached list. Send `POST /v1/apps/refresh` with no body to update it and get the new snapshot.

`GET /v1/rules` returns an array. `PUT /v1/rules` accepts a JSON array of `{ "app": "id", "name": "Label", "layer": 3 }` entries and replaces the full list in `config.toml`; use `[]` to clear it. The limit is 256 rules and 64 KiB per request. A keyboard only applies valid visible layers; a rule outside its layer range leaves no overlay.

Requests with an `Origin` must match `allowed_origins` exactly, including scheme and port, with no trailing slash. Configuring this list replaces the defaults; only add web origins you trust to see your running apps and change keyboard rules. Local commands such as `curl` may call the API without an `Origin`.

VIA and Argos may take an unsolicited Text Slots report as a command reply if you press a slot key during a request. Avoid slot presses while those apps are reading or saving settings. The Charybdis Configurator recognizes and routes these reports separately.
