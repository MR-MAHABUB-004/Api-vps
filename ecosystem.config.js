// pm2 start ecosystem.config.js
module.exports = {
    apps: [{
        name: 'api-vps',
        script: 'server.js',
        env: {
            PORT: 3000,
            HOST: '0.0.0.0',
            ADMIN_PASSWORD: 'change-this-password'
            // TRUST_PROXY: 1,      // set when running behind nginx / Cloudflare
            // ADMIN_DISABLED: '1', // remove the admin pages completely
        }
    }]
};
