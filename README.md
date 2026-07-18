# stop-npm-postinstall

npm install-time lifecycle scripts (`preinstall`, `install`, `postinstall`) execute
**arbitrary code as the installing user** the moment you run `npm install`. They can read
your environment variables, steal credentials and SSH keys, and exfiltrate files — and
they have been the delivery mechanism for the worst supply-chain attacks in the npm
ecosystem, including the self-propagating **Shai-Hulud worm** (2025).

This repository is a research + tooling project around that risk:

1. **Research** — what has gone wrong, and how the ecosystem is responding:
   - [docs/security-incidents.md](docs/security-incidents.md) — major incidents, CVEs and
     advisories, background reading
   - [docs/package-manager-comparison.md](docs/package-manager-comparison.md) — which
     package managers run install scripts by default (**pnpm ≥ 10, Bun, Deno, and npm ≥ 12
     — released July 2026 — block them by default**; npm ≤ 11 and Yarn still run them) and
     how to disable/allowlist them
2. **Tooling** — zero-dependency Node scripts that find packages using install scripts
   without ever executing them
3. **Data** — a maintained list of scanned packages, the exact commands they run at
   install time, and a Claude-generated analysis of what each script actually does:
   - [data/packages.md](data/packages.md) — human-readable report
   - [data/packages.json](data/packages.json) — machine-readable, updated by re-scans
   - [data/analysis/](data/analysis/) — per-package install-script analysis

## TL;DR: protect yourself

```bash
# npm >= 12 (July 2026): install scripts are already blocked by default —
# approve the few packages that genuinely need to build:
npm approve-scripts

# npm <= 11: disable lifecycle scripts (user-wide)
npm config set ignore-scripts true
# ...then rebuild only the native packages you actually trust
npm rebuild esbuild sharp
```

Or use a package manager that is safe by default: **npm ≥ 12**, **pnpm ≥ 10**, **Bun**, or
**Deno**. Details and per-package allowlisting:
[docs/package-manager-comparison.md](docs/package-manager-comparison.md).

## The scanners

All scripts are plain Node (≥ 18) ESM with zero dependencies. None of them execute any
package code — they only read `package.json` files (and cached tarball bytes).

They flag all three install-time hooks, plus the easy-to-miss **implicit install
script**: a package that ships `binding.gyp` without an `install` script still gets
`node-gyp rebuild` run by npm.

### Scan a node_modules tree

```bash
node scripts/scan-node-modules.mjs path/to/project --out scan.json
# or point it at a node_modules dir directly; nested node_modules and
# pnpm's .pnpm virtual store are followed
```

### Scan the npm cache

```bash
node scripts/scan-npm-cache.mjs            # uses `npm config get cache`
node scripts/scan-npm-cache.mjs ~/.npm     # or an explicit cache dir
```

Reads `package.json` straight out of every cached registry tarball in `_cacache`
(offline, nothing extracted to disk, nothing executed).

### Scan the yarn classic cache

```bash
node scripts/scan-yarn-cache.mjs           # uses `yarn cache dir`
```

Yarn classic (v1) keeps extracted packages in its cache, so this is a plain filesystem
scan. Yarn Berry's zipped cache is out of scope for now.

### Update the list in this repo

```bash
node scripts/update-report.mjs scan.json [more-scans.json ...]
```

Merges scan results into `data/packages.json` (create-or-update, keyed by
`name@version`) and regenerates `data/packages.md`.

### Analyze install scripts with Claude

```bash
node scripts/analyze-postinstall.mjs --node-modules path/to/node_modules
```

For every flagged package without an analysis, gathers the hook commands plus the actual
script sources they reference and asks a headless Claude agent (`claude -p`) what the
script does, what capabilities it uses (network, binaries, env vars), and how risky it
is. Reports land in `data/analysis/<package>.md`.

## Findings (initial dataset, 2026-07-17)

Scanning the full dependency trees of the two research corpora plus the npm cache they
populated — **1044 unique package versions (860 package names)** — found only **15
packages** that declare install-time lifecycle scripts. Every one was analyzed by a
Claude agent ([data/analysis/](data/analysis/)); none showed malicious behavior:

- **MEDIUM risk** (download and run binaries at install time): `@prisma/engines`,
  `better-sqlite3` (unverified prebuilt from GitHub Releases), `chromedriver`, `cypress`,
  `puppeteer`
- **LOW risk**: `@swc/core`, `bcrypt`, `core-js` (funding banner only), `cpu-features`,
  `esbuild`, `prisma`, `sharp`, `ssh2`, `unrs-resolver`, `yarn`

Notable observations:

- The raw top-100 by download count consists almost entirely of tiny transitive utility
  libraries — its whole 155-package tree contains a single install script (`esbuild`).
- Several high-profile packages have recently **dropped their install scripts entirely**:
  `electron@43` and `sharp@0.35` ship no lifecycle scripts anymore (binaries arrive via
  optionalDependencies or lazy first-run downloads), and `playwright` uses an explicit
  CLI step. Good for install-time safety — but invisible to install-script scanners, so
  "0 postinstall hooks" no longer means "0 code downloads."
- The ecosystem shift is real: **npm 12 (July 2026) now blocks install scripts by
  default**, joining pnpm ≥ 10, Bun, and Deno.

## The dataset: top-100 npm packages

As an initial corpus, [research/top-100/](research/top-100/) contains a project depending
on the 100 most-downloaded npm packages, installed with `--ignore-scripts` (this repo
never runs the code it audits). The full transitive tree was scanned to produce
[data/packages.md](data/packages.md).

Reproduce it:

```bash
cd research/top-100
npm install --ignore-scripts --no-audit --no-fund
cd ../..
node scripts/scan-node-modules.mjs research/top-100 --out /tmp/scan.json
node scripts/update-report.mjs /tmp/scan.json
node scripts/analyze-postinstall.mjs --node-modules research/top-100/node_modules
```
