// PM2 config — run with: pm2 start ecosystem.config.js
module.exports = {
  apps: [
    {
      name: 'cv-search-api',
      script: 'src/server.js',
      cwd: __dirname, // .env and apikeydify.txt are resolved from here
      instances: 1, // keep 1: Brave/Apify usage counters and cache live in this process
      exec_mode: 'fork',
      autorestart: true,
      max_memory_restart: '500M',
      watch: false,
      env: {
        NODE_ENV: 'production',
        PORT: 9191 // overrides PORT in .env (dotenv never overwrites variables already set)
      },
      out_file: './logs/out.log',
      error_file: './logs/error.log',
      time: true
    }
  ]
};
