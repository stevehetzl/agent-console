// pm2 config for Full chat on the Mac mini: `pm2 start full/ecosystem.config.cjs` from the repo
// root, then `pm2 save`. Settings come from full/.env (full/README.md).
const app = { cwd: __dirname + '/..', autorestart: true, max_restarts: 10, time: true };
module.exports = {
    apps: [
        { ...app, name: 'console-full', script: 'full/server.mjs' },
        { ...app, name: 'console-runner', script: 'full/runner/server.mjs' }
    ]
};
