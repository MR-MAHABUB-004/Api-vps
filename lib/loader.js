const fs = require('fs');
const path = require('path');
const express = require('express');

const RESERVED = new Set(['docs', 'health', '_meta', 'admin', 'assets']);
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Scans /modules and mounts each folder as a route. reload() re-reads everything
// from disk without restarting the process.
function createRegistry(dir) {
    const router = express.Router();
    const state = { modules: [], failed: [] };

    function reload() {
        const prefix = dir + path.sep;
        for (const k of Object.keys(require.cache)) if (k.startsWith(prefix)) delete require.cache[k];
        router.stack.length = 0;
        state.modules = [];
        state.failed = [];
        if (!fs.existsSync(dir)) return state;

        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            if (!entry.isDirectory() || /^[_.]/.test(entry.name)) continue;
            try {
                const mod = require(path.join(dir, entry.name));
                const route = mod.route || entry.name;

                if (RESERVED.has(route.toLowerCase())) throw new Error(`"${route}" is a reserved route name`);
                if (state.modules.some(m => m.route.toLowerCase() === route.toLowerCase())) throw new Error(`route "${route}" is already used`);
                if (!Array.isArray(mod.endpoints) || !mod.endpoints.length) throw new Error('module must export an "endpoints" array');

                const sub = express.Router();
                const endpoints = mod.endpoints.map(ep => {
                    const methods = [].concat(ep.method || 'GET').map(m => m.toUpperCase());
                    const p = ep.path || '/';
                    if (typeof ep.handler !== 'function') throw new Error(`endpoint "${p}" has no handler`);
                    methods.forEach(m => sub[m.toLowerCase()](p, wrap(ep.handler)));
                    return {
                        methods,
                        path: p,
                        fullPath: '/' + route + (p === '/' ? '' : p),
                        description: ep.description || '',
                        redirect: !!ep.redirect,
                        params: ep.params || []
                    };
                });

                router.use('/' + route, sub);
                state.modules.push({ route, dir: entry.name, description: mod.description || '', endpoints });
            } catch (err) {
                state.failed.push({ name: entry.name, error: err.message });
                console.error(`[modules] skipped "${entry.name}": ${err.message}`);
            }
        }
        return state;
    }

    reload();
    return { router, state, reload };
}

module.exports = { createRegistry };
