const path = require('path');
const express = require('express');
const { cors } = require('./lib/util');
const { createRegistry } = require('./lib/loader');
const createAdmin = require('./lib/admin');

const PORT = Number(process.env.PORT) || 7390;
const HOST = process.env.HOST || '0.0.0.0';

const app = express();
app.disable('x-powered-by');
// Only enable behind nginx/Cloudflare, otherwise clients could fake their IP.
app.set('trust proxy', process.env.TRUST_PROXY ? 1 : false);
app.use(cors);
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));

const registry = createRegistry(path.join(__dirname, 'modules'));

if (process.env.ADMIN_DISABLED !== '1') {
    app.use('/admin', createAdmin({ root: __dirname, modulesDir: path.join(__dirname, 'modules'), registry }));
}
app.use('/assets', express.static(path.join(__dirname, 'public', 'assets')));

app.get('/health', (_req, res) =>
    res.json({ status: 'ok', uptime: Math.round(process.uptime()), modules: registry.state.modules.map(m => m.route) }));

app.get('/_meta', (_req, res) => res.json({ modules: registry.state.modules.map(({ dir, ...m }) => m) }));

const dashboard = path.join(__dirname, 'public', 'index.html');
app.get(['/', '/docs'], (_req, res) => res.sendFile(dashboard));

// Modules are mounted here so they can be reloaded without a restart.
app.use(registry.router);

app.use((req, res) => res.status(404).json({
    success: false,
    error: 'NOT_FOUND',
    message: `No route for ${req.method} ${req.path}. Open / to see the available APIs.`
}));

app.use((err, _req, res, _next) => {
    if (res.headersSent) return;
    if (!err.status) console.error(err);
    res.status(err.status || 500).json({ success: false, error: err.status ? 'ERROR' : 'EXCEPTION', message: err.message });
});

app.listen(PORT, HOST, () => {
    console.log(`API running on http://${HOST}:${PORT}`);
    registry.state.modules.forEach(m => console.log(`  /${m.route}  (${m.endpoints.length} endpoint${m.endpoints.length === 1 ? '' : 's'})`));
});
