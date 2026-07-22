#!/usr/bin/env node
// Scan the yarn classic (v1) cache for packages with install-time lifecycle scripts.
//
// Usage:
//   node scripts/scan-yarn-cache.mjs [cacheDir] [--out scan.json] [--flagged-only]
//
// Yarn classic keeps extracted packages at
//   <cacheDir>/npm-<name>-<version>-<hash>/node_modules/<name>/package.json
// so this is a plain filesystem scan (reusing the node_modules walker).
// The default cache location is taken from `yarn cache dir`.
//
// Note: yarn berry (v2+) stores zipped .yarn/cache archives instead and is not
// covered here; use `yarn info --json` or unzip the archives if you need that.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { scanNodeModulesDir, readPackageRecord, dedupe, parseArgs, emit } from './lib.mjs';

const { positional, flags } = parseArgs(process.argv.slice(2));

let cacheDir = positional[0];
if (!cacheDir) {
  cacheDir = execFileSync('yarn', ['cache', 'dir'], { encoding: 'utf8' }).trim();
}
if (!fs.existsSync(cacheDir)) {
  console.error(`error: yarn cache dir ${cacheDir} does not exist`);
  process.exit(1);
}

const records = [];
const onRecord = (r) => records.push({ ...r, path: path.relative(cacheDir, r.path) });

for (const entry of fs.readdirSync(cacheDir, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const full = path.join(cacheDir, entry.name);
  const nm = path.join(full, 'node_modules');
  if (fs.existsSync(nm)) {
    scanNodeModulesDir(nm, onRecord);
  } else {
    // older cache layouts place the package directly in the entry directory
    const record = readPackageRecord(full);
    if (record) onRecord(record);
  }
}

let packages = dedupe(records);
const total = packages.length;
const flagged = packages.filter((p) => p.hasInstallScript).length;
if (flags['flagged-only']) packages = packages.filter((p) => p.hasInstallScript);

console.error(
  `Scanned yarn cache ${cacheDir}: ${total} unique packages, ${flagged} with install scripts`,
);

emit({ source: 'yarn-cache', root: cacheDir, packages }, flags);
