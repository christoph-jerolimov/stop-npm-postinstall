// Shared helpers for the postinstall scanners. Plain Node (>=18), zero dependencies.
import fs from 'node:fs';
import path from 'node:path';

// Lifecycle hooks that run at install time. All three execute arbitrary code
// as the installing user, so all three are flagged.
export const INSTALL_HOOKS = ['preinstall', 'install', 'postinstall'];

/**
 * Read a package.json and build a package record.
 * Returns null if the file is unreadable or has no name/version.
 */
export function readPackageRecord(pkgDir) {
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
  } catch {
    return null;
  }
  if (!manifest.name || !manifest.version) return null;

  const hooks = {};
  for (const hook of INSTALL_HOOKS) {
    const cmd = manifest.scripts?.[hook];
    if (typeof cmd === 'string' && cmd.trim() !== '') hooks[hook] = cmd;
  }

  // A binding.gyp with no explicit install script means npm runs the implicit
  // default install script "node-gyp rebuild" — same risk, easy to miss.
  const implicitNodeGyp =
    !hooks.install &&
    !hooks.preinstall &&
    fs.existsSync(path.join(pkgDir, 'binding.gyp'));

  return {
    name: manifest.name,
    version: manifest.version,
    hasInstallScript: Object.keys(hooks).length > 0 || implicitNodeGyp,
    hooks,
    implicitNodeGyp,
    path: pkgDir,
  };
}

/**
 * Recursively scan a node_modules directory (including nested node_modules
 * and pnpm's .pnpm virtual store). Calls onRecord for every package found.
 */
export function scanNodeModulesDir(nmDir, onRecord, seen = new Set()) {
  let real;
  try {
    real = fs.realpathSync(nmDir);
  } catch {
    return;
  }
  if (seen.has(real)) return; // symlink loop guard
  seen.add(real);

  let entries;
  try {
    entries = fs.readdirSync(nmDir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    const full = path.join(nmDir, entry.name);

    if (entry.name.startsWith('.')) {
      // pnpm virtual store: node_modules/.pnpm/<pkg@ver>/node_modules/<name>
      if (entry.name === '.pnpm') {
        for (const sub of safeReaddir(full)) {
          scanNodeModulesDir(path.join(full, sub, 'node_modules'), onRecord, seen);
        }
      }
      continue;
    }

    if (entry.name.startsWith('@')) {
      for (const sub of safeReaddir(full)) {
        visitPackageDir(path.join(full, sub), onRecord, seen);
      }
    } else {
      visitPackageDir(full, onRecord, seen);
    }
  }
}

function visitPackageDir(pkgDir, onRecord, seen) {
  const record = readPackageRecord(pkgDir);
  if (record) onRecord(record);
  const nested = path.join(pkgDir, 'node_modules');
  if (fs.existsSync(nested)) scanNodeModulesDir(nested, onRecord, seen);
}

function safeReaddir(dir) {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

/** Deduplicate records by name@version, keeping the first occurrence. */
export function dedupe(records) {
  const map = new Map();
  for (const r of records) {
    const key = `${r.name}@${r.version}`;
    if (!map.has(key)) map.set(key, r);
  }
  return [...map.values()].sort((a, b) =>
    a.name === b.name
      ? a.version.localeCompare(b.version, undefined, { numeric: true })
      : a.name.localeCompare(b.name),
  );
}

/** Filesystem-safe filename for a package name (@scope/name -> scope__name). */
export function safeFileName(pkgName) {
  return pkgName.replace(/^@/, '').replace(/\//g, '__');
}

/** Minimal CLI arg parsing: returns { positional: [], flags: { name: value|true } }. */
export function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
        flags[arg.slice(2)] = argv[++i];
      } else {
        flags[arg.slice(2)] = true;
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

/** Write scan output as JSON to --out file or stdout. */
export function emit(result, flags) {
  const json = JSON.stringify(result, null, 2);
  if (flags.out) {
    fs.mkdirSync(path.dirname(path.resolve(flags.out)), { recursive: true });
    fs.writeFileSync(flags.out, json + '\n');
    console.error(`Wrote ${result.packages.length} package records to ${flags.out}`);
  } else {
    console.log(json);
  }
}
