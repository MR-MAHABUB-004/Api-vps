const path = require('path');

// Single source of truth: ecosystem.config.js (env section).
// It is read straight from the file, so values are right even when the server
// is started with plain `node server.js` or restarted without --update-env.
const file = path.join(__dirname, '..', 'ecosystem.config.js');

let app;
try {
    const eco = require(file);
    app = (eco.apps || [])[0];
} catch (err) {
    console.error(`[config] Could not load ecosystem.config.js: ${err.message}`);
    process.exit(1);
}
if (!app || !app.env) {
    console.error('[config] ecosystem.config.js must have apps[0].env');
    process.exit(1);
}

const env = app.env;

function need(key) {
    const v = env[key];
    if (v === undefined || v === null || String(v).trim() === '') {
        console.error(`[config] "${key}" is missing in ecosystem.config.js -> apps[0].env`);
        process.exit(1);
    }
    return v;
}

const PORT = Number(need('PORT'));
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
    console.error(`[config] PORT "${env.PORT}" in ecosystem.config.js is not a valid port`);
    process.exit(1);
}

module.exports = {
    NAME: app.name || 'api-vps',
    PORT,
    HOST: String(need('HOST')),
    ADMIN_PASSWORD: String(need('ADMIN_PASSWORD')),
    TRUST_PROXY: !!env.TRUST_PROXY,
    ADMIN_DISABLED: String(env.ADMIN_DISABLED || '') === '1',
    // Temporary file cache (optional)
    CACHE_TTL_SEC: Number(env.CACHE_TTL_SEC) > 0 ? Number(env.CACHE_TTL_SEC) : 300,
    CACHE_MAX_MB: Number(env.CACHE_MAX_MB) > 0 ? Number(env.CACHE_MAX_MB) : 500
};
