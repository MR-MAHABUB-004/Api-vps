const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { builtinModules } = require('module');

// Finds every package a module needs (require('x') / import ... from 'x')
// and installs the ones that are missing, so new modules just work.

const BUILTIN = new Set(builtinModules.map(m => m.replace(/^node:/, '').split('/')[0]));
const NAME_RE = /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*(@[A-Za-z0-9._~^<>=|*-]+)?$/;
const FILE_RE = /\.(c|m)?js$/;
const REQ_RE = /\brequire\(\s*['"]([^'"\n]+)['"]\s*\)|\bfrom\s+['"]([^'"\n]+)['"]|\bimport\(\s*['"]([^'"\n]+)['"]\s*\)/g;
const INSTALL_TIMEOUT = 3 * 60 * 1000;

// "lodash/fp" -> "lodash", "@scope/pkg/sub" -> "@scope/pkg"
function pkgName(spec) {
    if (!spec || spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('node:')) return null;
    const parts = spec.split('/');
    const name = spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
    if (!name || BUILTIN.has(name) || !NAME_RE.test(name)) return null;
    return name;
}

function listJs(dir, out = [], depth = 0) {
    if (depth > 6 || out.length > 400) return out;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
    for (const e of entries) {
        if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) listJs(full, out, depth + 1);
        else if (e.isFile() && FILE_RE.test(e.name)) out.push(full);
    }
    return out;
}

// Packages one module folder needs: { name -> [files that use it] } plus its own package.json deps.
function scanModule(modDir) {
    const found = {};
    for (const file of listJs(modDir)) {
        let src = '';
        try { src = fs.readFileSync(file, 'utf8'); } catch { continue; }
        if (src.length > 2 * 1024 * 1024) continue;
        src = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
        for (const m of src.matchAll(REQ_RE)) {
            const name = pkgName(m[1] || m[2] || m[3]);
            if (name) (found[name] = found[name] || new Set()).add(path.relative(modDir, file));
        }
    }
    try {
        const pj = JSON.parse(fs.readFileSync(path.join(modDir, 'package.json'), 'utf8'));
        for (const n of Object.keys(pj.dependencies || {})) if (pkgName(n)) (found[n] = found[n] || new Set()).add('package.json');
    } catch {}
    return Object.fromEntries(Object.entries(found).map(([k, v]) => [k, [...v]]));
}

const isInstalled = (root, name) => fs.existsSync(path.join(root, 'node_modules', ...name.split('/'), 'package.json'));

// Scans every module folder (disabled ones too) and says which packages are missing.
function scanAll(root, modulesDir) {
    const need = {};
    let dirs = [];
    try { dirs = fs.readdirSync(modulesDir, { withFileTypes: true }).filter(e => e.isDirectory() && !e.name.startsWith('.')); } catch {}
    for (const d of dirs) {
        if (d.name === '_template') continue;
        const deps = scanModule(path.join(modulesDir, d.name));
        for (const [name, files] of Object.entries(deps)) {
            const rec = need[name] = need[name] || { name, modules: [], files: [] };
            if (!rec.modules.includes(d.name)) rec.modules.push(d.name);
            files.forEach(f => rec.files.push(d.name + '/' + f));
        }
    }
    const list = Object.values(need).map(r => ({ ...r, installed: isInstalled(root, r.name) }));
    return { all: list, missing: list.filter(r => !r.installed).map(r => r.name) };
}

function runNpm(root, args, onOut) {
    return new Promise(resolve => {
        const child = spawn('npm', args, { cwd: root, env: { ...process.env, NO_COLOR: '1', npm_config_fund: 'false', npm_config_audit: 'false' }, detached: true });
        let log = '';
        const add = c => { c = String(c); log += c; if (onOut) onOut(c); if (log.length > 200000) log = log.slice(-100000); };
        const kill = () => { try { process.kill(-child.pid, 'SIGTERM'); } catch {} };
        const timer = setTimeout(() => { add('\n[npm timed out]\n'); kill(); }, INSTALL_TIMEOUT);
        child.stdout.on('data', add);
        child.stderr.on('data', add);
        child.on('error', err => { clearTimeout(timer); resolve({ ok: false, log: log + `Could not run npm: ${err.message}\n` }); });
        child.on('close', code => { clearTimeout(timer); resolve({ ok: code === 0, log }); });
    });
}

let busy = Promise.resolve();   // installs run one at a time

// Installs the given package names (or everything that is missing when none are given).
function install(root, modulesDir, names) {
    const job = busy.then(async () => {
        let list = names && names.length ? names : scanAll(root, modulesDir).missing;
        list = [...new Set(list.map(String))].filter(n => NAME_RE.test(n));
        if (!list.length) return { ok: true, installed: [], log: '' };
        const res = await runNpm(root, ['install', '--no-audit', '--no-fund', '--save', '--', ...list]);
        const bare = n => n.replace(/(?!^)@.*$/, '');
        const installed = list.filter(n => isInstalled(root, bare(n)));
        return { ok: res.ok, installed, failed: list.filter(n => !installed.includes(n)), log: res.log };
    });
    busy = job.catch(() => {});
    return job;
}

function uninstall(root, name) {
    if (!NAME_RE.test(name)) return Promise.resolve({ ok: false, log: 'Bad package name.\n' });
    const job = busy.then(() => runNpm(root, ['uninstall', '--no-audit', '--no-fund', '--', name.replace(/(?!^)@.*$/, '')]));
    busy = job.catch(() => {});
    return job;
}

function rootPackages(root) {
    try {
        const pj = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
        return Object.entries(pj.dependencies || {}).map(([name, version]) => ({ name, version, installed: isInstalled(root, name) }));
    } catch { return []; }
}

scanAll.isInstalled = isInstalled;
module.exports = { scanModule, scanAll, install, uninstall, rootPackages, NAME_RE };
