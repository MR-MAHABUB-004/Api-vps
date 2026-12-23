// pm2 start ecosystem.config.js
module.exports = {
    apps: [{
        name: 'Mahabub Apis',
        script: 'server.js',
        node_args: '--max-http-header-size=81920', // fixes yt-search "Parse Error: Header overflow"
        env: {
            PORT: 7391,
            HOST: '0.0.0.0',
            ADMIN_PASSWORD: 'mahabub4x'
            // CACHE_TTL_SEC: 300,  // how long cached files stay available (default 5 min)
            // CACHE_MAX_MB: 500,   // max size of a single cached file
            // TRUST_PROXY: 1,      // set when running behind nginx / Cloudflare
            // ADMIN_DISABLED: '1', // remove the admin pages completely
        }
    }]
};
