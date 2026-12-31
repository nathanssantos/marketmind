# Scripts

Repository-level scripts, by category. Backend-only scripts live in `apps/backend/scripts/<category>/`.

| Script | What it does | How to run |
| --- | --- | --- |
| `setup/setup.sh` | First setup: checks Node 26 (24 also works) and pnpm 11, installs, creates the `.env` files with new keys, starts the database, migrates and builds the packages | `./scripts/setup/setup.sh` |
| `setup/install-hooks.sh` | Git hook that refuses a direct push to `main` | `./scripts/setup/install-hooks.sh` |
| `setup/github.sh` | Creates and configures the GitHub repository (used once, for a new copy of the project) | `./scripts/setup/github.sh` |
| `audit/shade-literals.mjs` | Colors written by hand instead of a semantic token | `pnpm lint:shades` |
| `audit/dialog-rules.mjs` | Dialogs outside the shared primitives | `pnpm lint:dialogs` |
| `audit/panel-rules.mjs` | Hand-made list rows and loading texts | `pnpm lint:panels` |
| `audit/dialog-i18n-keys.mjs` | Dialog text keys outside [the convention](../docs/I18N_DIALOG_KEYS.md) | `pnpm lint:i18n:dialogs` |
| `audit/i18n-key-coverage.mjs` | Used keys without a text, and locales with different keys | `pnpm lint:i18n:coverage` |
| `visual/gallery.mjs` | Captures the main screen, every dialog and every Settings tab in both themes | `node scripts/visual/gallery.mjs` |
| `visual/diff.mjs` | Compares a gallery session with the saved images | `node scripts/visual/diff.mjs [session]` |
| `visual/marketing-screenshots.mjs` | Images of the site, with sample data | see [RELEASE_PROCESS](../docs/RELEASE_PROCESS.md) |
| `perf/run-chart-perf.sh` | Runs the chart performance specs and compares with the baseline | `./scripts/perf/run-chart-perf.sh` |
| `perf/update-baseline.ts` | Saves the last run as the baseline | `pnpm --filter @marketmind/electron test:perf:update` |
| `mcp-install.mjs` | Registers the agent servers in `~/.claude.json` | `pnpm mcp:install` (`--dry-run`, or `pnpm mcp:uninstall`) |
| `ensure-mcp-build.mjs` | Builds the agent servers after an install when a build is missing | runs by itself |

The audits share `audit/source-audit.mjs`. Every audit fails on a finding; `--list` only prints them.

`visual/diff.mjs` accepts up to 40,000 different pixels per image (3.1% of 1440×900). The same screen moves by up to 2.9% right after the dev server starts, and a real layout change moves more than 5%. `VISUAL_DIFF_MAX_PIXELS` and `VISUAL_DIFF_THRESHOLD` change the limits.
