// SPanel installations using PM2: use either this process OR systemd, never both.
module.exports = {
  apps: [{
    name: 'denso-workflow',
    cwd: '/home/densotechin/apps/denso-workflow/server',
    script: 'dist/main.js',
    node_args: '--env-file=.env',
    instances: 1,
    exec_mode: 'fork',
    autorestart: true,
    kill_timeout: 60000,
    env: { NODE_ENV: 'production' },
  }],
};
