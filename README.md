# BastardKB monorepo

The WebHID configurator and desktop agent live in `apps/`. QMK userspace lives in a private submodule at `firmware/qmk`, pinned per branch. BastardKB QMK itself is an opt-in submodule at `firmware/qmk_firmware`. The RP2040 signed bootloader (bkboot) is in `firmware/bootloader`; the EC11 firmware builds are bkboot apps.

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
| `moon run bootloader:build` | Build bkboot (needs the owner's **public** key) |
| `moon run protocol:generate` / `moon run protocol:check` | Regenerate or check the shared protocol declarations |

## Firmware tooling

Firmware builds require the QMK CLI, GNU Make, ARM GNU Embedded GCC and binutils on `PATH`. The main and signed EC11 variants use [BastardKB QMK `7091252`](https://github.com/Bastardkb/bastardkb-qmk/tree/70912524452a217d056f22658713e3932a1f016b), pinned as the submodule `firmware/qmk_firmware`. It is about 2 GB with its own submodules, so `git submodule update --init --recursive` skips it (`update = none`). Check it out once before building firmware:

```sh
git -c submodule.firmware/qmk_firmware.update=checkout submodule update --init --recursive firmware/qmk_firmware
```

`mise.toml` sets `QMK_HOME` to that checkout, so `mise exec -- moon run qmk:build` uses it; override `QMK_HOME` to build against another checkout. The task points `QMK_USERSPACE` at `firmware/qmk` just for the builds; it does not write the global QMK configuration.

The bootloader firmware build requires Pico SDK 1.5.1 with TinyUSB and a board ID and **public** key; see [bootloader build instructions](firmware/bootloader/README.md). Signing, first install and the ROM escape build are in the [userspace README](firmware/qmk/README.md). Do not pass a private key to a build task. No attached keyboard or key is required for host tests.

Moon orchestrates Nuxt, Cargo, QMK and CMake. Bazel only builds and runs the QMK C module suites and the bkboot core C suite. Cross builds and app builds retain their native toolchains.

## CI access

For CI to check firmware, create a GitHub fine-grained personal access token with only `Contents: Read-only` on `wh1teend/qmk_userspace` and `wh1teend/qmk_modules` (its private vendor-module submodule, a mirror of `Bastardkb/qmk_modules` with security fixes). In `wh1teend/bastardkb-monorepo`, add it under **Settings → Secrets and variables → Actions → New repository secret**, named `QMK_USERSPACE_TOKEN`. CI uses the ordinary repository token for the monorepo checkout and the separate read-only token for the recursive firmware checkout. Without the secret it reports that firmware tests were skipped and still checks the apps. The firmware release workflow uses the same token.

App and bootloader protocol outputs are checked even without the QMK credential. The QMK outputs are checked only when its checkout is available.

Push changes from `firmware/qmk` to its `monorepo` branch before publishing the parent gitlink. Never generate a link to an unpublished QMK commit.

## Deploy and firmware releases

The configurator is a static site on Cloudflare Workers (`apps/configurator/wrangler.jsonc`, worker `bastardkb-configurator`). `.github/workflows/deploy.yml` builds it with `nuxt generate` and runs `wrangler deploy` on every push to `main` that touches the app, on manual dispatch, and after each firmware release. Locally, `moon run configurator:deploy` does the same after `wrangler login`.

Pushing a tag `fw-v<N>` runs `.github/workflows/firmware-release.yml` on macOS with the pinned GCC 8.5 toolchain. It builds and audits the Charybdis 3x6 and 3x5 `ec11` apps, signs them as version `N`, builds bkboot for each board, and publishes a GitHub release with the `.bkfw` packages, the first-install UF2s and `bkfw-manifest.json`. The deploy then copies the latest release's packages into the site, so the Firmware page offers them without a download. `N` must be above the version installed on the keyboards (bkboot rejects lower ones), so tag releases in order: `git tag fw-v12 && git push origin fw-v12`.

One-time setup, all in `wh1teend/bastardkb-monorepo` → **Settings**:

1. **Cloudflare.** Create an API token with the *Edit Cloudflare Workers* template and copy the account ID from the Workers overview. Add repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Without them the deploy workflow skips with a notice. The first deploy creates the worker on `bastardkb-configurator.<account>.workers.dev`; attach a custom domain in the Cloudflare dashboard if wanted.
2. **Signing.** Under **Environments**, create `release`, add yourself as a required reviewer, limit deployment tags to `fw-v*`, and add the environment secret `BKBOOT_SIGNING_KEY` with the Ed25519 PKCS#8 PEM (paste it straight from 1Password). The workflow refuses a key whose public half differs from `BKBOOT_PUBLIC_KEY_HEX` in the workflow file.
3. **Firmware sources.** `QMK_USERSPACE_TOKEN` as above.
