/**
 * Test sandbox: copies src/ and public/ into a disposable temp dir so the server and the JSON stores
 * (data/*.json, logs/) never touch the real project data, and the real .env is never loaded
 * (dotenv reads .env from the process cwd, which is the sandbox).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const http = require('http');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');

const QA_USER = 'qa_admin';
const QA_PASS = 'qa-Synthetic-Pass-123';
const QA_SECRET = 'qa-session-secret-0123456789abcdefghijklmnop';

function makeSandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-search-qa-'));
  fs.cpSync(path.join(ROOT, 'src'), path.join(dir, 'src'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'public'), path.join(dir, 'public'), { recursive: true });
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  fs.mkdirSync(path.join(dir, 'data'));
  return {
    dir,
    file: (...p) => path.join(dir, ...p),
    require: (mod) => require(path.join(dir, 'src', mod)),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true })
  };
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

/** Start a local HTTP server with a (req, res) handler. Returns { url, close, requests }. */
async function startMock(handler) {
  const requests = [];
  const srv = http.createServer((req, res) => {
    requests.push({ method: req.method, url: req.url });
    handler(req, res);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise((r) => srv.close(r))
  };
}

/**
 * Spawn src/server.js inside a fresh sandbox. env overrides the defaults below.
 * Returns { base, sandbox, proc, stop, exited, output() }.
 */
async function startServer(env = {}) {
  const sandbox = makeSandbox();
  const port = await freePort();
  const childEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    PORT: String(port),
    HUB_USERNAME: QA_USER,
    HUB_PASSWORD: QA_PASS,
    SESSION_SECRET: QA_SECRET,
    SEARCH_PROVIDER: 'searxng',
    SEARXNG_URL: 'http://127.0.0.1:9', // unreachable unless a test passes a mock
    VERIFY_LINKS: 'false',
    SEARCH_MAX_PAGES: '1',
    SEARCH_TIMEOUT_MS: '3000',
    SEARCH_DELAY_MIN_MS: '0', // no anti-blocking pause between mock queries
    SEARCH_DELAY_MAX_MS: '0',
    GOOGLE_REDIRECT_RESOLVE: 'false', // never ask the real google.com from tests
    REQUEST_LOG: 'false',
    ...env
  };
  for (const k of Object.keys(childEnv)) if (childEnv[k] === undefined) delete childEnv[k];

  const proc = spawn(process.execPath, ['src/server.js'], { cwd: sandbox.dir, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  proc.stdout.on('data', (d) => (out += d));
  proc.stderr.on('data', (d) => (out += d));
  const exited = new Promise((r) => proc.on('exit', (code, signal) => r({ code, signal })));

  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 10000;
  while (true) {
    if (proc.exitCode !== null) throw new Error(`server exited early:\n${out}`);
    try {
      const r = await fetch(`${base}/api/health`);
      if (r.ok) break;
    } catch (_) {
      /* not up yet */
    }
    if (Date.now() > deadline) {
      proc.kill();
      throw new Error(`server did not start:\n${out}`);
    }
    await new Promise((r) => setTimeout(r, 50));
  }

  return {
    base,
    sandbox,
    proc,
    exited,
    output: () => out,
    alive: () => proc.exitCode === null && proc.signalCode === null,
    stop: async () => {
      if (proc.exitCode === null && proc.signalCode === null) {
        proc.kill();
        await exited;
      }
      sandbox.cleanup();
    }
  };
}

/** Log in and return the "hub_session=..." cookie pair. */
async function login(base) {
  const r = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: QA_USER, password: QA_PASS })
  });
  if (r.status !== 200) throw new Error(`login failed: ${r.status}`);
  return r.headers.get('set-cookie').split(';')[0];
}

/** Create a client API key through the admin API; returns the key record. */
async function createKey(base, cookie, name = 'QA Client') {
  const r = await fetch(`${base}/api/admin/client-keys`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ name })
  });
  return (await r.json()).key;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { ROOT, QA_USER, QA_PASS, QA_SECRET, makeSandbox, startServer, startMock, login, createKey, sleep };
