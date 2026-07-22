# Do JavaScript package managers run install scripts?

npm lifecycle scripts (`preinstall`, `install`, `postinstall`) execute arbitrary shell
commands **as the installing user** the moment you run `npm install`. They can read your
environment variables (`AWS_*`, `NPM_TOKEN`, `GITHUB_TOKEN`, …), read any file your user
can read (`~/.ssh`, `~/.npmrc`, browser profiles), and talk to the network. See
[security-incidents.md](security-incidents.md) for real-world attacks that used exactly
this mechanism.

The ecosystem has been moving away from "run everything by default": **pnpm (since v10,
Jan 2025), Bun, Deno, and now npm itself (since v12, July 2026) block dependency install
scripts by default**, while **npm ≤ 11 and Yarn still run them** unless you opt out.

## Comparison table

| Package manager | Runs dependency install scripts by default? | Disable globally | Disable per project | Allowlist per package | Docs |
|---|---|---|---|---|---|
| **npm ≥ 12** (July 2026) | ❌ **no — blocked by default** (`allowScripts` defaults to off; git and remote-URL dependencies are also blocked by default via `--allow-git=none` / `--allow-remote=none`) | already the default | already the default | ✅ `allowScripts` allowlist in `package.json`, reviewed/approved via `npm approve-scripts` | [npm v12 migration discussion](https://github.com/orgs/community/discussions/198547), [announcement coverage](https://thehackernews.com/2026/07/npm-12-disables-install-scripts-by.html) |
| **npm ≤ 11** | ✅ yes | `npm config set ignore-scripts true` (user/global `.npmrc`) | `ignore-scripts=true` in project `.npmrc`, or `npm install --ignore-scripts` per run | ❌ not built in (all-or-nothing; see notes) | [config: ignore-scripts](https://docs.npmjs.com/cli/v11/using-npm/config#ignore-scripts), [scripts lifecycle](https://docs.npmjs.com/cli/v11/using-npm/scripts) |
| **Yarn classic (v1)** | ✅ yes | `yarn config set ignore-scripts true` | `ignore-scripts true` in `.yarnrc`, or `yarn install --ignore-scripts` | ❌ not built in | [yarn install](https://classic.yarnpkg.com/en/docs/cli/install) |
| **Yarn Berry (v2+)** | ✅ yes | `enableScripts: false` in `~/.yarnrc.yml` | `enableScripts: false` in project `.yarnrc.yml` | ✅ `dependenciesMeta.<pkg>.built` — deny-list by default, allow-list when `enableScripts: false` | [enableScripts](https://yarnpkg.com/configuration/yarnrc#enableScripts), [dependenciesMeta.built](https://yarnpkg.com/configuration/manifest#dependenciesMeta) |
| **pnpm ≥ 10** | ❌ **no — blocked by default** | already the default | already the default | ✅ `pnpm.onlyBuiltDependencies` in `package.json` / `pnpm-workspace.yaml`, interactive `pnpm approve-builds` | [onlyBuiltDependencies](https://pnpm.io/settings#onlybuiltdependencies), [approve-builds](https://pnpm.io/cli/approve-builds), [v10 release notes](https://github.com/pnpm/pnpm/releases/tag/v10.0.0) |
| **pnpm < 10** | ✅ yes | `pnpm config set ignore-scripts true` | `ignore-scripts=true` in `.npmrc` | ✅ `onlyBuiltDependencies` (opt-in) | [settings](https://pnpm.io/settings) |
| **Bun** | ❌ **no — blocked by default** (except a built-in list of popular packages, see `bun pm default-trusted`) | already the default | already the default | ✅ `trustedDependencies` in `package.json`, `bun pm trust <pkg>`, `bun add --trust` | [Lifecycle scripts](https://bun.com/docs/pm/cli/install#lifecycle-scripts), [trusted dependencies guide](https://bun.com/docs/guides/install/trusted) |
| **Deno (npm compat)** | ❌ **no — blocked by default** (scripts only ever run with a `node_modules` dir) | already the default | already the default | ✅ `deno install --allow-scripts=npm:pkg1,npm:pkg2`, persisted approvals via `deno approve-scripts` (Deno ≥ 2.6) | [deno install](https://docs.deno.com/runtime/reference/cli/install/), [approve-scripts](https://docs.deno.com/runtime/reference/cli/approve_scripts/), [lifecycle scripts tutorial](https://docs.deno.com/examples/npm_lifecycle_scripts_tutorial/) |

## Recommended configurations

### npm ≥ 12 — the default is already safe

```bash
npm approve-scripts        # review pending scripts, build the allowlist
```

Approved packages land in an `allowScripts` allowlist committed in `package.json`.
Git-hosted and remote-URL dependencies additionally need explicit `--allow-git` /
`--allow-remote` opt-ins.

### npm ≤ 11 — disable install scripts for every project (recommended)

```bash
# user-wide (~/.npmrc)
npm config set ignore-scripts true

# or per project: add to <project>/.npmrc
ignore-scripts=true

# or per invocation
npm install --ignore-scripts
```

Caveats:

- `ignore-scripts=true` also disables **your own** package's scripts (`prepare`,
  `postinstall`, and even `npm run`-invoked lifecycle hooks like `pretest`) — run needed
  build steps explicitly, e.g. `npm rebuild <pkg>` or `npm run build`.
- Native addons (e.g. packages shipping `binding.gyp`) won't compile until you run
  `npm rebuild <pkg>` for the specific packages you trust.
- There is no per-package allowlist in npm itself; `npm rebuild <pkg>` after an
  `--ignore-scripts` install is the practical equivalent.

### Yarn Berry — allowlist mode

```yaml
# .yarnrc.yml
enableScripts: false
```

```jsonc
// package.json — re-enable builds only for packages you trust
{
  "dependenciesMeta": {
    "esbuild": { "built": true }
  }
}
```

### pnpm ≥ 10 — the default is already safe

```jsonc
// package.json — approve only what actually needs to build
{
  "pnpm": {
    "onlyBuiltDependencies": ["esbuild", "sharp"]
  }
}
```

or interactively: `pnpm approve-builds`. Note: keep pnpm current — CVE-2025-69264
([GHSA-379q-355j-w6rj](https://github.com/pnpm/pnpm/security/advisories/GHSA-379q-355j-w6rj))
was a bypass of this very protection, fixed in pnpm 10.28.2.

### Bun — trust selectively

```bash
bun pm default-trusted   # see the built-in allowlist
bun pm trust esbuild     # add a package to trustedDependencies
bun add --trust sharp    # add + trust in one step
```

### Deno — approve selectively

```bash
deno install --allow-scripts=npm:esbuild,npm:sharp
deno approve-scripts     # interactive, persisted to deno.json (Deno >= 2.6)
```

## Things to know regardless of package manager

- **`--ignore-scripts` does not make untrusted code safe** — the package's runtime code
  still executes when you `require()`/`import` it (the September 2025 chalk/debug
  compromise used runtime code, not postinstall). Blocking install scripts removes the
  *install-time* attack surface only.
- **Implicit install scripts:** a package that ships a `binding.gyp` but no `install`
  script still gets an implicit `node-gyp rebuild` install script from npm
  ([docs](https://docs.npmjs.com/cli/v11/using-npm/scripts#npm-install)). The scanners in
  this repo flag that case too.
- **Runtime downloaders evade install-script scanning:** some packages have reacted to
  blocked install scripts by moving binary downloads to first use — e.g. `electron@43`
  publishes **no** lifecycle scripts at all anymore (it still ships `install.js`, invoked
  lazily at runtime), and `playwright` downloads browsers via an explicit
  `npx playwright install` step. Such packages look "clean" to any package.json-based
  scanner, including this repo's.
- **CI is a prime target**: install scripts in CI can read repository secrets and npm
  publish tokens — this is exactly how the Shai-Hulud worm propagated. Use
  `--ignore-scripts` in CI wherever possible.

Last updated: 2026-07-17
