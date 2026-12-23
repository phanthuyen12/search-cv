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
    },
    {
      // DDGS sidecar without Docker. One-time setup:
      //   python3 -m venv ddgs-service/.venv && ddgs-service/.venv/bin/pip install -r ddgs-service/requirements.txt
      name: 'cv-search-ddgs',
      script: 'ddgs-service/app.py',
      interpreter: './ddgs-service/.venv/bin/python',
      cwd: __dirname,
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_memory_restart: '300M',
      env: { DDGS_HOST: '127.0.0.1', DDGS_PORT: 8899 },
      out_file: './logs/ddgs-out.log',
      error_file: './logs/ddgs-error.log',
      time: true
    }
  ]
};
