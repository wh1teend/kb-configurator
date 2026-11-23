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

The tray displays the connected keyboard count, **Pause / Resume**, **Start at login**, **Open log folder**, and **Quit**. Pausing discards slot presses rather than queueing them for later. The helper rescans about every two seconds and shares the raw HID device with VIA and the Configurator rather than claiming exclusive access.

```sh
text-slots-helper --headless  # type without a tray; needs a desktop session to type
text-slots-helper --print     # print slot text to stdout; no typing, tray, or Accessibility prompt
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

VIA and Argos may take an unsolicited Text Slots report as a command reply if you press a slot key during a request. Avoid slot presses while those apps are reading or saving settings. The Charybdis Configurator recognizes and routes these reports separately.
