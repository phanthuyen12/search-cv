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
let failedPath = null; // a log file that could not be opened: fall back to the console, don't retry per request

function logFileError(full, err) {
  failedPath = full;
  console.error(`[api-request] Không ghi được file log ${full}: ${err.message} — chuyển sang in ra console.`);
}

function getStream() {
  const file = String(process.env.REQUEST_LOG_FILE ?? 'logs/api-requests.log').trim();
  if (!file) return null;
  const full = path.isAbsolute(file) ? file : path.join(ROOT, file);
  if (stream && streamPath === full) return stream;
  if (failedPath === full) return null;
  try {
    fs.mkdirSync(path.dirname(full), { recursive: true });
    const s = fs.createWriteStream(full, { flags: 'a' });
    // Without a listener an open/write error (EACCES, ENOSPC...) would be thrown and kill the process
    s.on('error', (err) => {
      if (stream === s) {
        stream = null;
        streamPath = null;
      }
      logFileError(full, err);
    });
    stream = s;
    streamPath = full;
    return stream;
  } catch (err) {
    logFileError(full, err);
    return null;
  }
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

/** Express middleware. The body is read when the response finishes, so it is already parsed even if
 * the middleware is registered before express.json() (as server.js does, to log malformed JSON too). */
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
    // Runs outside Express's error handling: anything thrown here would crash the whole server
    try {
      writeEntry(req, res, started, errorMessage);
    } catch (err) {
      console.error(`[api-request] Lỗi khi ghi log: ${err.message}`);
    }
  });

  next();
}

/** Build and write one log line (called when the response has finished). */
function writeEntry(req, res, started, errorMessage) {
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
}

module.exports = { requestLogger };
