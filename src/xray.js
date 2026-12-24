/**
 * X-Ray Search Engine v2 (Powered by Self-Hosted SearXNG)
 * - Parallel multi-platform & multi-page fetching
 * - Smart Boolean query builder with VN location & seniority expansion
 * - In-Memory TTL Cache & intra-batch URL deduplication
 */
const fs = require('fs');
const path = require('path');
const cache = require('./cache');

const REQUEST_TIMEOUT_MS = parseInt(process.env.SEARCH_TIMEOUT_MS || '15000', 10);
// CVs online change slowly: a long cache keeps repeated searches from hitting the engines again
const CACHE_TTL_MS = parseInt(process.env.SEARCH_CACHE_TTL_MS || String(12 * 60 * 60 * 1000), 10);
const DEFAULT_SEARXNG_URL = (process.env.SEARXNG_URL || 'http://localhost:8888').replace(/\/+$/, '');

// days: exact window. Google gets it as `after:YYYY-MM-DD`, Brave as a custom date range,
// SearXNG only knows day/week/month/year so its results are also post-filtered by date.
const FRESHNESS_MAP = {
  day: { searxTimeRange: 'day', days: 1 },
  '3days': { searxTimeRange: 'week', days: 3 },
  week: { searxTimeRange: 'week', days: 7 },
  month: { searxTimeRange: 'month', days: 31 },
  '3months': { searxTimeRange: 'year', days: 92 },
  '6months': { searxTimeRange: 'year', days: 183 },
  year: { searxTimeRange: 'year', days: 366 },
  any: { searxTimeRange: '', days: 0 }
};

/** Cutoff date (YYYY-MM-DD) for a freshness value, or '' for no limit. */
function freshnessCutoff(freshness) {
  const days = (FRESHNESS_MAP[freshness] || {}).days;
  if (!days) return '';
  return new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
}

/** Parse a result date ("2026-11-03T..", "Nov 5, 2026", "3 days ago", "2 tuần trước"). Returns ms or null. */
function parseResultDate(value) {
  const s = String(value || '').trim().toLowerCase();
  if (!s) return null;
  const rel = s.match(/(\d+)\s*(min|minute|phút|hour|giờ|day|ngày|week|tuần|month|tháng|year|năm)/);
  if (rel && /(ago|trước)/.test(s)) {
    const n = parseInt(rel[1], 10);
    const unit = rel[2];
    const day = 86400000;
    const ms = /min|phút|hour|giờ/.test(unit) ? 0 : /day|ngày/.test(unit) ? n * day : /week|tuần/.test(unit) ? n * 7 * day
      : /month|tháng/.test(unit) ? n * 30 * day : n * 365 * day;
    return Date.now() - ms;
  }
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : t;
}

/** Drop results whose known date is older than the window (results without a date are kept). */
function isWithinFreshness(item, freshness) {
  const cutoff = freshnessCutoff(freshness);
  if (!cutoff) return true;
  const t = parseResultDate(item.date);
  return t === null || t >= Date.parse(cutoff) - 2 * 86400000;
}

const NEGATIVE_HR_TERMS = '-"tuyển dụng" -"cần tuyển" -"we are hiring"';
const SEEKER_INTENT_VI_EN = '("tìm việc" OR "rải CV" OR "open to work" OR "looking for")';

const LOCATION_SYNONYMS = {
  'ho chi minh': '("Ho Chi Minh" OR "HCMC")',
  hcm: '("Ho Chi Minh" OR "HCMC")',
  hcmc: '("Ho Chi Minh" OR "HCMC")',
  tphcm: '("Ho Chi Minh" OR "HCMC")',
  'tp.hcm': '("Ho Chi Minh" OR "HCMC")',
  'sai gon': '("Ho Chi Minh" OR "HCMC")',
  saigon: '("Ho Chi Minh" OR "HCMC")',
  'ha noi': '("Ha Noi" OR "Hanoi")',
  hanoi: '("Ha Noi" OR "Hanoi")',
  hn: '("Ha Noi" OR "Hanoi")',
  'da nang': '("Da Nang" OR "Đà Nẵng")',
  danang: '("Da Nang" OR "Đà Nẵng")',
  'can tho': '("Can Tho" OR "Cần Thơ")',
  'hai phong': '("Hai Phong" OR "Hải Phòng")',
  'binh duong': '("Binh Duong" OR "Bình Dương")',
  remote: '("remote" OR "WFH")',
  wfh: '("remote" OR "WFH")'
};

const SENIORITY_SYNONYMS = {
  intern: '("intern" OR "thực tập")',
  fresher: '("fresher" OR "mới ra trường" OR "graduate")',
  junior: '("junior" OR "1 năm" OR "2 năm")',
  middle: '("middle" OR "mid-level" OR "2 năm" OR "3 năm")',
  senior: '("senior" OR "5 năm" OR "4+ years" OR "trưởng nhóm")',
  lead: '("lead" OR "tech lead" OR "team lead" OR "principal" OR "manager")'
};

const SUPPORTED_PLATFORMS = [
  'linkedin',
  'linkedin_profile',
  'facebook',
  'github',
  'pdf',
  'gdrive',
  'portfolio',
  'personal_web'
];

// LinkedIn/Facebook and job boards fill pages 1-6 of any open query; the personal-website
// query excludes them so real portfolio pages can surface. Kept short: Google reads ~32 words.
// The portfolio query needs no exclusions: its site: whitelist already leaves them out.
const NON_PERSONAL_SITES = [
  'linkedin.com', 'facebook.com', 'github.com', 'topcv.vn', 'vietnamworks.com', 'itviec.com',
  'careerviet.vn', 'glints.com', 'youtube.com'
];
// Wider list, applied to result URLs after the search (costs no query words)
const BLOCKED_PERSONAL_HOSTS = [
  ...NON_PERSONAL_SITES,
  'indeed.com', 'joboko.com', 'timviec365.vn', 'vieclam24h.vn', 'careerlink.vn', 'jobsgo.vn', 'jobstreet.vn',
  'instagram.com', 'tiktok.com', 'twitter.com', 'x.com', 'threads.net', 'medium.com', 'viblo.asia', 'reddit.com',
  'quora.com', 'wikipedia.org', 'scribd.com', 'studocu.com', 'easychair.org', 'x-interview.com'
];
// Job listings, news and blog articles are not someone's personal site
const NON_PERSONAL_PATH = /\/(jobs?|j|careers?|tuyen-dung|viec-lam|tin-tuc|news|blog|posts?|tag|category|q-[^/]*-jobs)(\/|\.|$|-)/i;

/** For portfolio/personal_web results: is this URL plausibly a person's own page? */
function isPersonalPageUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch (_) {
    return false;
  }
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  if (BLOCKED_PERSONAL_HOSTS.some((d) => host === d || host.endsWith(`.${d}`))) return false;
  return !NON_PERSONAL_PATH.test(u.pathname);
}

const EXCLUDE_NON_PERSONAL = NON_PERSONAL_SITES.map((d) => `-site:${d}`).join(' ');
const PORTFOLIO_HOSTS =
  '(site:behance.net OR site:dribbble.com OR site:notion.site OR site:read.cv OR site:github.io OR site:vercel.app OR site:netlify.app OR site:pages.dev)';
const PERSONAL_WEB_HINTS = '("portfolio" OR "about me" OR "my projects" OR "resume" OR "hire me")';

function stripAccents(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function buildKeywordClause(keyword) {
  const raw = String(keyword || '').trim();
  if (!raw) return '';
  if (/\b(OR|AND)\b|["()]/.test(raw)) return raw;
  if (raw.includes(',')) {
    return raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => `"${s}"`)
      .join(' ');
  }
  return `"${raw}"`;
}

function buildLocationClause(location) {
  const raw = String(location || '').trim();
  if (!raw) return '';
  const norm = stripAccents(raw).toLowerCase().replace(/\s+/g, ' ');
  return LOCATION_SYNONYMS[norm] || `"${raw}"`;
}

function buildSkillsClause(skills) {
  const list = Array.isArray(skills)
    ? skills
    : String(skills || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

  if (list.length === 0) return '';
  if (list.length <= 2) return list.map((s) => `"${s}"`).join(' ');
  return `(${list.slice(0, 6).map((s) => `"${s}"`).join(' OR ')})`;
}

function buildLevelClause(level) {
  const norm = String(level || '').trim().toLowerCase();
  if (!norm || norm === 'any' || norm === 'all') return '';
  return SENIORITY_SYNONYMS[norm] || `"${level.trim()}"`;
}

function buildExcludeClause(exclude) {
  const list = Array.isArray(exclude)
    ? exclude
    : String(exclude || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

  if (list.length === 0) return '';
  return list.map((term) => `-"${term.replace(/"/g, '')}"`).join(' ');
}

function buildXrayQuery({
  keyword,
  location = '',
  platform = 'linkedin_profile',
  skills = [],
  level = '',
  exclude = [],
  mode = 'broad',
  hasContact = false
}) {
  const kw = buildKeywordClause(keyword);
  const loc = buildLocationClause(location);
  const sk = buildSkillsClause(skills);
  const lvl = buildLevelClause(level);
  const neg = buildExcludeClause(exclude);
  const contactClause = hasContact ? '("@gmail.com" OR "09" OR "03" OR "08")' : '';
  const isBroad = String(mode || 'broad').toLowerCase() === 'broad';
  const hrFilter = isBroad ? '' : NEGATIVE_HR_TERMS;

  let base = '';
  switch (platform) {
    case 'linkedin':
      base = isBroad
        ? `site:linkedin.com/posts/ ${kw} ${sk} ${lvl} ${loc} ("CV" OR "Resume" OR "open to work")`
        : `site:linkedin.com/posts/ ${kw} ${sk} ${lvl} ${loc} ${SEEKER_INTENT_VI_EN} ${hrFilter}`;
      break;
    case 'linkedin_profile':
      base = isBroad
        ? `site:linkedin.com/in/ ${kw} ${sk} ${lvl} ${loc}`
        : `site:linkedin.com/in/ ${kw} ${sk} ${lvl} ${loc} ("open to work" OR "seeking" OR "tìm việc") ${hrFilter}`;
      break;
    case 'facebook':
      base = isBroad
        ? `site:facebook.com/groups/ ${kw} ${sk} ${lvl} ${loc} ("CV" OR "kinh nghiệm" OR "ứng tuyển")`
        : `site:facebook.com/groups/ ${kw} ${sk} ${lvl} ${loc} ${SEEKER_INTENT_VI_EN} ${hrFilter}`;
      break;
    case 'github':
      base = isBroad
        ? `site:github.com ${kw} ${sk} ${loc}`
        : `site:github.com ${kw} ${sk} ${loc} ("resume" OR "CV" OR "open to work" OR "portfolio")`;
      break;
    case 'pdf':
      base = `filetype:pdf ("CV" OR "Resume" OR "Curriculum Vitae") ${kw} ${sk} ${loc} ${hrFilter}`;
      break;
    case 'gdrive':
      base = `site:drive.google.com/file/d/ ("CV" OR "Resume" OR "Curriculum Vitae") ${kw} ${sk} ${loc} ${hrFilter}`;
      break;
    case 'portfolio':
      base = `${PORTFOLIO_HOSTS} ${kw} ${sk} ${lvl} ${loc}`;
      break;
    case 'personal_web':
      // Own-domain personal sites: no site: restriction, portfolio wording, minus social networks/job boards
      base = `${PERSONAL_WEB_HINTS} ${kw} ${sk} ${lvl} ${loc} ${EXCLUDE_NON_PERSONAL}`;
      break;
    default:
      base = `${kw} ${sk} ${lvl} ${loc} ${isBroad ? '' : SEEKER_INTENT_VI_EN} ${hrFilter}`;
  }

  return `${base} ${contactClause} ${neg}`.replace(/\s+/g, ' ').trim();
}

/* ------------------------------------------------------------------ */
/* Google redirect links                                                */
/* Google (via Serper/Apify) now often returns https://www.google.com/goto?url=<opaque>   */
/* instead of the real result URL. Ask Google once (302 Location) for the real URL;     */
/* when Google answers with its JS interstitial instead, keep the redirect link —       */
/* it still opens the right file in a browser.                                          */
/* ------------------------------------------------------------------ */
const GOOGLE_REDIRECT_RX = /^https?:\/\/(www\.)?google\.[a-z.]+\/(goto|url)\?/i;
const redirectCache = new Map(); // redirect URL -> real URL or null
const REDIRECT_CACHE_MAX = 2000;
const redirectTimeoutMs = () => intEnv('GOOGLE_REDIRECT_TIMEOUT_MS', 5000);

const isGoogleRedirect = (url) => GOOGLE_REDIRECT_RX.test(String(url || ''));

async function resolveGoogleRedirect(url) {
  if (String(process.env.GOOGLE_REDIRECT_RESOLVE || 'true').toLowerCase() === 'false') return null;
  if (redirectCache.has(url)) return redirectCache.get(url);
  let real = null;
  try {
    const u = new URL(url);
    // /url?q=https://... carries the target in clear text
    const direct = u.searchParams.get('q') || u.searchParams.get('url') || '';
    if (/^https?:\/\//i.test(direct) && !isGoogleRedirect(direct)) real = direct;
    if (!real) {
      const res = await fetch(url, {
        redirect: 'manual',
        headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36' },
        signal: AbortSignal.timeout(redirectTimeoutMs())
      });
      const loc = res.headers.get('location') || '';
      if (res.status >= 300 && res.status < 400 && /^https?:\/\//i.test(loc) && !isGoogleRedirect(loc)) real = loc;
      res.body?.cancel?.().catch?.(() => {});
    }
  } catch (_) {
    /* timeout / network: keep the redirect link */
  }
  if (redirectCache.size >= REDIRECT_CACHE_MAX) redirectCache.delete(redirectCache.keys().next().value);
  redirectCache.set(url, real);
  return real;
}

/** Replace Google redirect links by the real URL where Google tells us; mark the rest. */
async function resolveRedirects(items) {
  return Promise.all(
    items.map(async (item) => {
      if (!isGoogleRedirect(item.url)) return item;
      const real = await resolveGoogleRedirect(item.url);
      return real ? { ...item, url: real, redirect_url: item.url } : { ...item, unresolved_redirect: true };
    })
  );
}

function normalizeUrlForDedup(url) {
  const u = String(url || '').trim();
  // google.com/goto?url=<token>: the query string IS the identity (case-sensitive token)
  if (isGoogleRedirect(u)) return u;
  return u.split('?')[0].replace(/\/+$/, '').toLowerCase();
}

async function fetchSearXNGPage(baseUrl, query, { searxTimeRange, pageno, hl }) {
  const params = new URLSearchParams({
    q: query,
    format: 'json',
    pageno: String(pageno),
    language: hl || 'vi'
  });
  if (searxTimeRange) params.set('time_range', searxTimeRange);

  let res;
  try {
    res = await fetch(`${baseUrl}/search?${params.toString()}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
  } catch (err) {
    // Node's bare "fetch failed" says nothing; name the engine, its URL and the likely fix
    const why =
      err.name === 'TimeoutError'
        ? `quá ${Math.round(REQUEST_TIMEOUT_MS / 1000)}s không phản hồi`
        : `không kết nối được (${err.cause?.code || err.cause?.message || err.message})`;
    throw new Error(`SearXNG ${baseUrl} ${why} — kiểm tra SearXNG đã chạy chưa (docker compose up -d)`);
  }

  if (!res.ok) {
    const txt = await res.text();
    const err = new Error(`SearXNG ${res.status}: ${txt.slice(0, 140)}`);
    err.status = res.status;
    throw err;
  }

  const data = await res.json();
  const results = data.results || [];
  // SearXNG answers 200 even when the engines refused it; "no results + CAPTCHA/429" means blocked
  const unresponsive = Array.isArray(data.unresponsive_engines) ? data.unresponsive_engines : [];
  if (!results.length && unresponsive.some(([, why]) => BLOCK_RX.test(String(why || '')))) {
    const list = unresponsive.map(([name, why]) => `${name} (${why})`).join(', ');
    const err = new Error(`SearXNG bị chặn: ${list}`);
    err.blocked = true;
    throw err;
  }
  return results
    .filter((item) => /^https?:\/\/[a-z0-9.-]+\.[a-z]{2,}/i.test(String(item.url || '')))
    .map((item) => ({
      title: item.title || '',
      url: item.url || '',
      snippet: item.content || '',
      date: item.publishedDate || null
    }));
}

async function callSearXNG(query, { freshness = 'month', num = 25, page = 1, hl = 'vi' } = {}) {
  const f = FRESHNESS_MAP[freshness] || FRESHNESS_MAP.month;
  const baseUrl = (process.env.SEARXNG_URL || DEFAULT_SEARXNG_URL).replace(/\/+$/, '');
  const startPage = Math.max(page, 1);

  const pagesToFetch = num > 30 ? 3 : num > 15 ? 2 : 1;
  const pageNumbers = Array.from({ length: pagesToFetch }, (_, i) => startPage + i);

  const settled = await Promise.allSettled(
    pageNumbers.map((pageno) =>
      fetchSearXNGPage(baseUrl, query, { searxTimeRange: f.searxTimeRange, pageno, hl })
    )
  );

  const seen = new Set();
  const merged = [];
  let firstError = null;

  for (const r of settled) {
    if (r.status === 'rejected') {
      if (!firstError) firstError = r.reason;
      continue;
    }
    for (const item of r.value) {
      const norm = normalizeUrlForDedup(item.url);
      if (norm && !seen.has(norm)) {
        seen.add(norm);
        merged.push(item);
      }
    }
  }

  if (merged.length === 0 && firstError) throw firstError;
  return merged.slice(0, num);
}

/* ------------------------------------------------------------------ */
/* Anti-blocking                                                        */
/* 1. Throttle: providers that scrape engines from this server's IP     */
/*    (SearXNG, DDGS) run at most SEARCH_CONCURRENCY queries at once,   */
/*    with a random SEARCH_DELAY_MIN_MS..MAX_MS gap between starts.     */
/* 2. Circuit breaker: a provider answering CAPTCHA / 429 / 403 is      */
/*    paused SEARCH_BLOCK_COOLDOWN_MIN minutes (doubling per repeat, up */
/*    to SEARCH_BLOCK_COOLDOWN_MAX_MIN); timeouts pause it after 2 in a */
/*    row. Paused providers are skipped, so the next one answers at once. */
/* ------------------------------------------------------------------ */
const BLOCK_RX = /captcha|too many requests|rate.?limit|access denied|forbidden|suspended|\b429\b|\b403\b/i;
const intEnv = (name, def) => {
  const n = parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(n) && n >= 0 ? n : def;
};
const scrapeConcurrency = () => Math.max(1, intEnv('SEARCH_CONCURRENCY', 2));
const delayMinMs = () => intEnv('SEARCH_DELAY_MIN_MS', 1000);
const delayMaxMs = () => Math.max(delayMinMs(), intEnv('SEARCH_DELAY_MAX_MS', 3000));
const blockCooldownMs = () => intEnv('SEARCH_BLOCK_COOLDOWN_MIN', 15) * 60 * 1000;
const blockCooldownMaxMs = () => Math.max(blockCooldownMs(), intEnv('SEARCH_BLOCK_COOLDOWN_MAX_MIN', 60) * 60 * 1000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** At most N calls at once, and a random gap between call starts (shared by every search in this process). */
function createThrottle() {
  let active = 0;
  let nextStartAt = 0;
  const waiters = [];
  async function acquire() {
    while (active >= scrapeConcurrency()) await new Promise((r) => waiters.push(r));
    active++;
    const now = Date.now();
    const startAt = Math.max(now, nextStartAt);
    nextStartAt = startAt + delayMinMs() + Math.random() * (delayMaxMs() - delayMinMs());
    if (startAt > now) await sleep(startAt - now);
  }
  function release() {
    active--;
    const next = waiters.shift();
    if (next) next();
  }
  return async (fn) => {
    await acquire();
    try {
      return await fn();
    } finally {
      release();
    }
  };
}

const breakers = new Map(); // provider -> { strikes, softStrikes, openUntil, reason }
const PROVIDER_LABELS = { searxng: 'SearXNG', ddgs: 'DDGS', serper: 'Serper', brave: 'Brave', apify: 'Apify' };

/** 'hard' = the engine refused us (CAPTCHA/429/403); 'soft' = timeout; null = any other error */
function blockKind(err) {
  const msg = String(err?.message || '');
  if (err?.blocked || err?.status === 429 || err?.status === 403 || BLOCK_RX.test(msg)) return 'hard';
  if (/không phản hồi|timeout|timed out/i.test(msg)) return 'soft';
  return null;
}

function breakerOpen(name) {
  const b = breakers.get(name);
  return b && b.openUntil > Date.now() ? b : null;
}

function recordFailure(name, err) {
  const kind = blockKind(err);
  if (!kind) return;
  const b = breakers.get(name) || { strikes: 0, softStrikes: 0, openUntil: 0, reason: '' };
  if (kind === 'soft' && ++b.softStrikes < 2) {
    breakers.set(name, b);
    return;
  }
  b.strikes++;
  b.softStrikes = 0;
  b.openUntil = Date.now() + Math.min(blockCooldownMs() * 2 ** (b.strikes - 1), blockCooldownMaxMs());
  b.reason = String(err.message || '').slice(0, 160);
  breakers.set(name, b);
}

function recordSuccess(name) {
  breakers.delete(name);
}

function pausedMessage(name, b) {
  const until = new Date(b.openUntil).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  return `${PROVIDER_LABELS[name] || name} tạm ngưng tới ${until} vì bị chặn (${b.reason}) — dùng nguồn khác`;
}

/** Paused providers, for /api/health */
function getProviderStatus() {
  const out = {};
  for (const name of Object.keys(PROVIDER_LABELS)) {
    const b = breakerOpen(name);
    out[name] = b ? { paused: true, until: new Date(b.openUntil).toISOString(), reason: b.reason } : { paused: false };
  }
  return out;
}

const throttles = { searxng: createThrottle(), ddgs: createThrottle() };

/* ------------------------------------------------------------------ */
/* Brave Search API provider                                           */
/* ------------------------------------------------------------------ */
const BRAVE_ENDPOINT = 'https://api.search.brave.com/res/v1/web/search';
const BRAVE_MAX_COUNT = 20; // Brave returns at most 20 results per request
const BRAVE_MAX_OFFSET = 9; // Brave accepts offset 0..9 (page index)
const BRAVE_FRESHNESS = { day: 'pd', '3days': 'pw', week: 'pw', month: 'pm', '3months': 'py' };
const BRAVE_USAGE_FILE = path.join(__dirname, '..', 'data', 'brave_usage.json');

const braveKey = () => String(process.env.BRAVE_API_KEY || '').trim();
const braveMonthlyLimit = () => parseInt(process.env.BRAVE_MONTHLY_LIMIT || '900', 10);
const searchProvider = () => {
  const p = String(process.env.SEARCH_PROVIDER || 'auto').trim().toLowerCase();
  return ['auto', 'searxng', 'ddgs', 'serper', 'brave', 'apify'].includes(p) ? p : 'auto';
};
const fallbackMinResults = () => parseInt(process.env.BRAVE_FALLBACK_MIN_RESULTS || '3', 10);

function currentMonth() {
  return new Date().toISOString().slice(0, 7);
}

function readBraveUsage() {
  try {
    const data = JSON.parse(fs.readFileSync(BRAVE_USAGE_FILE, 'utf8'));
    if (data && data.month === currentMonth()) return data;
  } catch (_) {
    /* missing or corrupt file: start fresh */
  }
  return { month: currentMonth(), count: 0 };
}

function writeBraveUsage(usage) {
  fs.mkdirSync(path.dirname(BRAVE_USAGE_FILE), { recursive: true });
  const tmp = `${BRAVE_USAGE_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(usage, null, 2), 'utf8');
  fs.renameSync(tmp, BRAVE_USAGE_FILE);
}

function getBraveUsage() {
  const usage = readBraveUsage();
  return { month: usage.month, used: usage.count, limit: braveMonthlyLimit(), enabled: Boolean(braveKey()) };
}

/** Reserve one Brave request against the monthly cap. Returns false when the cap is reached. */
function reserveBraveRequest() {
  const usage = readBraveUsage();
  if (usage.count >= braveMonthlyLimit()) return false;
  usage.count++;
  writeBraveUsage(usage);
  return true;
}

async function callBrave(query, { freshness = 'month', page = 1 } = {}) {
  const key = braveKey();
  if (!key) throw new Error('Brave: chưa cấu hình BRAVE_API_KEY');

  const offset = Math.max(page, 1) - 1;
  if (offset > BRAVE_MAX_OFFSET) return []; // Brave cannot page deeper than 10 pages

  if (!reserveBraveRequest()) {
    throw new Error(`Brave: đã dùng hết giới hạn ${braveMonthlyLimit()} lượt/tháng (BRAVE_MONTHLY_LIMIT)`);
  }

  const params = new URLSearchParams({ q: query, count: String(BRAVE_MAX_COUNT), offset: String(offset) });
  const cutoff = freshnessCutoff(freshness);
  if (BRAVE_FRESHNESS[freshness]) params.set('freshness', BRAVE_FRESHNESS[freshness]);
  else if (cutoff) params.set('freshness', `${cutoff}to${new Date().toISOString().slice(0, 10)}`);

  const res = await fetch(`${BRAVE_ENDPOINT}?${params.toString()}`, {
    headers: { Accept: 'application/json', 'X-Subscription-Token': key },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });

  if (!res.ok) {
    const txt = await res.text();
    const err = new Error(`Brave ${res.status}: ${txt.slice(0, 140)}`);
    err.status = res.status;
    throw err;
  }

  const data = await res.json();
  return (data.web?.results || [])
    .filter((item) => /^https?:\/\/[a-z0-9.-]+\.[a-z]{2,}/i.test(String(item.url || '')))
    .map((item) => ({
      title: item.title || '',
      url: item.url || '',
      snippet: [item.description, ...(item.extra_snippets || [])].filter(Boolean).join(' '),
      date: item.page_age || null
    }));
}

/* ------------------------------------------------------------------ */
/* Serper.dev provider — Google results over a JSON API (paid credits)  */
/* SERPER_API_KEY in .env; SERPER_MONTHLY_LIMIT caps our own usage.     */
/* ------------------------------------------------------------------ */
const SERPER_USAGE_FILE = path.join(__dirname, '..', 'data', 'serper_usage.json');
const SERPER_KEYS_STATE_FILE = path.join(__dirname, '..', 'data', 'serper_keys_state.json');
/** SERPER_API_KEY may hold several keys: "key1,key2,key3". */
const serperKeys = () => [
  ...new Set(
    String(process.env.SERPER_API_KEY || '')
      .split(/[,;\s]+/)
      .map((k) => k.trim())
      .filter(Boolean)
  )
];
const serperUrl = () => String(process.env.SERPER_URL || 'https://google.serper.dev/search').trim();
const serperMonthlyLimit = () => intEnv('SERPER_MONTHLY_LIMIT', 2500);
const serperNum = () => Math.min(Math.max(intEnv('SERPER_NUM', 10), 10), 100);
const serperCooldownMs = () => intEnv('SERPER_KEY_COOLDOWN_HOURS', 24) * 3600 * 1000;
const serperKeyId = (key) => require('crypto').createHash('sha256').update(key).digest('hex').slice(0, 12);
let serperCursor = 0; // index of the key in use; it stays until that key fails

function readSerperUsage() {
  try {
    const data = JSON.parse(fs.readFileSync(SERPER_USAGE_FILE, 'utf8'));
    if (data && data.month === currentMonth()) return data;
  } catch (_) {
    /* missing or corrupt file: start fresh */
  }
  return { month: currentMonth(), count: 0 };
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

function readSerperKeyState() {
  try {
    return JSON.parse(fs.readFileSync(SERPER_KEYS_STATE_FILE, 'utf8')) || {};
  } catch (_) {
    return {};
  }
}

/** A key parked after "no credits" / "unauthorized" comes back after SERPER_KEY_COOLDOWN_HOURS. */
function serperKeyAvailable(state, key) {
  const e = state[serperKeyId(key)];
  return !e || !e.retryAt || Date.now() >= e.retryAt;
}

function parkSerperKey(key, status, reason) {
  const state = readSerperKeyState();
  state[serperKeyId(key)] = { status, reason: String(reason).slice(0, 140), retryAt: Date.now() + serperCooldownMs(), updatedAt: new Date().toISOString() };
  writeJsonAtomic(SERPER_KEYS_STATE_FILE, state);
}

function clearSerperKey(key) {
  const state = readSerperKeyState();
  const id = serperKeyId(key);
  if (state[id]) {
    delete state[id];
    writeJsonAtomic(SERPER_KEYS_STATE_FILE, state);
  }
}

function getSerperUsage() {
  const usage = readSerperUsage();
  const keys = serperKeys();
  const state = readSerperKeyState();
  const available = keys.filter((k) => serperKeyAvailable(state, k)).length;
  return { month: usage.month, used: usage.count, limit: serperMonthlyLimit(), enabled: keys.length > 0, keys_total: keys.length, keys_available: available };
}

/** Reserve one Serper request against the monthly cap. Returns false when the cap is reached. */
function reserveSerperRequest() {
  const usage = readSerperUsage();
  if (usage.count >= serperMonthlyLimit()) return false;
  usage.count++;
  writeJsonAtomic(SERPER_USAGE_FILE, usage);
  return true;
}

/** 'exhausted' (no credits), 'invalid' (bad key), 'rate' (429, try another key now) or null (not the key's fault). */
function classifySerperError(status, msg) {
  const t = String(msg || '').toLowerCase();
  if (/credit|quota|balance|limit exceeded|payment/.test(t) || status === 402) return 'exhausted';
  if (status === 401 || /unauthori[sz]ed|invalid api key|invalid key|api key/.test(t)) return 'invalid';
  if (status === 403) return 'exhausted';
  if (status === 429) return 'rate';
  return null;
}

const serperKeyTag = (key) => `key#${serperKeyId(key).slice(0, 6)}`;

async function callSerper(query, { freshness = 'month', page = 1 } = {}) {
  const keys = serperKeys();
  if (!keys.length) throw new Error('Serper: chưa cấu hình SERPER_API_KEY');
  if (!reserveSerperRequest()) {
    throw new Error(`Serper: đã dùng hết giới hạn ${serperMonthlyLimit()} lượt/tháng (SERPER_MONTHLY_LIMIT)`);
  }

  // Google honours `after:` exactly (same as the Apify provider)
  const cutoff = freshnessCutoff(freshness);
  const body = {
    q: cutoff ? `${query} after:${cutoff}` : query,
    gl: process.env.SERPER_GL || 'vn',
    num: serperNum(),
    page: Math.max(page, 1)
  };
  if (process.env.SERPER_HL) body.hl = process.env.SERPER_HL;

  // Keep using the current key; when it is out of credit / rejected, park it and move to the next one
  const failures = [];
  let lastStatus = 403;
  const state = readSerperKeyState();
  for (let attempt = 0; attempt < keys.length; attempt++) {
    const idx = (serperCursor + attempt) % keys.length;
    const key = keys[idx];
    if (!serperKeyAvailable(state, key)) continue;

    let res;
    try {
      res = await fetch(serperUrl(), {
        method: 'POST',
        headers: { 'X-API-KEY': key, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      });
    } catch (err) {
      const why =
        err.name === 'TimeoutError'
          ? `quá ${Math.round(REQUEST_TIMEOUT_MS / 1000)}s không phản hồi`
          : `không kết nối được (${err.cause?.code || err.cause?.message || err.message})`;
      throw new Error(`Serper ${why}`);
    }

    if (res.ok) {
      serperCursor = idx;
      if (state[serperKeyId(key)]) clearSerperKey(key);
      const data = await res.json();
      return (data.organic || [])
        .filter((item) => /^https?:\/\/[a-z0-9.-]+\.[a-z]{2,}/i.test(String(item.link || '')))
        .map((item) => ({
          title: item.title || '',
          url: item.link || '',
          snippet: item.snippet || '',
          date: item.date || null
        }));
    }

    let msg = '';
    try {
      const data = await res.json();
      msg = data?.message || data?.error || JSON.stringify(data);
    } catch (_) {
      msg = `HTTP ${res.status}`;
    }
    const kind = classifySerperError(res.status, msg);
    if (!kind) {
      // 400 / 5xx: the request or Serper itself, another key would not help
      const err = new Error(`Serper ${res.status}: ${String(msg).slice(0, 140)}`);
      err.status = res.status;
      throw err;
    }
    if (kind !== 'rate') parkSerperKey(key, kind, msg);
    lastStatus = res.status;
    failures.push(`${serperKeyTag(key)} ${kind}: ${String(msg).slice(0, 80)}`);
  }

  const err = new Error(
    `Serper ${lastStatus}: không còn key dùng được (${failures.join(' | ') || `cả ${keys.length} key đang tạm khoá, thử lại sau`})`
  );
  err.status = lastStatus;
  throw err;
}

/* ------------------------------------------------------------------ */
/* Apify Google Search provider (actor igolaizola/google-search-scraper)
/* Keys come from APIFY_KEYS_FILE (one key per line) and rotate round-robin.
/* A key that runs out of credit is parked for APIFY_KEY_COOLDOWN_HOURS;
/* an invalid key is parked until it is removed from the file.          */
/* ------------------------------------------------------------------ */
const crypto = require('crypto');

const APIFY_ACTOR_ID = process.env.APIFY_ACTOR_ID || 'kJU4EugkmrVcGRoMm';
const APIFY_STATE_FILE = path.join(__dirname, '..', 'data', 'apify_keys_state.json');
const APIFY_TIME_RANGE = { day: 'day', '3days': 'week', week: 'week', month: 'month', '3months': 'year', '6months': 'year', year: 'year' };
const APIFY_PAGE_SIZE = 20; // slice size served per "page" from one actor run

const apifyKeysFile = () =>
  path.resolve(path.join(__dirname, '..'), process.env.APIFY_KEYS_FILE || 'apikeydify.txt');
const apifyMaxItems = () => Math.max(10, parseInt(process.env.APIFY_MAX_ITEMS || '50', 10));
const apifyTimeoutMs = () => parseInt(process.env.APIFY_TIMEOUT_MS || '120000', 10);
const apifyCooldownMs = () => parseFloat(process.env.APIFY_KEY_COOLDOWN_HOURS || '24') * 3600 * 1000;

let apifyCursor = 0;
const apifyRuns = new Map(); // in-flight runs, so parallel pages of one query share a single run

const keyId = (key) => crypto.createHash('sha256').update(key).digest('hex').slice(0, 12);

function readApifyKeys() {
  try {
    return [...new Set(
      fs.readFileSync(apifyKeysFile(), 'utf8')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#'))
    )];
  } catch (_) {
    return [];
  }
}

function readApifyState() {
  try {
    return JSON.parse(fs.readFileSync(APIFY_STATE_FILE, 'utf8')) || {};
  } catch (_) {
    return {};
  }
}

function writeApifyState(state) {
  fs.mkdirSync(path.dirname(APIFY_STATE_FILE), { recursive: true });
  const tmp = `${APIFY_STATE_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmp, APIFY_STATE_FILE);
}

function updateKeyState(key, patch) {
  const state = readApifyState();
  const id = keyId(key);
  state[id] = { ...(state[id] || {}), ...patch, updatedAt: new Date().toISOString() };
  writeApifyState(state);
}

function isKeyAvailable(entry) {
  if (!entry) return true;
  if (entry.status === 'invalid') return false;
  if (entry.status === 'exhausted') return Date.now() >= (entry.retryAt || 0);
  return true;
}

function getApifyStatus() {
  const keys = readApifyKeys();
  const state = readApifyState();
  const available = keys.filter((k) => isKeyAvailable(state[keyId(k)])).length;
  return { total: keys.length, available, exhausted: keys.length - available };
}

/** Classify an Apify error response: 'invalid' | 'exhausted' | 'transient' */
function classifyApifyError(status, body) {
  const t = `${body?.error?.type || ''} ${body?.error?.message || ''}`.toLowerCase();
  if (status === 401 || /token-not-valid|user-or-token-not-found|invalid token/.test(t)) return 'invalid';
  if (status === 402 || /usage|credit|limit-reached|not-enough|payment|insufficient|platform-feature-disabled/.test(t)) {
    return 'exhausted';
  }
  if (status === 403 && !/rate/.test(t)) return 'exhausted';
  return 'transient';
}

async function runApifyActor(query, freshness) {
  const keys = readApifyKeys();
  if (!keys.length) throw new Error(`Apify: không có key trong ${path.basename(apifyKeysFile())}`);

  // Google honours `after:` exactly, so the newest pages come first instead of on page 8-10
  const cutoff = freshnessCutoff(freshness);
  const input = {
    query: cutoff ? `${query} after:${cutoff}` : query,
    maxItems: apifyMaxItems(),
    country: process.env.APIFY_COUNTRY || 'vn',
    language: process.env.APIFY_LANGUAGE || 'vi',
    timeRange: APIFY_TIME_RANGE[freshness] || ''
  };
  const params = new URLSearchParams({ format: 'json', clean: 'true' });
  if (process.env.APIFY_MAX_CHARGE_USD) params.set('maxTotalChargeUsd', process.env.APIFY_MAX_CHARGE_USD);
  const url = `https://api.apify.com/v2/acts/${APIFY_ACTOR_ID}/run-sync-get-dataset-items?${params.toString()}`;

  const errors = [];
  for (let attempt = 0; attempt < keys.length; attempt++) {
    const key = keys[(apifyCursor + attempt) % keys.length];
    if (!isKeyAvailable(readApifyState()[keyId(key)])) continue;

    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(apifyTimeoutMs())
      });
    } catch (err) {
      errors.push(`key#${keyId(key).slice(0, 6)}: ${err.message}`);
      continue;
    }

    if (res.ok) {
      apifyCursor = (apifyCursor + attempt + 1) % keys.length; // round-robin: next call starts at the next key
      updateKeyState(key, { status: 'ok', lastUsedAt: new Date().toISOString() });
      const data = await res.json();
      return (Array.isArray(data) ? data : [])
        .map((item) => ({
          title: item.title || '',
          url: item.url || item.link || '',
          snippet: item.description || item.snippet || item.content || '',
          date: item.date || item.publishedDate || null
        }))
        .filter((item) => /^https?:\/\/[a-z0-9.-]+\.[a-z]{2,}/i.test(item.url));
    }

    let body = null;
    try {
      body = await res.json();
    } catch (_) {
      /* non-JSON error body */
    }
    const kind = classifyApifyError(res.status, body);
    const reason = body?.error?.message || body?.error?.type || `HTTP ${res.status}`;
    if (kind === 'invalid') updateKeyState(key, { status: 'invalid', reason });
    if (kind === 'exhausted') updateKeyState(key, { status: 'exhausted', reason, retryAt: Date.now() + apifyCooldownMs() });
    errors.push(`key#${keyId(key).slice(0, 6)} ${kind}: ${String(reason).slice(0, 100)}`);
  }

  throw new Error(`Apify: không còn key dùng được (${errors.join(' | ') || 'tất cả key đang tạm khoá'})`);
}

async function callApify(query, { freshness = 'month', page = 1 } = {}) {
  const runKey = JSON.stringify({ apify: query, freshness });
  let all = cache.get(runKey);
  if (!all) {
    if (!apifyRuns.has(runKey)) {
      apifyRuns.set(runKey, runApifyActor(query, freshness).finally(() => apifyRuns.delete(runKey)));
    }
    all = await apifyRuns.get(runKey);
    cache.set(runKey, all, Math.max(CACHE_TTL_MS, 60 * 60 * 1000));
  }
  const start = (Math.max(page, 1) - 1) * APIFY_PAGE_SIZE;
  return all.slice(start, start + APIFY_PAGE_SIZE);
}

/* ------------------------------------------------------------------ */
/* DDGS sidecar provider (ddgs-service/app.py, Python `ddgs` library)   */
/* Free metasearch over DuckDuckGo, Brave, Mojeek, Yahoo, Startpage...  */
/* ------------------------------------------------------------------ */
const DEFAULT_DDGS_URL = 'http://127.0.0.1:8899';
const DDGS_TIMELIMIT = { day: 'd', '3days': 'w', week: 'w', month: 'm', '3months': 'y', '6months': 'y', year: 'y' };
const ddgsUrl = () => String(process.env.DDGS_URL || DEFAULT_DDGS_URL).trim().replace(/\/+$/, '');
const ddgsEnabled = () => String(process.env.DDGS_ENABLED || 'true').trim().toLowerCase() !== 'false';
// ddgs queries several engines per request, so it gets more time than a single engine
const ddgsTimeoutMs = () => parseInt(process.env.DDGS_TIMEOUT_MS || '30000', 10);

async function callDdgs(query, { freshness = 'month', num = 25, page = 1 } = {}) {
  const baseUrl = ddgsUrl();
  const params = new URLSearchParams({
    q: query,
    page: String(Math.max(page, 1)),
    max_results: String(Math.min(Math.max(num, 10), 50))
  });
  if (DDGS_TIMELIMIT[freshness]) params.set('timelimit', DDGS_TIMELIMIT[freshness]);
  if (process.env.DDGS_BACKENDS) params.set('backend', process.env.DDGS_BACKENDS);
  if (process.env.DDGS_REGION) params.set('region', process.env.DDGS_REGION);

  let res;
  try {
    res = await fetch(`${baseUrl}/search?${params.toString()}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(ddgsTimeoutMs())
    });
  } catch (err) {
    const why =
      err.name === 'TimeoutError'
        ? `quá ${Math.round(ddgsTimeoutMs() / 1000)}s không phản hồi`
        : `không kết nối được (${err.cause?.code || err.cause?.message || err.message})`;
    throw new Error(
      `DDGS ${baseUrl} ${why} — kiểm tra ddgs-service đã chạy chưa (docker compose up -d ddgs hoặc pm2 start ecosystem.config.js)`
    );
  }

  let data = null;
  try {
    data = await res.json();
  } catch (_) {
    /* non-JSON body */
  }
  if (!res.ok) {
    const err = new Error(`DDGS ${res.status}: ${String(data?.error || 'lỗi không rõ').slice(0, 140)}`);
    err.status = res.status;
    throw err;
  }

  return (data?.results || [])
    .filter((item) => /^https?:\/\/[a-z0-9.-]+\.[a-z]{2,}/i.test(String(item.url || '')))
    .map((item) => ({
      title: item.title || '',
      url: item.url || '',
      snippet: item.snippet || '',
      date: item.date || null
    }));
}

/* ------------------------------------------------------------------ */
/* Provider routing                                                     */
/* SEARCH_PROVIDER = auto | searxng | ddgs | serper | brave | apify     */
/* auto: SearXNG first, then DDGS (free; skip with DDGS_ENABLED=false), */
/*       then Serper (when SERPER_API_KEY is set), then each provider   */
/*       in SEARCH_FALLBACK_ORDER (default "apify,brave"), while        */
/*       results < BRAVE_FALLBACK_MIN_RESULTS. Listing "ddgs" or        */
/*       "serper" in SEARCH_FALLBACK_ORDER sets its position instead.   */
/* ------------------------------------------------------------------ */
const PROVIDERS = {
  searxng: { enabled: () => true, call: (q, o) => throttles.searxng(() => callSearXNG(q, o)) },
  ddgs: { enabled: () => ddgsEnabled(), call: (q, o) => throttles.ddgs(() => callDdgs(q, o)) },
  serper: { enabled: () => serperKeys().length > 0, call: (q, o) => callSerper(q, o) },
  apify: { enabled: () => readApifyKeys().length > 0, call: (q, o) => callApify(q, o) },
  brave: { enabled: () => Boolean(braveKey()), call: (q, o) => callBrave(q, o) }
};

function providerChain() {
  const mode = searchProvider();
  if (mode !== 'auto') return [mode];
  const order = String(process.env.SEARCH_FALLBACK_ORDER || 'apify,brave')
    .split(',')
    .map((p) => p.trim().toLowerCase())
    .filter((p) => PROVIDERS[p] && p !== 'searxng');
  // DDGS is free, so it goes before the paid providers unless SEARCH_FALLBACK_ORDER places it
  const free = ddgsEnabled() && !order.includes('ddgs') ? ['ddgs'] : [];
  // Serper (Google, cheap per query) comes before Apify/Brave unless SEARCH_FALLBACK_ORDER places it
  const serper = serperKeys().length && !order.includes('serper') ? ['serper'] : [];
  return ['searxng', ...free, ...serper, ...new Set(order)];
}

/** Provider setup for GET /api/cv/providers — never includes keys. */
function getProvidersInfo() {
  const status = getProviderStatus();
  const chain = providerChain();
  return {
    mode: searchProvider(),
    chain: chain.filter((n) => PROVIDERS[n] && PROVIDERS[n].enabled()),
    chain_label: providerChainLabel(),
    fallback_min_results: fallbackMinResults(),
    providers: Object.fromEntries(
      Object.keys(PROVIDER_LABELS).map((name) => [
        name,
        { label: PROVIDER_LABELS[name], enabled: Boolean(PROVIDERS[name] && PROVIDERS[name].enabled()), in_chain: chain.includes(name), ...status[name] }
      ])
    ),
    usage: {
      serper: getSerperUsage(),
      brave: getBraveUsage(),
      apify: getApifyStatus()
    },
    anti_blocking: {
      concurrency: scrapeConcurrency(),
      delay_ms: [delayMinMs(), delayMaxMs()],
      block_cooldown_min: Math.round(blockCooldownMs() / 60000),
      cache_ttl_hours: Math.round((CACHE_TTL_MS / 3600000) * 10) / 10
    }
  };
}

/** Human-readable provider chain for logs: "Serper", or "SearXNG → DDGS → Serper" in auto mode. */
function providerChainLabel() {
  return providerChain()
    .filter((name) => PROVIDERS[name] && PROVIDERS[name].enabled())
    .map((name) => PROVIDER_LABELS[name] || name)
    .join(' → ') || PROVIDER_LABELS[searchProvider()] || searchProvider();
}

async function searchWithProviders(query, { freshness, num, page }) {
  const chain = providerChain();
  const minResults = fallbackMinResults();
  const seen = new Set();
  const merged = [];
  const used = [];
  const errors = [];

  for (const name of chain) {
    if (chain.length > 1 && merged.length >= minResults) break;
    const provider = PROVIDERS[name];
    if (!provider.enabled()) {
      if (chain.length === 1) throw new Error(`${name}: chưa cấu hình key`);
      continue;
    }
    const paused = breakerOpen(name);
    if (paused) {
      errors.push(pausedMessage(name, paused));
      continue;
    }
    try {
      const items = await resolveRedirects(await provider.call(query, { freshness, num, page }));
      recordSuccess(name);
      used.push(name);
      for (const item of items) {
        const norm = normalizeUrlForDedup(item.url);
        if (norm && seen.has(norm)) continue;
        if (norm) seen.add(norm);
        merged.push(item);
      }
    } catch (err) {
      recordFailure(name, err);
      errors.push(err.message);
    }
  }

  if (!merged.length && errors.length) throw new Error(errors.join(' | '));
  return { items: merged, provider: used.join('+') || chain[0], warning: errors.join(' | ') || undefined };
}

async function executeXraySearch({
  keyword,
  location = '',
  platforms = SUPPORTED_PLATFORMS,
  freshness = 'month',
  limitPerPlatform = 25,
  page = 1,
  skills = [],
  level = '',
  exclude = [],
  mode = 'broad',
  hasContact = false,
  nocache = false
}) {
  const uniquePlatforms = [...new Set(platforms.filter(Boolean))];
  const queriesUsed = {};
  const providerStats = { searxng: 0, ddgs: 0, serper: 0, apify: 0, brave: 0 };
  const warnings = [];
  let cachedCount = 0;

  const settled = await Promise.all(
    uniquePlatforms.map(async (platform) => {
      const query = buildXrayQuery({ keyword, location, platform, skills, level, exclude, mode, hasContact });
      queriesUsed[platform] = query;

      const cacheKey = JSON.stringify({ q: query, freshness, num: limitPerPlatform, page });
      if (!nocache) {
        const hit = cache.get(cacheKey);
        if (hit) {
          cachedCount++;
          return hit.map((item) => ({ ...item, platform }));
        }
      }

      try {
        const { items, provider, warning } = await searchWithProviders(query, { freshness, num: limitPerPlatform, page });
        for (const name of provider.split('+')) {
          if (name in providerStats) providerStats[name]++;
        }
        if (warning) warnings.push(warning);
        // Only cache non-empty results so temporary engine rate-limits never poison the cache
        if (items.length >= 2) {
          cache.set(cacheKey, items, CACHE_TTL_MS);
        }
        return items.map((item) => ({ ...item, platform }));
      } catch (err) {
        return [{ error: err.message, platform }];
      }
    })
  );

  const seenUrls = new Set();
  const allRaw = [];
  let tooOld = 0;
  for (const group of settled) {
    for (const item of group) {
      if (item.error) {
        allRaw.push(item);
        continue;
      }
      const normUrl = normalizeUrlForDedup(item.url);
      if (normUrl && seenUrls.has(normUrl)) continue;
      if (normUrl) seenUrls.add(normUrl);
      if (!isWithinFreshness(item, freshness)) {
        tooOld++;
        continue;
      }
      allRaw.push(item);
    }
  }

  return {
    engine: 'xray-v2-searxng',
    cached: cachedCount > 0 && cachedCount === uniquePlatforms.length,
    cached_platforms: cachedCount,
    queriesUsed,
    providers: providerStats,
    warnings: [...new Set(warnings)],
    brave_usage: getBraveUsage(),
    serper_usage: getSerperUsage(),
    apify_keys: getApifyStatus(),
    too_old: tooOld,
    items: allRaw
  };
}

module.exports = {
  getProvidersInfo,
  isGoogleRedirect,
  normalizeUrlForDedup,
  resolveRedirects,
  getProviderStatus,
  providerChainLabel,
  getBraveUsage,
  getSerperUsage,
  getApifyStatus,
  SUPPORTED_PLATFORMS,
  FRESHNESS_MAP,
  NON_PERSONAL_SITES,
  isPersonalPageUrl,
  freshnessCutoff,
  DEFAULT_SEARXNG_URL,
  DEFAULT_DDGS_URL,
  buildXrayQuery,
  executeXraySearch,
  stripAccents
};
