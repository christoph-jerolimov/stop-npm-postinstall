#!/usr/bin/env node
// Recursively scan a node_modules tree (or a project directory containing one)
// for packages with install-time lifecycle scripts (preinstall/install/postinstall).
//
// Usage:
//   node scripts/scan-node-modules.mjs <dir> [--out scan.json] [--flagged-only]
//
// <dir> may be a project root (node_modules is resolved inside it) or a
// node_modules directory itself. Nested node_modules and pnpm's .pnpm virtual
// store are followed; symlink cycles are handled.
import fs from 'node:fs';
import path from 'node:path';
import { scanNodeModulesDir, dedupe, parseArgs, emit } from './lib.mjs';

const { positional, flags } = parseArgs(process.argv.slice(2));
const target = positional[0];
if (!target) {
  console.error('Usage: scan-node-modules.mjs <dir> [--out file.json] [--flagged-only]');
  process.exit(1);
}

let root = path.resolve(target);
if (path.basename(root) !== 'node_modules') {
  const candidate = path.join(root, 'node_modules');
  if (fs.existsSync(candidate)) root = candidate;
}
if (!fs.existsSync(root)) {
  console.error(`error: ${root} does not exist`);
  process.exit(1);
}

const records = [];
scanNodeModulesDir(root, (r) => records.push({ ...r, path: path.relative(root, r.path) }));

let packages = dedupe(records);
const total = packages.length;
const flagged = packages.filter((p) => p.hasInstallScript).length;
if (flags['flagged-only']) packages = packages.filter((p) => p.hasInstallScript);

console.error(`Scanned ${root}: ${total} unique packages, ${flagged} with install scripts`);

emit({ source: 'node_modules', root, packages }, flags);
