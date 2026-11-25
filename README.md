# BastardKB monorepo

The WebHID configurator and desktop agent live in `apps/`. QMK userspace lives in a private submodule at `firmware/qmk`, pinned per branch. The `signed-bootloader` branch also includes the RP2040 bootloader in `firmware/bootloader`.

See the [architecture](docs/architecture.md) and [wire protocol notes](docs/protocol/raw-hid.md).

## Bootstrap

With GitHub access to both private repositories and [mise](https://mise.jdx.dev/) installed:

```sh
git submodule update --init --recursive
mise install
mise exec -- pnpm install --frozen-lockfile
mise exec -- moon tasks
```

Run the commands below from the repository root using `mise exec --`, or activate mise in your shell first. After switching branches, run `git submodule update --init --recursive` and reinstall workspace dependencies if the lockfile changed.

| Command | Purpose |
| --- | --- |
| `moon run configurator:dev` | Nuxt development server |
| `CHOKIDAR_USEPOLLING=true moon run configurator:dev -- --port 3018` | Development with polling if macOS reports `EMFILE` |
| `moon run configurator:test configurator:typecheck` | Configurator tests and type checks |
| `pnpm generate` | Configurator static site in `apps/configurator/.output/public` |
| `moon run agent:build agent:test agent:clippy` | Desktop agent build, tests and lint |
| `moon run qmk:build` | EC11 RP2040 builds for Charybdis 3x6 and 3x5 |
| `moon run :test` | All tests for projects present on this branch |
| `moon run bootloader:build` | Build bkboot on `signed-bootloader` only |
| `moon run protocol:generate` / `moon run protocol:check` | Regenerate or check the shared protocol declarations |

## Firmware tooling

Firmware builds require the QMK CLI, GNU Make, ARM GNU Embedded GCC and binutils on `PATH`. The main and signed EC11 variants use [BastardKB QMK `7091252`](https://github.com/Bastardkb/bastardkb-qmk/tree/70912524452a217d056f22658713e3932a1f016b) with its own submodules initialized. Use `QMK_HOME=/absolute/path/to/bastardkb-qmk moon run qmk:build` to select the firmware checkout for this command. The task points `QMK_USERSPACE` at `firmware/qmk` just for the builds; it does not write the global QMK configuration. Prefer a separate build checkout of BastardKB QMK so compiled output does not affect another workspace.

The bootloader firmware build requires Pico SDK 1.5.1 with TinyUSB and a board ID and **public** key; see [bootloader build instructions](firmware/bootloader/README.md) on `signed-bootloader`. Do not pass a private key to a build task. No attached keyboard or key is required for host tests.

Moon orchestrates Nuxt, Cargo, QMK and CMake. Bazel only builds and runs the QMK C module suites and, on `signed-bootloader`, the bkboot core C suite. Cross builds and app builds retain their native toolchains.

## CI access

For CI to check firmware, create a GitHub fine-grained personal access token with only `Contents: Read-only` on `wh1teend/qmk_userspace`. In `wh1teend/bastardkb-monorepo`, add it under **Settings → Secrets and variables → Actions → New repository secret**, named `QMK_USERSPACE_TOKEN`. CI uses the ordinary repository token for the monorepo checkout and the separate read-only token for the recursive firmware checkout. Without the secret it reports that firmware tests were skipped and still checks the apps. Cross-compiling firmware remains a local task.

App and bootloader protocol outputs are checked even without the QMK credential. The QMK outputs are checked only when its checkout is available.

Push changes from `firmware/qmk` to its dedicated `monorepo` or `monorepo-signed-bootloader` branch before publishing the parent gitlink. Never generate a link to an unpublished QMK commit.
