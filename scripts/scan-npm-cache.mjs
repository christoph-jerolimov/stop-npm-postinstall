#!/usr/bin/env node
// Scan the npm cache (_cacache) for packages with install-time lifecycle scripts.
//
// Usage:
//   node scripts/scan-npm-cache.mjs [cacheDir] [--out scan.json] [--flagged-only]
//
// How it works: npm caches every downloaded registry tarball in
// <cache>/_cacache/content-v2, addressed by the integrity hash recorded in
// <cache>/_cacache/index-v5. This script walks the index, finds all cached
// *.tgz registry responses, and reads package.json straight out of each
// gzipped tarball (plus a check for binding.gyp, which triggers npm's
// implicit "node-gyp rebuild" install script). No network, nothing executed.
//
// The default cache location is taken from `npm config get cache`.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { INSTALL_HOOKS, dedupe, parseArgs, emit } from './lib.mjs';

const { positional, flags } = parseArgs(process.argv.slice(2));

let cacheDir = positional[0];
if (!cacheDir) {
  cacheDir = execFileSync('npm', ['config', 'get', 'cache'], { encoding: 'utf8' }).trim();
}
const cacache = path.basename(cacheDir) === '_cacache' ? cacheDir : path.join(cacheDir, '_cacache');
const indexDir = path.join(cacache, 'index-v5');
if (!fs.existsSync(indexDir)) {
  console.error(`error: no cacache index at ${indexDir}`);
  process.exit(1);
}

// --- collect the newest index entry per cache key ---------------------------
const entries = new Map(); // key -> entry (later lines supersede earlier ones)
for (const file of walk(indexDir)) {
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const tab = line.indexOf('\t');
    if (tab === -1) continue;
    let entry;
    try {
      entry = JSON.parse(line.slice(tab + 1));
    } catch {
      continue;
    }
    if (!entry?.key) continue;
    const prev = entries.get(entry.key);
    if (!prev || (entry.time ?? 0) >= (prev.time ?? 0)) entries.set(entry.key, entry);
  }
}

// --- read package.json out of every cached registry tarball -----------------
const records = [];
let tarballs = 0;
let unreadable = 0;
for (const entry of entries.values()) {
  if (!/^make-fetch-happen:request-cache:.*\.tgz$/.test(entry.key)) continue;
  if (!entry.integrity) continue; // deleted/invalidated entry
  tarballs++;
  const contentPath = contentPathFor(cacache, entry.integrity);
  let tarBuf;
  try {
    tarBuf = zlib.gunzipSync(fs.readFileSync(contentPath));
  } catch {
    unreadable++;
    continue;
  }
  const record = recordFromTarball(tarBuf);
  if (record) records.push(record);
  else unreadable++;
}

let packages = dedupe(records);
const total = packages.length;
const flagged = packages.filter((p) => p.hasInstallScript).length;
if (flags['flagged-only']) packages = packages.filter((p) => p.hasInstallScript);

console.error(
  `Scanned npm cache ${cacache}: ${tarballs} cached tarballs, ` +
    `${total} unique packages, ${flagged} with install scripts` +
    (unreadable ? `, ${unreadable} unreadable` : ''),
);

emit({ source: 'npm-cache', root: cacache, packages }, flags);

// ---------------------------------------------------------------------------
function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(full);
    else yield full;
  }
}

function contentPathFor(cacacheDir, integrity) {
  // integrity may list several algorithms; use the first entry ("algo-base64")
  const [algo, ...rest] = integrity.split(/\s+/)[0].split('-');
  const hex = Buffer.from(rest.join('-'), 'base64').toString('hex');
  return path.join(cacacheDir, 'content-v2', algo, hex.slice(0, 2), hex.slice(2, 4), hex.slice(4));
}

// Minimal tar reader: 512-byte headers, name at 0..100 (+ optional ustar
// prefix at 345..500), octal size at 124..136. Enough to find package.json.
function recordFromTarball(buf) {
  let manifest = null;
  let hasBindingGyp = false;
  let offset = 0;
  while (offset + 512 <= buf.length) {
    const header = buf.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break; // end-of-archive
    let name = cstr(header, 0, 100);
    const prefix = cstr(header, 345, 155);
    if (prefix) name = `${prefix}/${name}`;
    const size = parseInt(cstr(header, 124, 12), 8) || 0;
    const type = header[156];
    // npm tarballs have a single root dir (usually "package/")
    if ((type === 0 || type === 48) && /^[^/]+\/package\.json$/.test(name)) {
      try {
        manifest = JSON.parse(buf.subarray(offset + 512, offset + 512 + size).toString('utf8'));
      } catch {
        /* keep scanning */
      }
    }
    if (/^[^/]+\/binding\.gyp$/.test(name)) hasBindingGyp = true;
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  if (!manifest?.name || !manifest?.version) return null;

  const hooks = {};
  for (const hook of INSTALL_HOOKS) {
    const cmd = manifest.scripts?.[hook];
    if (typeof cmd === 'string' && cmd.trim() !== '') hooks[hook] = cmd;
  }
  const implicitNodeGyp = !hooks.install && !hooks.preinstall && hasBindingGyp;
  return {
    name: manifest.name,
    version: manifest.version,
    hasInstallScript: Object.keys(hooks).length > 0 || implicitNodeGyp,
    hooks,
    implicitNodeGyp,
    path: null,
  };
}

function cstr(buf, start, len) {
  const slice = buf.subarray(start, start + len);
  const nul = slice.indexOf(0);
  return slice.subarray(0, nul === -1 ? len : nul).toString('utf8').trim();
}
