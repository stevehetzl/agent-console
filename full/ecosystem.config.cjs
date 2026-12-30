// pm2 config for the gate on the Mac mini: `pm2 start full/ecosystem.config.cjs` from the repo
// root, then `pm2 save`. Settings come from full/.env (full/README.md).
module.exports = {
    apps: [
        {
            name: 'console-full',
            script: 'full/server.mjs',
            cwd: __dirname + '/..',
            autorestart: true,
            max_restarts: 10,
            time: true
        }
    ]
};
