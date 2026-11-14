// pm2 start ecosystem.config.js
module.exports = {
    apps: [{
        name: 'Mahabub Apis',
        script: 'server.js',
        env: {
            PORT: 7390,
            HOST: '0.0.0.0',
            ADMIN_PASSWORD: 'mahabub4x'
            // TRUST_PROXY: 1,      // set when running behind nginx / Cloudflare
            // ADMIN_DISABLED: '1', // remove the admin pages completely
        }
    }]
};
