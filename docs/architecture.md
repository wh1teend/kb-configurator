# Architecture

- `apps/configurator` is a Nuxt static SPA. It uses WebHID to communicate with keyboards or an in-process simulator and calls the optional agent over HTTP on loopback.
- `apps/agent` is the Rust desktop helper. It listens for unsolicited text-slot and layer events, applies foreground application rules, and renders the layer HUD. Its HTTP API retains its existing origin approval and payload validation.
- `firmware/qmk` is the userspace overlay ([qmk_userspace](https://github.com/wh1teend/qmk_userspace)), a submodule pinned per branch. It builds against BastardKB QMK, pinned as the opt-in submodule `firmware/qmk_firmware` (not fetched by a plain recursive update because of its size); the recursive `modules/bastardkb` submodule supplies vendor modules. Its EC11 builds are apps for `firmware/bootloader` ([kbboot](https://github.com/wh1teend/kbboot)), the RP2040 signed updater bkboot, also a submodule.
- `packages/protocol/spec` describes shared wire constants, report layouts, and HUD JSON records. Committed TypeScript, Rust, and C declarations let every consumer build without a generation step. Regenerate them together with `moon run protocol:generate` and use `moon run protocol:check` to detect drift. The [protocol notes](protocol/raw-hid.md) explain transactions and compatibility.

Moon orchestrates the workspace. Nuxt and Cargo build the apps; QMK and CMake build the device images. Bazel builds only host C tests with pinned inputs. Neither Bazel nor CI provisions or flashes a device.
