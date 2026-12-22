/**
 * Request log for /api/* — shows how other parties call the API (params, body, status, error).
 * Configured in .env:
 * - REQUEST_LOG=true|false            turn logging on/off (default false)
 * - REQUEST_LOG_SCOPE=client|all      client: only x-api-key callers (skip Hub UI) · all: everything under /api/
 * - REQUEST_LOG_BODY=true|false       include the request body (default true)
 * - REQUEST_LOG_MAX_BODY=2000         cut the body after this many characters
 * - REQUEST_LOG_FILE=logs/api-requests.log   file path (relative to project root); empty = print to console
 * Secrets (x-api-key, api_key, password, token...) are masked before writing.
 */
const fs = require('fs');
const path = require('path');
const auth = require('./auth');

const ROOT = path.join(__dirname, '..');
const SENSITIVE = /^(x-api-key|api_key|apikey|password|pass|token|secret|authorization|cookie)$/i;

const enabled = () => process.env.REQUEST_LOG === 'true';
const scope = () => (process.env.REQUEST_LOG_SCOPE || 'client').toLowerCase();
const maxBody = () => parseInt(process.env.REQUEST_LOG_MAX_BODY || '2000', 10);

let stream = null;
let streamPath = null;
function getStream() {
  const file = String(process.env.REQUEST_LOG_FILE ?? 'logs/api-requests.log').trim();
  if (!file) return null;
  const full = path.isAbsolute(file) ? file : path.join(ROOT, file);
  if (stream && streamPath === full) return stream;
  fs.mkdirSync(path.dirname(full), { recursive: true });
  stream = fs.createWriteStream(full, { flags: 'a' });
  streamPath = full;
  return stream;
}

/** "cvhub_abcdef...1234" -> "cvhub_ab…1234" so you can tell keys apart without leaking them. */
function maskKey(v) {
  const s = String(v || '');
  if (!s) return s;
  return s.length <= 12 ? '***' : `${s.slice(0, 8)}…${s.slice(-4)}`;
}

function maskObject(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(maskObject);
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    out[k] = SENSITIVE.test(k) ? (k.toLowerCase().includes('key') ? maskKey(v) : '***') : maskObject(v);
  }
  return out;
}

function bodyPreview(body) {
  if (body === undefined || body === null) return undefined;
  if (typeof body === 'object' && Object.keys(body).length === 0) return undefined;
  let s;
  try {
    s = JSON.stringify(maskObject(body));
  } catch (_) {
    s = String(body);
  }
  const max = maxBody();
  return s.length > max ? `${s.slice(0, max)}…(+${s.length - max} ký tự)` : s;
}

function write(entry) {
  const line = JSON.stringify(entry);
  const out = getStream();
  if (out) out.write(`${line}\n`);
  else console.log(`[api-request] ${line}`);
}

/** Express middleware: put it after express.json() so the body is parsed. */
function requestLogger(req, res, next) {
  if (!enabled() || !req.path.startsWith('/api/')) return next();

  const started = Date.now();
  let errorMessage;

  // Remember the "error" field of JSON responses so the log says why a call failed
  const origJson = res.json.bind(res);
  res.json = (data) => {
    if (res.statusCode >= 400 && data && typeof data === 'object') errorMessage = data.error || data.message;
    return origJson(data);
  };

  res.on('finish', () => {
    const viaApiKey = Boolean(req.headers['x-api-key'] || req.query.api_key);
    const hubSession = Boolean(auth.getSession(req));
    // client scope: skip the Hub's own calls (logged-in cookie, no key). Calls with no key and
    // no session are still logged: those are the callers who don't know how to authenticate.
    if (scope() !== 'all' && hubSession && !viaApiKey) return;

    const isLogin = req.path === '/api/auth/login';
    const logBody = process.env.REQUEST_LOG_BODY !== 'false' && !isLogin;
    write({
      time: new Date().toISOString(),
      ip: req.ip,
      method: req.method,
      path: req.path,
      query: Object.keys(req.query || {}).length ? maskObject(req.query) : undefined,
      body: logBody ? bodyPreview(req.body) : undefined,
      content_type: req.headers['content-type'],
      api_key: viaApiKey ? maskKey(req.headers['x-api-key'] || req.query.api_key) : undefined,
      client: req.clientName || (hubSession ? 'hub' : undefined),
      user_agent: req.headers['user-agent'],
      origin: req.headers.origin || req.headers.referer,
      status: res.statusCode,
      ms: Date.now() - started,
      error: errorMessage
    });
  });

  next();
}

module.exports = { requestLogger };
