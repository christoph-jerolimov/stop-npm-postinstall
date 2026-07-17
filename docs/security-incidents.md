# npm Install-Time Lifecycle Scripts as a Supply-Chain Attack Vector

npm packages can declare `preinstall`, `install`, and `postinstall` lifecycle scripts in
`package.json`. When you run `npm install`, these scripts execute **automatically**, with the
full privileges of the installing user — before you have run a single line of your own code.
This document catalogs the major real-world incidents in which install scripts (and closely
related mechanisms) were used to compromise developers and CI systems.

All links below were verified as resolving to relevant content on 2026-07-17. Note: this
document was compiled from a network environment with a restricted egress allowlist, so it
deliberately favors GitHub-hosted primary sources (GitHub Advisory Database, vendor security
advisories, and original incident issues/postmortems) plus Datadog Security Labs.

## Incident summary

| Year | Incident | Vector | Impact |
|------|----------|--------|--------|
| 2018 | eslint-scope 3.7.2 | Install-time code download from pastebin | npm publish tokens (`.npmrc`) stolen; npm revoked all pre-incident tokens |
| 2018 | event-stream / flatmap-stream | Malicious dependency; payload ran at require/build time (not an install script) | Bitcoin theft targeting Copay wallet users; millions of downloads |
| 2021 | ua-parser-js hijack | `preinstall` script | XMRig cryptominer + password-stealing trojan (Windows/Linux); millions of weekly downloads |
| 2021 | coa and rc hijacks | Install-time lifecycle scripts | DanaBot-family credential stealer; ~23M combined weekly downloads; broke CI worldwide |
| 2022 | colors.js / faker.js sabotage | Runtime infinite loop (maintainer sabotage, not an install script) | DoS for thousands of dependent apps |
| 2022 | node-ipc "protestware" (CVE-2022-23812) | Malicious code executed on install/require | File overwriting based on geolocation (Russia/Belarus IPs); CVSS 9.8 |
| 2025 (Aug) | Nx "s1ngularity" | `postinstall` script | Filesystem credential scan; secrets exfiltrated to attacker-named GitHub repos; shells sabotaged |
| 2025 (Sep 8) | chalk / debug compromise | Runtime browser payload (not an install script) | Crypto-clipper in packages with billions of combined weekly downloads |
| 2025 (Sep 15) | Shai-Hulud worm | `postinstall` script | First self-propagating npm worm; TruffleHog secret harvesting; ~500 packages |
| 2025 (Nov) | Shai-Hulud 2.0 "The Second Coming" | `preinstall` script | ~700–800 packages; tens of thousands of exfiltration repos on GitHub |
| 2025 (Dec, disclosed) | pnpm script-blocking bypass (CVE-2025-69264) | Git-dependency lifecycle scripts bypassing pnpm v10's default block | RCE despite "scripts disabled by default"; fixed in pnpm 10.26.0 |

## Why install scripts are dangerous

- **Arbitrary code execution at install time.** Any package anywhere in your dependency tree
  can run any command during `npm install` — no import, no invocation, no consent. `npm install`
  is effectively a remote-code-execution primitive.
- **Full user privileges.** The script runs as the installing user: it can read and write the
  filesystem, open network connections, read SSH keys, `.npmrc` tokens, cloud credentials, and
  every environment variable — which in CI typically means deploy keys and API secrets.
- **Historically the dominant npm malware vector.** Lifecycle-script abuse has been the
  mechanism behind most of the incidents below, and community security guides consistently list
  disabling lifecycle scripts as the single highest-value mitigation
  ([lirantal/npm-security-best-practices](https://github.com/lirantal/npm-security-best-practices),
  [bodadotsh/npm-security-best-practices](https://github.com/bodadotsh/npm-security-best-practices)).
- **Package managers have started to agree.** pnpm v10 (2025) disabled dependency lifecycle
  scripts by default, and npm v12 (2026) stopped auto-executing install scripts, replacing them
  with an explicit `allowScripts` allowlist (see the best-practices repos above for the
  migration details).

Note that install scripts are not the *only* danger: several incidents below (event-stream,
chalk/debug, colors.js) delivered their payload at require/runtime instead. Disabling install
scripts removes the largest and most automatic attack surface; it does not make malicious
packages safe.

## Major incidents

### Shai-Hulud worm — September 2025

On September 15, 2025, the popular `@ctrl/tinycolor` package (~2M weekly downloads) and dozens
of other packages were found to contain the first successful **self-propagating worm** in the
npm ecosystem, dubbed Shai-Hulud. A `postinstall` payload downloaded and ran the open-source
secret scanner TruffleHog to harvest credentials (npm tokens, GitHub tokens, AWS/GCP/Azure
keys) from the victim's machine and CI environment, exfiltrated them to attacker-created
public GitHub repositories named "Shai-Hulud", established persistence via GitHub Actions
workflows, and then used any discovered npm tokens to **republish trojanized versions of the
victim's own packages** — spreading autonomously to roughly 500 packages.

- [GitHub Advisory GHSA-qjqf-7j6f-82c4 — @ctrl/tinycolor malicious versions 4.1.1–4.1.2](https://github.com/advisories/GHSA-qjqf-7j6f-82c4)
- [Datadog Security Labs — The Shai-Hulud 2.0 npm worm (includes analysis of the September wave)](https://securitylabs.datadoghq.com/articles/shai-hulud-2.0-npm-worm/)

### Shai-Hulud 2.0 / "The Second Coming" — November 2025

Between November 21 and 24, 2025, a second, far more aggressive wave hit npm. Datadog Security
Labs counted **796 unique backdoored npm packages** (20M+ combined weekly downloads). This
iteration moved the payload to a **`preinstall`** script (files `setup_bun.js` /
`bun_environment.js`), so it executed even earlier — before installation completed, and even
if it failed. The malware enumerated environment variables, SSH keys, npm/GitHub tokens, and
AWS/Azure/GCP credentials, and exfiltrated them — without any C2 server — to public GitHub
repositories carrying the description "Sha1-Hulud: The Second Coming"; industry reports put
the number of exfiltration repos in the tens of thousands (roughly 25,000–27,000) across
hundreds of compromised accounts. More than 500 GitHub users across 150+ organizations had
credentials leaked before npm and GitHub intervened on November 24.

- [Datadog Security Labs — The Shai-Hulud 2.0 npm worm: analysis, and what you need to know](https://securitylabs.datadoghq.com/articles/shai-hulud-2.0-npm-worm/)

### chalk / debug compromise — September 8, 2025

The npm account of maintainer Josh Junon ("qix") was taken over via a phishing email from a
fake `npmjs.help` domain that captured his password and a live 2FA code. The attacker
published malicious versions of 18+ foundational packages — including `chalk` (5.6.1) and
`debug` — with a combined weekly download count reported around 2.6 billion. The payload was a
**crypto-clipper**: browser-side code that hooked network traffic and wallet APIs and swapped
cryptocurrency destination addresses in transactions. **Distinction:** this payload ran at
*runtime in the browser*, not in an install script — `--ignore-scripts` would not have blocked
it. It is included here as the era-defining account-takeover incident that, together with
Shai-Hulud one week later, pushed npm toward disabling install scripts by default.

- [GitHub Advisory GHSA-2v46-p5h4-248w — chalk 5.6.1 malware (wallet-address swapping)](https://github.com/advisories/GHSA-2v46-p5h4-248w)

### Nx "s1ngularity" — August 2025

On August 26–27, 2025, attackers exploited a GitHub Actions workflow injection in the Nx build
system's repository to steal an npm publishing token and shipped malicious versions of `nx`
and several `@nx/*` plugins. A **`postinstall` script** scanned the filesystem for credentials
and wallet files, exfiltrated the findings to attacker-controlled GitHub repositories named
"s1ngularity-repository", and appended shutdown commands to victims' `.zshrc`/`.bashrc`.
Notably, the Nx Console VS Code extension auto-installed the latest `nx` release, triggering
the postinstall payload on machines that never explicitly ran `npm install`.

- [Nx official security advisory GHSA-cxm3-wv7p-598c](https://github.com/nrwl/nx/security/advisories/GHSA-cxm3-wv7p-598c)

### event-stream / flatmap-stream — November 2018

A volunteer ("right9ctrl") social-engineered the burned-out maintainer of `event-stream`
(~2M weekly downloads) into handing over publish rights, then added a malicious dependency,
`flatmap-stream@0.1.1`. The payload was AES-encrypted using the *description of the target
package* as the key, so it only decrypted and executed inside builds of the **Copay bitcoin
wallet**, where it exfiltrated wallet private keys and balances above 100 BTC / 1000 BCH.
The payload ran at require/build time rather than via an install script, but the incident is
the canonical demonstration that any code path a dependency controls — install script or
module body — is an attack surface.

- [GitHub issue dominictarr/event-stream#116 — original discovery](https://github.com/dominictarr/event-stream/issues/116)
- [GitHub Advisory GHSA-9x64-5r7x-2q53 — malicious flatmap-stream 0.1.1](https://github.com/advisories/GHSA-9x64-5r7x-2q53)
- [GitHub Advisory GHSA-mh6f-8j2x-4483 — event-stream 3.3.6 / flatmap-stream](https://github.com/advisories/GHSA-mh6f-8j2x-4483)

### eslint-scope 3.7.2 — July 12, 2018

An attacker who had obtained an ESLint maintainer's reused password published
`eslint-scope@3.7.2` and `eslint-config-eslint@5.0.2`. **On installation**, the malicious
packages downloaded a script from pastebin.com and `eval()`'d it; the script exfiltrated the
victim's `.npmrc` — which typically holds npm publish tokens. Because `eslint-scope` is a
dependency of ESLint itself and of `babel-eslint`, exposure was massive. In response, npm
revoked *all* access tokens issued before the incident (2018-07-12 12:30 UTC). This attack
established the template later reused at scale: steal publish tokens at install time, then
pivot to publishing more malware.

- [ESLint postmortem (archived on GitHub)](https://github.com/eslint/archive-website/blob/master/_posts/2018-07-12-postmortem-for-malicious-package-publishes.md)
- [GitHub issue eslint/eslint-scope#39 — original report](https://github.com/eslint/eslint-scope/issues/39)

### ua-parser-js hijack — October 22, 2021

The npm account of the `ua-parser-js` maintainer was hijacked and malicious versions 0.7.29,
0.8.0, and 1.0.0 were published. A **`preinstall` script** (`preinstall.js`) detected the OS
and launched a platform-specific payload: on Windows and Linux it installed the XMRig Monero
cryptominer, and on Windows additionally a password-stealing trojan (widely reported as
DanaBot). The library was used by over a thousand projects, including major tech companies,
and the GitHub advisory's remediation guidance was blunt: any machine that installed the
malicious versions "should be considered fully compromised."

- [GitHub Advisory GHSA-pjwm-rvh2-c87w — Embedded malware in ua-parser-js (CVE-2021-4229)](https://github.com/advisories/GHSA-pjwm-rvh2-c87w)
- [GitHub issue faisalman/ua-parser-js#536 — original hijack report](https://github.com/faisalman/ua-parser-js/issues/536)

### coa and rc hijacks — November 4, 2021

Two weeks after ua-parser-js — and with the same malware family — the packages `coa` (~9M
weekly downloads) and `rc` (~14M weekly downloads) were hijacked via compromised maintainer
accounts. The attacker added install-time lifecycle scripts running obfuscated code that
downloaded a Windows batch / Linux shell stage delivering a DanaBot-family credential
stealer. The malicious releases (`coa` 2.0.3/2.0.4/2.1.1/2.1.3/3.0.1/3.1.3 and `rc`
1.2.9/1.3.9/2.3.9) broke React builds worldwide, which is how the compromise was noticed
within hours.

- [GitHub Advisory GHSA-73qr-pfmq-6rp8 — malicious coa versions](https://github.com/advisories/GHSA-73qr-pfmq-6rp8)
- [GitHub Advisory GHSA-g2q5-5433-rhrf — malicious rc versions](https://github.com/advisories/GHSA-g2q5-5433-rhrf)

### node-ipc "protestware" — March 2022 (CVE-2022-23812)

The maintainer of `node-ipc` intentionally shipped destructive code in versions 10.1.1 and
10.1.2 as a protest against the invasion of Ukraine: when executed on a machine whose IP
geolocated to Russia or Belarus, it **overwrote files on disk** (with heart emoji). Later
versions bundled a "peacenotwar" module that wrote protest text files to users' desktops.
Because `node-ipc` was a transitive dependency of major tooling (e.g. Vue CLI), the sabotage
propagated widely before npm removed the destructive versions. Tracked as CVE-2022-23812 with
a CVSS score of 9.8.

- [GitHub Advisory GHSA-97m3-w2cp-4xx6 — node-ipc malicious versions (CVE-2022-23812)](https://github.com/advisories/GHSA-97m3-w2cp-4xx6)

### colors.js / faker.js sabotage — January 2022

Marak Squires, maintainer of `colors` (~20M+ weekly downloads) and `faker`, intentionally
sabotaged his own packages in protest of unpaid open-source work. `colors@1.4.44-liberty-2`
(and follow-up releases) introduced an **infinite loop** printing "LIBERTY LIBERTY LIBERTY"
followed by garbage characters, hanging every application that used it; `faker@6.6.6` was
published effectively empty. No data was stolen — this was a denial-of-service through the
supply chain — but it broke thousands of projects and CI pipelines and demonstrated that a
single maintainer's publish access is a systemic risk even without an external attacker.

- [GitHub issue Marak/colors.js#285 — maintainer acknowledging the "zalgo bug" in v1.4.44-liberty-2](https://github.com/Marak/colors.js/issues/285)

## CVEs and advisories

| Identifier | Incident / package | Link |
|------------|--------------------|------|
| CVE-2022-23812 / GHSA-97m3-w2cp-4xx6 | node-ipc destructive protestware (10.1.1–10.1.2) | [advisory](https://github.com/advisories/GHSA-97m3-w2cp-4xx6) |
| CVE-2021-4229 / GHSA-pjwm-rvh2-c87w | ua-parser-js malicious versions (0.7.29, 0.8.0, 1.0.0) | [advisory](https://github.com/advisories/GHSA-pjwm-rvh2-c87w) |
| GHSA-73qr-pfmq-6rp8 | coa malicious versions (Nov 2021) | [advisory](https://github.com/advisories/GHSA-73qr-pfmq-6rp8) |
| GHSA-g2q5-5433-rhrf | rc malicious versions (Nov 2021) | [advisory](https://github.com/advisories/GHSA-g2q5-5433-rhrf) |
| GHSA-mh6f-8j2x-4483 | event-stream 3.3.6 pulling flatmap-stream | [advisory](https://github.com/advisories/GHSA-mh6f-8j2x-4483) |
| GHSA-9x64-5r7x-2q53 | flatmap-stream 0.1.1 (Copay payload) | [advisory](https://github.com/advisories/GHSA-9x64-5r7x-2q53) |
| GHSA-qjqf-7j6f-82c4 | @ctrl/tinycolor 4.1.1–4.1.2 (Shai-Hulud, Sep 2025) | [advisory](https://github.com/advisories/GHSA-qjqf-7j6f-82c4) |
| GHSA-2v46-p5h4-248w | chalk 5.6.1 crypto-clipper (Sep 8, 2025) | [advisory](https://github.com/advisories/GHSA-2v46-p5h4-248w) |
| GHSA-cxm3-wv7p-598c | Nx / @nx/* malicious postinstall ("s1ngularity", Aug 2025) | [advisory](https://github.com/nrwl/nx/security/advisories/GHSA-cxm3-wv7p-598c) |
| CVE-2025-69264 / GHSA-379q-355j-w6rj | pnpm v10.0.0–10.25.x: git-hosted dependencies could still execute `prepare`/`prepublish`/`prepack` lifecycle scripts during the fetch phase, bypassing pnpm's "lifecycle scripts disabled by default" protection (CVSS 8.8, fixed in 10.26.0) | [advisory](https://github.com/advisories/GHSA-379q-355j-w6rj) |

The pnpm bypass is worth special attention for this repo's purpose: it shows that "install
scripts are disabled" claims have edge cases — git dependencies, and in npm's case
`--ignore-scripts` not applying uniformly to every install source — so defenses should be
tested, not assumed.

## Background reading

- [npm docs — scripts (lifecycle scripts reference)](https://docs.npmjs.com/cli/v11/using-npm/scripts) —
  the official reference for `preinstall`/`install`/`postinstall`. Even npm's own best-practices
  note here says the only valid use of `install`/`preinstall` scripts is on-target compilation.
  (Canonical URL; source verified via the npm CLI repo:
  [npm/cli docs source](https://github.com/npm/cli/blob/latest/docs/lib/content/using-npm/scripts.md).)
- [lirantal/npm-security-best-practices](https://github.com/lirantal/npm-security-best-practices) —
  lists "disable lifecycle scripts" (`ignore-scripts=true` in `.npmrc`) as the number-one npm
  security control, citing Shai-Hulud and event-stream.
- [bodadotsh/npm-security-best-practices](https://github.com/bodadotsh/npm-security-best-practices) —
  continuously updated guide to npm supply-chain defense; covers `ignore-scripts`, npm v12's
  granular `allowScripts` allowlist, and post-compromise response.
- [Datadog Security Labs — Shai-Hulud 2.0 analysis](https://securitylabs.datadoghq.com/articles/shai-hulud-2.0-npm-worm/) —
  detailed teardown of how a modern preinstall-based worm harvests and exfiltrates secrets.

Widely cited further reading that could not be re-verified from this environment (host blocked
by egress policy, listed for completeness — verify before relying on them): Snyk's
"npm security: preventing supply chain attacks" (snyk.io), the ESLint postmortem's canonical
home at eslint.org, and Wiz / Unit 42 / Socket / Aikido write-ups of the 2025 incidents.

---

Last updated: 2026-07-17
