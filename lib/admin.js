const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const config = require('./config');
const deps = require('./deps');
const { spawn } = require('child_process');

const NAME_RE = /^[A-Za-z0-9_-]{1,40}$/;
const RESERVED = ['docs', 'health', '_meta', 'admin', 'assets'];
const SESSION_MS = 12 * 60 * 60 * 1000;
const MAX_FILE = 1024 * 1024;
const EXEC_TIMEOUT = 120 * 1000;
const MAX_OUT = 2 * 1024 * 1024;

const fail = (status, message) => Object.assign(new Error(message), { status });
const sha = s => crypto.createHash('sha256').update(String(s)).digest();
const same = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));

module.exports = function createAdmin({ root, modulesDir, registry }) {
    const password = config.ADMIN_PASSWORD;
    const key = sha('api-vps-session:' + password);
    const pages = path.join(root, 'public');

    // ---------- sessions ----------
    const sign = exp => exp + '.' + crypto.createHmac('sha256', key).update(String(exp)).digest('base64url');
    const isValid = tok => {
        try {
            if (!(Number(String(tok).split('.')[0]) > Date.now())) return false;
            const good = sign(String(tok).split('.')[0]);
            return good.length === tok.length && crypto.timingSafeEqual(Buffer.from(good), Buffer.from(tok));
        } catch { return false; }
    };
    const getCookie = (req, name) => {
        for (const part of (req.headers.cookie || '').split(';')) {
            const i = part.indexOf('=');
            if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
        }
        return '';
    };
    const authed = req => isValid(getCookie(req, 'sid'));
    const pageAuth = (req, res, next) => authed(req) ? next() : res.redirect('/admin/login');
    const apiAuth = (req, res, next) => authed(req) ? next() : res.status(401).json({ success: false, error: 'UNAUTHORIZED', message: 'Sign in required.' });
    const needHeader = (req, res, next) => req.get('X-Admin') === '1' ? next()
        : res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'Missing X-Admin header.' });
    const page = (res, file) => { res.set('Cache-Control', 'no-store'); res.sendFile(path.join(pages, file)); };

    // ---------- login (5 wrong passwords -> 5 minute lock per IP) ----------
    const fails = new Map();
    const router = express.Router();

    router.get('/', (_req, res) => res.redirect('/admin/modules'));
    router.get('/login', (req, res) => authed(req) ? res.redirect('/admin/modules') : page(res, 'login.html'));
    router.post('/login', needHeader, (req, res) => {
        const rec = fails.get(req.ip) || { n: 0, until: 0 };
        if (rec.until > Date.now()) {
            const mins = Math.ceil((rec.until - Date.now()) / 60000);
            return res.status(429).json({ success: false, error: 'LOCKED', message: `Too many attempts. Try again in ${mins} min.` });
        }
        if (!same((req.body || {}).password || '', password)) {
            rec.n++;
            if (rec.n >= 5) { rec.n = 0; rec.until = Date.now() + 5 * 60000; }
            fails.set(req.ip, rec);
            return res.status(401).json({ success: false, error: 'BAD_PASSWORD', message: 'Wrong password.' });
        }
        fails.delete(req.ip);
        res.cookie('sid', sign(Date.now() + SESSION_MS), { httpOnly: true, sameSite: 'strict', secure: req.secure, maxAge: SESSION_MS, path: '/admin' });
        res.json({ success: true });
    });
    router.post('/logout', needHeader, (_req, res) => { res.clearCookie('sid', { path: '/admin' }); res.json({ success: true }); });
    router.get(['/modules', '/packages', '/shell'], pageAuth, (_req, res) => page(res, 'admin.html'));

    // ---------- API ----------
    const api = express.Router();
    api.use(apiAuth);
    api.use((req, res, next) => req.method === 'GET' ? next() : needHeader(req, res, next));
    router.use('/api', api);

    const supervised = () => process.env.pm_id !== undefined || !!process.env.INVOCATION_ID;

    api.get('/info', (_req, res) => res.json({ root, app: config.NAME, supervised: supervised(), node: process.version }));

    api.post('/restart', (_req, res) => {
        if (!supervised()) throw fail(409, 'Not running under pm2 or systemd, so a restart would just stop the server. Start it with: pm2 start ecosystem.config.js');
        res.json({ success: true });
        setTimeout(() => process.exit(0), 300);
    });

    // ----- modules -----
    const safe = n => { if (!NAME_RE.test(n || '')) throw fail(400, 'Use letters, numbers, - or _ (max 40 characters).'); return n; };
    const existing = () => fs.readdirSync(modulesDir, { withFileTypes: true }).filter(e => e.isDirectory() && !e.name.startsWith('.')).map(e => e.name);
    const dirOf = n => { safe(n); const d = path.join(modulesDir, n); if (!fs.existsSync(d)) throw fail(404, 'Module not found.'); return d; };
    const checkNew = (n, ignore) => {
        safe(n);
        const bare = n.replace(/^_+/, '').toLowerCase();
        if (RESERVED.includes(n.toLowerCase()) || RESERVED.includes(bare)) throw fail(400, `"${n}" is a reserved name.`);
        if (existing().some(x => x !== ignore && x.toLowerCase() === n.toLowerCase())) throw fail(409, 'A module with that name already exists.');
    };
    const renameModule = (from, to) => { dirOf(from); checkNew(to, from); fs.renameSync(path.join(modulesDir, from), path.join(modulesDir, to)); };
    const ah = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
    const reloadOnly = () => { registry.reload(); return { modules: registry.state.modules.length, failed: registry.state.failed }; };
    // Installs any missing npm packages the modules need, then reloads them.
    const reloaded = async () => {
        let installed = [], installFailed = [], installLog = '';
        const missing = deps.scanAll(root, modulesDir).missing;
        if (missing.length) {
            const r = await deps.install(root, modulesDir, missing);
            installed = r.installed || []; installFailed = r.failed || []; installLog = r.log || '';
        }
        return { ...reloadOnly(), installed, installFailed, installLog };
    };

    api.get('/modules', (_req, res) => {
        const modules = existing().map(name => {
            const live = registry.state.modules.find(m => m.dir === name);
            const bad = registry.state.failed.find(f => f.name === name);
            const need = name === '_template' ? {} : deps.scanModule(path.join(modulesDir, name));
            const missing = Object.keys(need).filter(n => !deps.scanAll.isInstalled(root, n));
            return { name, template: name === '_template', disabled: name.startsWith('_'), loaded: !!live, route: live ? live.route : null, endpoints: live ? live.endpoints.length : 0, description: live ? live.description : '', error: bad ? bad.error : null, packages: Object.keys(need), missing };
        }).sort((a, b) => (a.disabled - b.disabled) || a.name.localeCompare(b.name));
        res.json({ modules });
    });

    api.post('/modules', ah(async (req, res) => {
        const name = (req.body || {}).name;
        checkNew(name);
        const dest = path.join(modulesDir, name), tpl = path.join(modulesDir, '_template');
        if (fs.existsSync(tpl)) fs.cpSync(tpl, dest, { recursive: true });
        else { fs.mkdirSync(dest); fs.writeFileSync(path.join(dest, 'index.js'), "module.exports = {\n    description: '',\n    endpoints: [\n        { method: 'GET', path: '/', description: 'Hello', params: [], handler: (req, res) => res.json({ ok: true }) }\n    ]\n};\n"); }
        res.json({ success: true, name, ...(await reloaded()) });
    }));

    api.post('/modules/:name/rename', ah(async (req, res) => {
        renameModule(req.params.name, (req.body || {}).to);
        res.json({ success: true, ...(await reloaded()) });
    }));

    api.post('/modules/:name/toggle', ah(async (req, res) => {
        const n = req.params.name;
        if (n === '_template') throw fail(400, 'The template cannot be enabled.');
        renameModule(n, n.startsWith('_') ? n.replace(/^_+/, '') : '_' + n);
        res.json({ success: true, ...(await reloaded()) });
    }));

    // Deleting moves the folder to .trash so it can be restored from the shell.
    api.delete('/modules/:name', ah(async (req, res) => {
        const d = dirOf(req.params.name);
        const trash = path.join(root, '.trash');
        fs.mkdirSync(trash, { recursive: true });
        fs.renameSync(d, path.join(trash, `${req.params.name}-${Date.now()}`));
        res.json({ success: true, ...reloadOnly() });
    }));

    api.post('/reload', ah(async (_req, res) => res.json({ success: true, ...(await reloaded()) })));

    // ----- files -----
    const walk = (base, rel = '', out = [], depth = 0) => {
        if (depth > 6 || out.length > 500) return out;
        for (const e of fs.readdirSync(path.join(base, rel), { withFileTypes: true })) {
            if (e.name === 'node_modules' || e.name.startsWith('.git')) continue;
            const r = rel ? rel + '/' + e.name : e.name;
            if (e.isDirectory()) { out.push({ path: r, dir: true }); walk(base, r, out, depth + 1); }
            else if (e.isFile()) out.push({ path: r, size: fs.statSync(path.join(base, r)).size });
        }
        return out;
    };

    const fileIn = (name, rel) => {
        const base = dirOf(name);
        if (typeof rel !== 'string' || !rel || rel.includes('\0')) throw fail(400, 'Bad file path.');
        const full = path.resolve(base, rel);
        if (!full.startsWith(base + path.sep)) throw fail(400, 'Path is outside the module.');
        let p = full;
        while (!fs.existsSync(p)) p = path.dirname(p);
        const rb = fs.realpathSync(base), rp = fs.realpathSync(p);
        if (rp !== rb && !rp.startsWith(rb + path.sep)) throw fail(400, 'Path is outside the module.');
        return full;
    };

    api.get('/modules/:name/files', (req, res) => {
        res.json({ files: walk(dirOf(req.params.name)).sort((a, b) => a.path.localeCompare(b.path)) });
    });

    api.get('/file', (req, res) => {
        const f = fileIn(req.query.module, req.query.path);
        if (!fs.existsSync(f) || !fs.statSync(f).isFile()) throw fail(404, 'File not found.');
        if (fs.statSync(f).size > MAX_FILE) throw fail(413, 'File is larger than 1 MB.');
        const buf = fs.readFileSync(f);
        if (buf.includes(0)) throw fail(415, 'Binary files cannot be edited here.');
        res.json({ content: buf.toString('utf8') });
    });

    api.put('/file', (req, res) => {
        const { module: m, path: p, content } = req.body || {};
        const f = fileIn(m, p);
        if (typeof content !== 'string' || content.length > MAX_FILE) throw fail(400, 'Content must be text under 1 MB.');
        if (fs.existsSync(f) && !fs.statSync(f).isFile()) throw fail(400, 'That path is a folder.');
        fs.mkdirSync(path.dirname(f), { recursive: true });
        fs.writeFileSync(f, content);
        res.json({ success: true });
    });

    api.delete('/file', (req, res) => {
        const f = fileIn(req.query.module, req.query.path);
        if (!fs.existsSync(f)) throw fail(404, 'Not found.');
        if (fs.statSync(f).isDirectory()) fs.rmSync(f, { recursive: true });
        else fs.unlinkSync(f);
        res.json({ success: true });
    });

    api.post('/folder', (req, res) => {
        const { module: m, path: p } = req.body || {};
        const f = fileIn(m, p);
        if (fs.existsSync(f)) throw fail(409, 'That name already exists.');
        fs.mkdirSync(f, { recursive: true });
        res.json({ success: true });
    });

    api.post('/file/rename', (req, res) => {
        const { module: m, from, to } = req.body || {};
        const a = fileIn(m, from), b = fileIn(m, to);
        if (!fs.existsSync(a)) throw fail(404, 'Not found.');
        if (fs.existsSync(b)) throw fail(409, 'That name already exists.');
        fs.mkdirSync(path.dirname(b), { recursive: true });
        fs.renameSync(a, b);
        res.json({ success: true });
    });

    // ----- npm packages -----
    api.get('/packages', (_req, res) => {
        const scan = deps.scanAll(root, modulesDir);
        res.json({ installed: deps.rootPackages(root), used: scan.all, missing: scan.missing });
    });

    api.post('/packages/install', ah(async (req, res) => {
        const names = [].concat((req.body || {}).names || []).map(n => String(n).trim()).filter(Boolean);
        if (names.some(n => !deps.NAME_RE.test(n))) throw fail(400, 'Invalid package name.');
        const r = await deps.install(root, modulesDir, names);
        reloadOnly();
        res.json({ success: r.ok, installed: r.installed, failed: r.failed, log: r.log });
    }));

    api.post('/packages/remove', ah(async (req, res) => {
        const name = String((req.body || {}).name || '').trim();
        const r = await deps.uninstall(root, name);
        res.json({ success: r.ok, log: r.log });
    }));

    // ----- shell: streams newline-delimited JSON {t:'out'|'cwd'|'exit'} -----
    api.post('/exec', (req, res) => {
        const { cmd, cwd } = req.body || {};
        if (typeof cmd !== 'string' || !cmd.trim() || cmd.length > 10000) throw fail(400, 'Empty or too long command.');
        let dir = root;
        try { if (typeof cwd === 'string' && fs.statSync(cwd).isDirectory()) dir = cwd; } catch {}

        res.set({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
        res.flushHeaders();
        const send = o => { if (!res.writableEnded) res.write(JSON.stringify(o) + '\n'); };

        // fd 3 reports the final working directory so "cd" persists between commands
        const child = spawn('bash', ['-c', 'cd "$1" 2>/dev/null || cd /; eval "$2"; ec=$?; pwd >&3; exit $ec', '_', dir, cmd], {
            stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
            detached: true,
            env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', PAGER: 'cat', TERM: 'dumb', NO_COLOR: '1' }
        });

        let bytes = 0, newCwd = '', done = false;
        const kill = () => {
            try { process.kill(-child.pid, 'SIGTERM'); } catch {}
            setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} }, 2000).unref();
        };
        const onData = chunk => {
            bytes += chunk.length;
            if (bytes > MAX_OUT) { send({ t: 'out', d: '\n[output limit reached, stopped]\n' }); kill(); return; }
            send({ t: 'out', d: chunk });
        };
        child.stdout.setEncoding('utf8').on('data', onData);
        child.stderr.setEncoding('utf8').on('data', onData);
        child.stdio[3].setEncoding('utf8').on('data', d => { newCwd += d; });

        const timer = setTimeout(() => { send({ t: 'out', d: `\n[timed out after ${EXEC_TIMEOUT / 1000}s]\n` }); kill(); }, EXEC_TIMEOUT);
        res.on('close', () => { if (!done) kill(); });
        child.on('error', err => { send({ t: 'out', d: `Could not start shell: ${err.message}\n` }); });
        child.on('close', (code, signal) => {
            done = true;
            clearTimeout(timer);
            if (newCwd.trim()) send({ t: 'cwd', d: newCwd.trim() });
            send({ t: 'exit', code: code === null ? 1 : code, signal });
            res.end();
        });
    });

    return router;
};
