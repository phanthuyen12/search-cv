/**
 * Hub login (single admin account from .env) using an HMAC-signed session cookie.
 * - HUB_USERNAME / HUB_PASSWORD: the account
 * - SESSION_SECRET: signs the cookie (changing it logs everyone out)
 * - SESSION_TTL_HOURS: session lifetime (default 168h = 7 days)
 */
const crypto = require('crypto');

const COOKIE_NAME = 'hub_session';
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 10;
const loginAttempts = new Map(); // ip -> { count, resetAt }

const ttlMs = () => parseFloat(process.env.SESSION_TTL_HOURS || '168') * 3600 * 1000;

function sessionSecret() {
  const s = String(process.env.SESSION_SECRET || '');
  if (s.length < 32) throw new Error('SESSION_SECRET trong .env phải dài ít nhất 32 ký tự');
  return s;
}

function isConfigured() {
  return Boolean(process.env.HUB_USERNAME && process.env.HUB_PASSWORD && String(process.env.SESSION_SECRET || '').length >= 32);
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function sign(payload) {
  return crypto.createHmac('sha256', sessionSecret()).update(payload).digest('base64url');
}

function createSessionToken(username) {
  const payload = Buffer.from(JSON.stringify({ u: username, exp: Date.now() + ttlMs() })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(idx + 1).trim());
    } catch (_) {
      return ''; // malformed %-encoding (e.g. "%E0%A4%A"): treat as no cookie instead of throwing
    }
  }
  return '';
}

function getSession(req) {
  if (!isConfigured()) return null;
  const token = readCookie(req, COOKIE_NAME);
  const [payload, sig] = token.split('.');
  if (!payload || !sig || !safeEqual(sig, sign(payload))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data.exp || data.exp < Date.now()) return null;
    if (data.u !== process.env.HUB_USERNAME) return null; // username changed -> old sessions invalid
    return data;
  } catch (_) {
    return null;
  }
}

function cookieOptions(req) {
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  return `Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

function setSessionCookie(req, res, username) {
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=${encodeURIComponent(createSessionToken(username))}; ${cookieOptions(req)}; Max-Age=${Math.floor(ttlMs() / 1000)}`
  );
}

function clearSessionCookie(req, res) {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; ${cookieOptions(req)}; Max-Age=0`);
}

/** Returns { ok } or { ok:false, status, error } and applies a per-IP attempt limit. */
function checkLogin(req, username, password) {
  if (!isConfigured()) {
    return { ok: false, status: 503, error: 'Chưa cấu hình HUB_USERNAME / HUB_PASSWORD / SESSION_SECRET trong .env' };
  }
  const ip = req.ip || 'unknown';
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (entry && entry.resetAt > now && entry.count >= LOGIN_MAX_ATTEMPTS) {
    const mins = Math.ceil((entry.resetAt - now) / 60000);
    return { ok: false, status: 429, error: `Đăng nhập sai quá nhiều lần. Thử lại sau ${mins} phút.` };
  }

  const valid = safeEqual(username, process.env.HUB_USERNAME) & safeEqual(password, process.env.HUB_PASSWORD);
  if (!valid) {
    const next = entry && entry.resetAt > now ? entry : { count: 0, resetAt: now + LOGIN_WINDOW_MS };
    next.count++;
    loginAttempts.set(ip, next);
    return { ok: false, status: 401, error: 'Sai tài khoản hoặc mật khẩu' };
  }
  loginAttempts.delete(ip);
  return { ok: true };
}

/** API guard: logged-in session required. */
function requireSession(req, res, next) {
  if (getSession(req)) return next();
  res.status(401).json({ ok: false, error: 'Chưa đăng nhập', login: '/login.html' });
}

/** Page guard: redirect browsers to the login page. */
function requireSessionPage(req, res, next) {
  if (getSession(req)) return next();
  res.redirect(`/login.html?next=${encodeURIComponent(req.originalUrl)}`);
}

module.exports = {
  isConfigured,
  getSession,
  checkLogin,
  setSessionCookie,
  clearSessionCookie,
  requireSession,
  requireSessionPage
};
