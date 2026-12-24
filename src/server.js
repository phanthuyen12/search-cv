require('dotenv').config();
const path = require('path');
const express = require('express');
const cors = require('cors');
const swaggerUi = require('swagger-ui-express');
const swaggerSpec = require('./swagger');
const {
  executeXraySearch,
  buildXrayQuery,
  SUPPORTED_PLATFORMS,
  DEFAULT_SEARXNG_URL,
  DEFAULT_DDGS_URL,
  isPersonalPageUrl,
  getProviderStatus,
  providerChainLabel,
  isGoogleRedirect,
  normalizeUrlForDedup,
  getProvidersInfo,
  FRESHNESS_MAP
} = require('./xray');

// Pages scanned per request before stopping; the UI's "Tìm thêm" button continues from next_cursor.
// 3 pages per call keeps one search from firing dozens of engine queries; "Tìm thêm" continues
const DEFAULT_MAX_PAGES = parseInt(process.env.SEARCH_MAX_PAGES || '3', 10);

/**
 * Search strategies in order. The chosen time window is kept for every variant so recent results
 * come first; only the last strategy drops it ("all_time"), once everything recent is used up.
 */
function buildStrategies({ keyword, location, freshness, platforms }) {
  const list = [
    { label: 'exact', kw: keyword, loc: location, fresh: freshness },
    { label: 'developer', kw: `${keyword} developer`, loc: location, fresh: freshness },
    { label: 'engineer', kw: `${keyword} engineer`, loc: location, fresh: freshness }
  ];
  if (location && location.toLowerCase() !== 'vietnam') {
    list.push({ label: 'vietnam_wide', kw: keyword, loc: 'Vietnam', fresh: freshness });
  }
  list.push({ label: 'global', kw: keyword, loc: '', fresh: freshness });
  if (freshness !== 'any') {
    list.push({ label: 'all_time', kw: keyword, loc: location, fresh: 'any' });
  }
  return list.map((st) => ({ ...st, plats: platforms }));
}

/** cursor "strategyIndex:page" -> { si, page } */
function parseCursor(raw, fallbackPage = 1) {
  const m = String(raw || '').match(/^(\d+):(\d+)$/);
  if (!m) return { si: 0, page: fallbackPage };
  return { si: parseInt(m[1], 10), page: Math.max(1, parseInt(m[2], 10)) };
}

const { analyzeCandidate } = require('./analyzer');
const { verifyCandidates } = require('./verifier');

// Open every result link before returning it (?verify=false or VERIFY_LINKS=false to skip)
const verifyEnabled = (req) => req.query.verify !== 'false' && process.env.VERIFY_LINKS !== 'false';

/** How many candidates to queue for verification: some fail, so take a few more than needed. */
const pendingCap = (needed, verify) => (verify ? needed * 2 + 4 : needed);

/** Why a result was left out: key -> label shown in the log (and `filter_reasons` in responses). */
const REJECT_LABELS = {
  wrong_source: 'sai nguồn',
  not_cv: 'file không phải CV',
  organization: 'trang công ty/tổ chức',
  not_person: 'không phải ứng viên (bài viết/quảng cáo/tài liệu)',
  no_keyword: 'không khớp từ khoá',
  hr: 'bài HR tuyển dụng',
  hired: 'đã có việc',
  level: 'sai cấp bậc',
  no_contact: 'thiếu Email/SĐT',
  no_pdf: 'không có file PDF',
  low_score: 'dưới điểm tối thiểu',
  // link verification verdicts (verifier.js DROP_STATUSES)
  dead: 'link chết',
  restricted: 'Drive khoá quyền',
  mismatch: 'sai nội dung'
};

function countReason(reasons, key, n = 1) {
  reasons[key] = (reasons[key] || 0) + n;
}

/** "thiếu Email/SĐT 10, file không phải CV 4" — largest first. */
function formatReasons(reasons) {
  return Object.entries(reasons)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${REJECT_LABELS[k] || k} ${n}`)
    .join(', ');
}
const store = require('./store');
const keyStore = require('./keyStore');
const jobStore = require('./jobStore');
const cache = require('./cache');
const auth = require('./auth');
const { requestLogger } = require('./requestLogger');

const app = express();
// Trust X-Forwarded-* only from a reverse proxy on this machine (nginx / Cloudflare tunnel)
app.set('trust proxy', 'loopback');
app.use(cors());
// Log calls to /api/* (REQUEST_LOG=true in .env). Registered before express.json so calls with
// malformed JSON are logged too; the body is read when the response finishes, after parsing.
app.use(requestLogger);
app.use(express.json({ limit: '5mb' }));
// Malformed / oversized JSON body -> clear JSON error (instead of Express's HTML page)
app.use((err, _req, res, next) => {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ ok: false, error: `Body không phải JSON hợp lệ: ${err.message}` });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ ok: false, error: 'Body quá lớn (tối đa 5mb)' });
  }
  next(err);
});

// ==================== AUTH (Hub login) ====================
app.post('/api/auth/login', (req, res) => {
  const { username = '', password = '' } = req.body || {};
  const result = auth.checkLogin(req, String(username), String(password));
  if (!result.ok) return res.status(result.status).json({ ok: false, error: result.error });
  auth.setSessionCookie(req, res, String(username));
  res.json({ ok: true });
});

app.post('/api/auth/logout', (req, res) => {
  auth.clearSessionCookie(req, res);
  res.json({ ok: true });
});

app.get('/api/auth/me', (req, res) => {
  const session = auth.getSession(req);
  res.json({ ok: true, logged_in: Boolean(session), username: session?.u || null });
});

// Everything outside /api/ (Web Hub UI, Swagger) requires login, except the login page itself
const PUBLIC_PATHS = new Set(['/login.html', '/style.css', '/favicon.ico']);
app.use((req, res, next) => {
  if (req.path.startsWith('/api/') || PUBLIC_PATHS.has(req.path)) return next();
  return auth.requireSessionPage(req, res, next);
});

// Serve Web Hub UI
app.use(express.static(path.join(__dirname, '..', 'public')));

// Swagger / OpenAPI Documentation
app.get('/api-docs.json', (_req, res) => res.json(swaggerSpec));
app.use(
  '/api-docs',
  swaggerUi.serve,
  swaggerUi.setup(swaggerSpec, {
    customSiteTitle: 'CV Search API — X-Ray v2 Swagger Docs',
    swaggerOptions: {
      persistAuthorization: true,
      displayRequestDuration: true
    }
  })
);

// Middleware: Protect /api/cv/* — logged-in Hub session, or a real Client API Key
// (header x-api-key or ?api_key=...). There is no "open" mode: with no keys created, only the Hub can call.
function requireClientApiKey(req, res, next) {
  if (auth.getSession(req)) return next();
  const apiKey = req.headers['x-api-key'] || req.query.api_key || '';
  const check = apiKey ? keyStore.validateClientKey(String(apiKey)) : { valid: false };
  if (!check.valid || !check.client) {
    return res.status(401).json({
      ok: false,
      error: 'Unauthorized: Thiếu hoặc sai x-api-key. Hãy tạo Client API Key trên Hub.'
    });
  }
  req.clientName = check.client.name; // shown in the request log
  next();
}

function parseList(val) {
  return String(val || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function clampInt(val, fallback, min, max) {
  const n = parseInt(String(val ?? ''), 10);
  if (Number.isNaN(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

function matchesPlatformUrl(platform, url) {
  const u = String(url || '').toLowerCase();
  if (!u) return false;
  // Unresolved google.com/goto link: the query itself (filetype:pdf / site:drive.google.com) fixed the source
  if (isGoogleRedirect(u)) return platform === 'pdf' || platform === 'gdrive';
  switch (platform) {
    case 'linkedin':
      return u.includes('linkedin.com/posts/') || u.includes('linkedin.com/feed/update/') || u.includes('linkedin.com/pulse/');
    case 'linkedin_profile':
      return u.includes('linkedin.com/in/');
    case 'facebook':
      return u.includes('facebook.com/') && (u.includes('/posts/') || u.includes('/permalink/') || u.includes('/p/') || u.includes('story_fbid'));
    case 'github':
      // A person's profile or repo, not orgs/topics/followers/search pages
      return (
        u.includes('github.com/') &&
        !/\/(issues|pull|discussions|blob|tree)\//i.test(u) &&
        !/github\.com\/(orgs|topics|collections|sponsors|marketplace|search|features|enterprise|about|events|apps)(\/|$|\?)/i.test(u) &&
        !/\/(followers|following|stargazers|network|members|people)(\/|$|\?)/i.test(u)
      );
    case 'gdrive':
      return u.includes('drive.google.com/file/');
    case 'pdf':
      return /\.pdf(\?|$)/i.test(u) || /[?&](cv|resume)=pdf/i.test(u);
    case 'portfolio':
    case 'personal_web':
      return isPersonalPageUrl(url);
    default:
      return true;
  }
}

// Company / organisation names in a GitHub or portfolio title
const ORG_TITLE_RX =
  /\b(co\.?,? ?ltd|company|corp(oration)?|jsc|inc\.?|engineering|technologies|technology|solutions|software|university|đại học|college|school|academy|official|community|foundation|group|agency|studio|consulting|services)\b|^github · /i;

/** Platform URL rules plus content rules that need the analyzed candidate. Returns a REJECT_LABELS key or null. */
function sourceRejectReason(c) {
  if (!matchesPlatformUrl(c.platform, c.url)) return 'wrong_source';
  if ((c.platform === 'pdf' || c.platform === 'gdrive') && c.is_cv_document === false) return 'not_cv';
  if (
    (c.platform === 'github' || c.platform === 'portfolio' || c.platform === 'linkedin_profile') &&
    !c.candidate_name &&
    ORG_TITLE_RX.test(c.title || '')
  ) {
    return 'organization';
  }
  if (c.is_non_candidate) return 'not_person';
  return null;
}

/**
 * First filter an analyzed candidate fails, or null to keep it. 'duplicate' (only_new) is reported
 * separately as skipped_duplicates; every other key counts as filtered_out.
 */
function rejectReason(c, f) {
  const source = sourceRejectReason(c);
  if (source) return source;
  if (c.keyword_matched === false || (c.score_breakdown?.relevance || 0) === 0) return 'no_keyword';
  if (f.hideHR && c.is_likely_hr) return 'hr';
  if (f.hideHired && c.is_likely_hired) return 'hired';
  if (f.level && f.level !== 'any' && f.level !== 'all' && c.seniority !== f.level) return 'level';
  if (f.hasContactOnly && !c.has_contact) return 'no_contact';
  if (f.hasPdfOnly && !c.has_pdf) return 'no_pdf';
  if (f.onlyNew && !c.is_new) return 'duplicate';
  if (c.active_score < f.minScore) return 'low_score';
  return null;
}

function buildFacets(candidates) {
  const platforms = {};
  const seniority = {};
  let withContact = 0;
  let withPdf = 0;

  for (const c of candidates) {
    platforms[c.platform] = (platforms[c.platform] || 0) + 1;
    const lvl = c.seniority || 'unknown';
    seniority[lvl] = (seniority[lvl] || 0) + 1;
    if (c.has_contact) withContact++;
    if (c.has_pdf) withPdf++;
  }

  return { platforms, seniority, with_contact: withContact, with_pdf: withPdf };
}

// ==================== HEALTH ====================
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'cv-search-api-xray-v2',
    version: '2.0.0',
    engine: 'xray-v2-searxng',
    searxng_url: process.env.SEARXNG_URL || DEFAULT_SEARXNG_URL,
    ddgs_url: process.env.DDGS_ENABLED === 'false' ? null : process.env.DDGS_URL || DEFAULT_DDGS_URL,
    supported_platforms: SUPPORTED_PLATFORMS,
    // providers paused after CAPTCHA / 429 (circuit breaker), with the time they come back
    providers: getProviderStatus(),
    client_keys_count: keyStore.listClientKeys().length,
    cache: cache.stats()
  });
});

// ==================== PROVIDERS & OPTIONS ====================
// Which search sources are on / paused and how much quota is left (keys are never returned)
app.get('/api/cv/providers', requireClientApiKey, (_req, res) => {
  res.json({ ok: true, ...getProvidersInfo() });
});

const PLATFORM_LABELS = {
  linkedin: 'LinkedIn Post',
  linkedin_profile: 'LinkedIn Profile',
  facebook: 'Facebook',
  github: 'GitHub',
  pdf: 'PDF CV',
  gdrive: 'Google Drive CV',
  portfolio: 'Portfolio',
  personal_web: 'Website cá nhân'
};

// Valid values for the search parameters, for building a search form
app.get('/api/cv/options', requireClientApiKey, (_req, res) => {
  res.json({
    ok: true,
    platforms: SUPPORTED_PLATFORMS.map((key) => ({ key, label: PLATFORM_LABELS[key] || key })),
    levels: ['intern', 'fresher', 'junior', 'middle', 'senior', 'lead'],
    freshness: [...new Set(['any', ...Object.keys(FRESHNESS_MAP)])],
    sort: ['score', 'relevance', 'freshness', 'experience'],
    saved_sort: ['score', 'newest', 'experience'],
    modes: ['broad', 'active'],
    pipeline_statuses: ['new', 'contacted', 'interview', 'hired', 'rejected'],
    filter_reasons: REJECT_LABELS,
    limits: { limit_max: 10000, max_pages_default: DEFAULT_MAX_PAGES, max_pages_max: 50, saved_limit_max: 500 }
  });
});

// ==================== CV SEARCH (X-RAY v2) ====================
app.get('/api/cv/preview-query', requireClientApiKey, (req, res) => {
  const {
    q = 'React',
    location = 'Ho Chi Minh',
    platforms = SUPPORTED_PLATFORMS.join(','),
    skills = '',
    level = '',
    exclude = '',
    mode = 'broad'
  } = req.query;

  const list = parseList(platforms);
  const queries = {};
  for (const p of list) {
    queries[p] = buildXrayQuery({
      keyword: String(q),
      location: String(location),
      platform: p,
      skills: parseList(skills),
      level: String(level),
      exclude: parseList(exclude),
      mode: String(mode)
    });
  }
  res.json({ ok: true, keyword: q, location, skills: parseList(skills), level, mode, queries });
});

app.get('/api/cv/search', requireClientApiKey, async (req, res) => {
  const startedAt = Date.now();
  try {
    const keyword = String(req.query.q || '').trim();
    if (!keyword) {
      return res.status(400).json({ ok: false, error: 'Thiếu tham số ?q= (ví dụ: ?q=React)' });
    }

    const location = String(req.query.location || '').trim();
    const platforms = parseList(req.query.platforms || SUPPORTED_PLATFORMS.join(','));
    if (platforms.length === 0) {
      return res.status(400).json({ ok: false, error: 'Tham số platforms không hợp lệ.' });
    }

    const skills = parseList(req.query.skills);
    const level = String(req.query.level || '').trim().toLowerCase();
    const exclude = parseList(req.query.exclude);
    const mode = String(req.query.mode || 'broad').trim().toLowerCase() === 'active' ? 'active' : 'broad';
    const freshness = String(req.query.freshness || 'any').trim();
    const minScore = clampInt(req.query.min_score, 0, 0, 100);
    const targetLimit = clampInt(req.query.limit, 20, 1, 10000);
    const startPage = clampInt(req.query.page, 1, 1, 1000);
    const sortBy = String(req.query.sort || 'score').trim().toLowerCase();
    const hideHR = req.query.hide_hr !== 'false';
    const hideHired = req.query.hide_hired !== 'false';
    const hasContactOnly = req.query.has_contact === 'true';
    const hasPdfOnly = req.query.has_pdf === 'true';
    const onlyNew = req.query.only_new === 'true';
    const autoSave = req.query.save === 'true';
    const nocache = req.query.nocache === 'true';
    const verifyLinks = verifyEnabled(req);
    const verifyCtx = { keyword, skills };
    const filters = { hideHR, hideHired, level, hasContactOnly, hasPdfOnly, onlyNew, minScore };
    let deadLinks = 0;

    // When has_pdf=true, prioritize PDF & Google Drive CV sources if user selected all platforms
    const effectivePlatforms =
      hasPdfOnly && platforms.length > 2 ? ['pdf', 'gdrive'] : platforms;

    const seenIndex = store.getSeenIndex();
    const collectedUrls = new Set();
    const collected = [];
    const allErrors = [];
    let queriesUsed = {};
    let skippedDuplicates = 0;
    let filteredOut = 0;
    const filterReasons = {};
    let cachedRounds = 0;
    let roundsRun = 0;
    let autoRelaxedFreshness = false;

    // Progressive strategies: pages 1, 2, 3... of each query, then the next strategy, until `limit`
    // is reached or `max_pages` pages were scanned. `next_cursor` lets the caller continue later.
    const strategies = buildStrategies({ keyword, location, freshness, platforms: effectivePlatforms });
    const maxPages = clampInt(req.query.max_pages, DEFAULT_MAX_PAGES, 1, 50);
    const cursor = parseCursor(req.query.cursor, startPage);

    let maxPageReached = cursor.page;
    const strategiesUsed = [];
    let si = cursor.si;
    let currentPage = cursor.page;
    let pagesUsed = 0;
    let nextCursor = null;

    outer: while (si < strategies.length) {
      const strat = strategies[si];
      if (strat.label === 'all_time') autoRelaxedFreshness = true;
      strategiesUsed.push(strat.label);
      let emptyStreak = 0;

      while (true) {
        if (collected.length >= targetLimit || pagesUsed >= maxPages) {
          nextCursor = `${si}:${currentPage}`;
          break outer;
        }
        pagesUsed++;
        roundsRun++;
        if (currentPage > maxPageReached) maxPageReached = currentPage;

        const raw = await executeXraySearch({
          keyword: strat.kw,
          location: strat.loc,
          platforms: strat.plats,
          freshness: strat.fresh,
          limitPerPlatform: 15,
          page: currentPage,
          skills,
          level,
          exclude,
          mode,
          hasContact: hasContactOnly,
          nocache
        });

        if (roundsRun === 1) queriesUsed = raw.queriesUsed;
        if (raw.cached) cachedRounds++;

        const roundErrors = raw.items.filter((i) => i.error);
        if (roundErrors.length) allErrors.push(...roundErrors);

        let addedThisRound = 0;
        const pending = [];
        const needed = targetLimit - collected.length;
        const validRaw = raw.items.filter((i) => !i.error && i.url);

        for (const item of validRaw) {
          if (pending.length >= pendingCap(needed, verifyLinks)) break;
          const normUrl = normalizeUrlForDedup(item.url);
          if (!normUrl || collectedUrls.has(normUrl)) continue;
          collectedUrls.add(normUrl);

          const c = analyzeCandidate(item, { keyword, skills, level, location });
          c.is_new = !store.isDuplicate(c, seenIndex);

          const reason = rejectReason(c, filters);
          if (reason === 'duplicate') {
            skippedDuplicates++;
            continue;
          }
          if (reason) {
            filteredOut++;
            countReason(filterReasons, reason);
            continue;
          }

          pending.push(c);
        }

        const { kept, dropped } = verifyLinks
          ? await verifyCandidates(pending, verifyCtx, needed)
          : { kept: pending.slice(0, needed), dropped: [] };
        filteredOut += dropped.length;
        for (const d of dropped) countReason(filterReasons, d.link_check?.status || 'dead');
        deadLinks += dropped.length;
        collected.push(...kept);
        addedThisRound += kept.length;

        if (addedThisRound === 0) {
          emptyStreak++;
          if (emptyStreak >= 2) break;
        } else {
          emptyStreak = 0;
        }

        currentPage++;
        // Gentle pacing when live-querying SearXNG to avoid triggering upstream rate-limits
        if (!raw.cached && collected.length < targetLimit && pagesUsed < maxPages) {
          await new Promise((r) => setTimeout(r, 700));
        }
      }
      si++;
      currentPage = 1;
    }

    if (sortBy === 'relevance') {
      collected.sort((a, b) => (b.score_breakdown?.relevance || 0) - (a.score_breakdown?.relevance || 0) || b.active_score - a.active_score);
    } else if (sortBy === 'freshness') {
      collected.sort((a, b) => (b.score_breakdown?.freshness || 0) - (a.score_breakdown?.freshness || 0) || b.active_score - a.active_score);
    } else if (sortBy === 'experience') {
      collected.sort((a, b) => (b.experience_years ?? -1) - (a.experience_years ?? -1) || b.active_score - a.active_score);
    } else {
      collected.sort((a, b) => b.active_score - a.active_score);
    }

    const finalResults = collected.slice(0, targetLimit);

    let savedStats = null;
    if (autoSave && finalResults.length > 0) {
      savedStats = store.upsertMany(finalResults);
    }

    res.json({
      ok: true,
      took_ms: Date.now() - startedAt,
      engine: 'xray-v2-searxng',
      cached: cachedRounds > 0 && cachedRounds === roundsRun,
      requested_limit: targetLimit,
      rounds_run: roundsRun,
      pages_scanned: `${pagesUsed} trang (${strategiesUsed.join(' → ')})`,
      next_cursor: nextCursor,
      has_more: Boolean(nextCursor),
      freshness: autoRelaxedFreshness ? 'any' : freshness,
      auto_relaxed_freshness: autoRelaxedFreshness,
      mode,
      only_new: onlyNew,
      skipped_duplicates: skippedDuplicates,
      filtered_out: filteredOut,
      filter_reasons: filterReasons,
      dead_links: deadLinks,
      links_verified: verifyLinks,
      total: finalResults.length,
      facets: buildFacets(finalResults),
      queries: queriesUsed,
      saved: savedStats,
      errors: allErrors.length ? allErrors.slice(0, 5) : undefined,
      results: finalResults
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message, took_ms: Date.now() - startedAt });
  }
});

app.get('/api/cv/search-stream', requireClientApiKey, async (req, res) => {
  const startedAt = Date.now();
  const keyword = String(req.query.q || '').trim();
  if (!keyword) {
    return res.status(400).json({ ok: false, error: 'Thiếu tham số ?q= (ví dụ: ?q=React)' });
  }

  const location = String(req.query.location || '').trim();
  const platforms = parseList(req.query.platforms || SUPPORTED_PLATFORMS.join(','));
  if (platforms.length === 0) {
    return res.status(400).json({ ok: false, error: 'Tham số platforms không hợp lệ.' });
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  let aborted = false;
  req.on('close', () => {
    aborted = true;
  });

  const sendEvent = (event, data) => {
    if (aborted || res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    const skills = parseList(req.query.skills);
    const level = String(req.query.level || '').trim().toLowerCase();
    const exclude = parseList(req.query.exclude);
    const mode = String(req.query.mode || 'broad').trim().toLowerCase() === 'active' ? 'active' : 'broad';
    const freshness = String(req.query.freshness || 'any').trim();
    const minScore = clampInt(req.query.min_score, 0, 0, 100);
    const targetLimit = clampInt(req.query.limit, 20, 1, 10000);
    const sortBy = String(req.query.sort || 'score').trim().toLowerCase();
    const hideHR = req.query.hide_hr !== 'false';
    const hideHired = req.query.hide_hired !== 'false';
    const hasContactOnly = req.query.has_contact === 'true';
    const hasPdfOnly = req.query.has_pdf === 'true';
    const onlyNew = req.query.only_new === 'true';
    const autoSave = req.query.save === 'true';
    const nocache = req.query.nocache === 'true';
    const verifyLinks = verifyEnabled(req);
    const verifyCtx = { keyword, skills };
    const filters = { hideHR, hideHired, level, hasContactOnly, hasPdfOnly, onlyNew, minScore };
    let deadLinks = 0;

    const effectivePlatforms = hasPdfOnly && platforms.length > 2 ? ['pdf', 'gdrive'] : platforms;

    const seenIndex = store.getSeenIndex();
    const collectedUrls = new Set();
    const collected = [];
    let skippedDuplicates = 0;
    let filteredOut = 0;
    const filterReasons = {};
    let roundsRun = 0;

    const strategies = buildStrategies({ keyword, location, freshness, platforms: effectivePlatforms });
    const maxPages = clampInt(req.query.max_pages, DEFAULT_MAX_PAGES, 1, 50);
    const cursor = parseCursor(req.query.cursor);

    sendEvent('log', {
      message: `${cursor.si || cursor.page > 1 ? 'Tìm thêm' : 'Bắt đầu quét'} "${keyword}"${location ? ` · ${location}` : ''} · Mục tiêu: ${targetLimit} CV · Tối đa ${maxPages} trang · Thời gian: ${freshness} · Nguồn: ${effectivePlatforms.join(', ')}`
    });

    let si = cursor.si;
    let currentPage = cursor.page;
    let pagesUsed = 0;
    let nextCursor = null;

    outer: while (!aborted && si < strategies.length) {
      const strat = strategies[si];
      if (strat.label === 'all_time') {
        sendEvent('log', { message: 'Đã hết kết quả trong khoảng thời gian đã chọn — mở rộng sang mọi thời điểm.' });
      }
      let emptyStreak = 0;

      while (!aborted) {
        if (collected.length >= targetLimit || pagesUsed >= maxPages) {
          nextCursor = `${si}:${currentPage}`;
          break outer;
        }
        pagesUsed++;
        roundsRun++;
        sendEvent('log', {
          message: `Vòng ${roundsRun} [${strat.label}] · Trang ${currentPage} — đang truy vấn ${providerChainLabel()}...`
        });

        const raw = await executeXraySearch({
          keyword: strat.kw,
          location: strat.loc,
          platforms: strat.plats,
          freshness: strat.fresh,
          limitPerPlatform: 15,
          page: currentPage,
          skills,
          level,
          exclude,
          mode,
          hasContact: hasContactOnly,
          nocache
        });

        if (aborted) break;

        const pending = [];
        const needed = targetLimit - collected.length;
        let roundFiltered = 0;
        let roundDupes = 0;
        const roundReasons = {};
        const validRaw = raw.items.filter((i) => !i.error && i.url);

        for (const item of validRaw) {
          if (pending.length >= pendingCap(needed, verifyLinks)) break;
          const normUrl = normalizeUrlForDedup(item.url);
          if (!normUrl || collectedUrls.has(normUrl)) continue;
          collectedUrls.add(normUrl);

          const c = analyzeCandidate(item, { keyword, skills, level, location });
          c.is_new = !store.isDuplicate(c, seenIndex);

          const reason = rejectReason(c, filters);
          if (reason === 'duplicate') {
            skippedDuplicates++;
            roundDupes++;
            continue;
          }
          if (reason) {
            filteredOut++;
            roundFiltered++;
            countReason(roundReasons, reason);
            countReason(filterReasons, reason);
            continue;
          }

          pending.push(c);
        }

        if (verifyLinks && pending.length) {
          sendEvent('log', { message: `Vòng ${roundsRun}: đang mở thử ${pending.length} link để kiểm tra nội dung...` });
        }
        const { kept: batchAdded, dropped } = verifyLinks
          ? await verifyCandidates(pending, verifyCtx, needed, () => aborted)
          : { kept: pending.slice(0, needed), dropped: [] };
        if (aborted) break;
        filteredOut += dropped.length;
        roundFiltered += dropped.length;
        for (const d of dropped) {
          countReason(roundReasons, d.link_check?.status || 'dead');
          countReason(filterReasons, d.link_check?.status || 'dead');
        }
        deadLinks += dropped.length;
        collected.push(...batchAdded);

        if (autoSave && batchAdded.length > 0) {
          store.upsertMany(batchAdded);
        }

        sendEvent('batch', {
          added: batchAdded,
          total: collected.length,
          requested_limit: targetLimit,
          rounds_run: roundsRun,
          filtered_out: filteredOut,
          filter_reasons: filterReasons,
          skipped_duplicates: skippedDuplicates,
          took_ms: Date.now() - startedAt,
          cached: raw.cached,
          facets: buildFacets(collected)
        });

        sendEvent('log', {
          message: `Vòng ${roundsRun} xong: +${batchAdded.length} CV (Tổng ${collected.length}/${targetLimit}) · Lọc rác: ${roundFiltered}${roundFiltered ? ` (${formatReasons(roundReasons)})` : ''} · Trùng: ${roundDupes}${raw.too_old ? ` · Quá cũ: ${raw.too_old}` : ''}${raw.cached ? ' · Cache' : ''}${raw.providers?.ddgs ? ` · DDGS: ${raw.providers.ddgs} truy vấn` : ''}${raw.providers?.serper ? ` · Serper: ${raw.providers.serper} truy vấn (${raw.serper_usage.used}/${raw.serper_usage.limit} tháng này${raw.serper_usage.keys_total > 1 ? `, key còn dùng được ${raw.serper_usage.keys_available}/${raw.serper_usage.keys_total}` : ''})` : ''}${raw.providers?.apify ? ` · Apify: ${raw.providers.apify} truy vấn (key còn dùng được ${raw.apify_keys.available}/${raw.apify_keys.total})` : ''}${raw.providers?.brave ? ` · Brave: ${raw.providers.brave} truy vấn (${raw.brave_usage.used}/${raw.brave_usage.limit} tháng này)` : ''}`
        });
        const roundWarnings = [...(raw.warnings || []), ...raw.items.filter((i) => i.error).map((i) => i.error)];
        if (roundWarnings.length) {
          sendEvent('log', { message: `⚠ ${[...new Set(roundWarnings)].join(' · ')}` });
        }

        if (batchAdded.length === 0) {
          emptyStreak++;
          if (emptyStreak >= 2) {
            sendEvent('log', { message: `Hết kết quả mới ở chiến lược [${strat.label}], chuyển bước tiếp theo...` });
            break;
          }
        } else {
          emptyStreak = 0;
        }

        currentPage++;
        // Gentle pacing when live-querying SearXNG to avoid triggering upstream rate-limits
        if (!aborted && !raw.cached && collected.length < targetLimit && pagesUsed < maxPages) {
          await new Promise((r) => setTimeout(r, 700));
        }
      }
      si++;
      currentPage = 1;
    }

    if (!aborted) {
      if (filteredOut > 0) {
        sendEvent('log', { message: `Tổng đã lọc ${filteredOut}: ${formatReasons(filterReasons)}` });
      }
      if (sortBy === 'relevance') {
        collected.sort((a, b) => (b.score_breakdown?.relevance || 0) - (a.score_breakdown?.relevance || 0) || b.active_score - a.active_score);
      } else if (sortBy === 'freshness') {
        collected.sort((a, b) => (b.score_breakdown?.freshness || 0) - (a.score_breakdown?.freshness || 0) || b.active_score - a.active_score);
      } else if (sortBy === 'experience') {
        collected.sort((a, b) => (b.experience_years ?? -1) - (a.experience_years ?? -1) || b.active_score - a.active_score);
      } else {
        collected.sort((a, b) => b.active_score - a.active_score);
      }

      sendEvent('done', {
        ok: true,
        took_ms: Date.now() - startedAt,
        total: collected.length,
        requested_limit: targetLimit,
        rounds_run: roundsRun,
        pages_scanned: pagesUsed,
        next_cursor: nextCursor,
        has_more: Boolean(nextCursor),
        filtered_out: filteredOut,
        filter_reasons: filterReasons,
        dead_links: deadLinks,
        links_verified: verifyLinks,
        skipped_duplicates: skippedDuplicates,
        facets: buildFacets(collected),
        results: collected
      });
      res.end();
    }
  } catch (err) {
    sendEvent('error', { error: err.message });
    if (!res.writableEnded) res.end();
  }
});

app.get('/api/cv/detail', requireClientApiKey, async (req, res) => {
  const startedAt = Date.now();
  const targetUrl = String(req.query.url || '').trim();
  if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
    return res.status(400).json({ ok: false, error: 'Thiếu hoặc sai tham số ?url= (cần http:// hoặc https://)' });
  }

  try {
    const response = await fetch(targetUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,text/plain,application/pdf,*/*'
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(8000)
    });

    const contentType = String(response.headers.get('content-type') || '').toLowerCase();
    const isPdf = contentType.includes('application/pdf') || /\.pdf(\?|$)/i.test(targetUrl);

    if (!response.ok) {
      return res.json({
        ok: true,
        took_ms: Date.now() - startedAt,
        url: targetUrl,
        fetched: false,
        is_pdf: isPdf,
        http_status: response.status,
        note: `Trang đích trả HTTP ${response.status} (có thể yêu cầu đăng nhập như LinkedIn/Facebook). Hãy mở link trực tiếp.`
      });
    }

    if (isPdf) {
      const contentLength = response.headers.get('content-length');
      return res.json({
        ok: true,
        took_ms: Date.now() - startedAt,
        url: targetUrl,
        fetched: true,
        is_pdf: true,
        content_type: contentType,
        size_bytes: contentLength ? parseInt(contentLength, 10) : null,
        note: 'File CV PDF trực tiếp — có thể xem hoặc tải trực tiếp từ URL.'
      });
    }

    const rawHtml = (await response.text()).slice(0, 300000);
    const titleMatch = rawHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const metaDescMatch =
      rawHtml.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i) ||
      rawHtml.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["']/i);

    const cleanText = rawHtml
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/\s+/g, ' ')
      .trim();

    const pageTitle = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : '';
    const pageDesc = metaDescMatch ? metaDescMatch[1].trim() : '';
    const analyzed = analyzeCandidate({
      title: pageTitle,
      url: targetUrl,
      snippet: pageDesc,
      content: cleanText.slice(0, 12000),
      platform: targetUrl.includes('linkedin.com')
        ? 'linkedin'
        : targetUrl.includes('github.com')
          ? 'github'
          : targetUrl.includes('facebook.com')
            ? 'facebook'
            : 'web'
    });

    res.json({
      ok: true,
      took_ms: Date.now() - startedAt,
      url: targetUrl,
      fetched: true,
      is_pdf: false,
      page_title: pageTitle,
      page_description: pageDesc,
      extracted: analyzed,
      content_preview: cleanText.slice(0, 3000)
    });
  } catch (err) {
    res.json({
      ok: true,
      took_ms: Date.now() - startedAt,
      url: targetUrl,
      fetched: false,
      note: `Không đọc trực tiếp được trang (${err.message}). Hãy mở link gốc.`
    });
  }
});

// ==================== SAVED CV & CRM ====================
app.post('/api/cv/ingest', requireClientApiKey, (req, res) => {
  try {
    const body = req.body;
    const items = Array.isArray(body) ? body : Array.isArray(body.items) ? body.items : [body];
    // Only http(s) links: a stored "javascript:" / "data:" URL would run in the Hub when clicked
    const valid = items.filter((i) => i && /^https?:\/\//i.test(String(i.url || i.source_url || '').trim()));
    if (valid.length === 0) {
      return res.status(400).json({ ok: false, error: 'Payload cần có ít nhất 1 item chứa url hoặc source_url dạng http(s)://' });
    }
    const analyzed = valid.map((item) => analyzeCandidate(item));
    const stats = store.upsertMany(analyzed);
    res.json({ ok: true, ...stats, processed: analyzed });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/cv/saved', requireClientApiKey, (req, res) => {
  const {
    q = '',
    platform = '',
    level = '',
    status = '',
    has_contact = 'false',
    has_pdf = 'false',
    min_score = '0',
    sort = 'score',
    page = '1',
    limit = '100'
  } = req.query;

  const data = store.querySaved({
    q: String(q),
    platform: String(platform),
    level: String(level),
    status: String(status),
    hasContact: has_contact === 'true',
    hasPdf: has_pdf === 'true',
    minScore: clampInt(min_score, 0, 0, 100),
    sort: String(sort),
    page: clampInt(page, 1, 1, 1000),
    limit: clampInt(limit, 100, 1, 500)
  });

  res.json({
    ok: true,
    total: data.items.length,
    total_matched: data.total_matched,
    page: data.page,
    limit: data.limit,
    total_pages: data.total_pages,
    results: data.items
  });
});

// Saved-CV dashboard numbers (registered before /:id so "stats" is not read as an id)
app.get('/api/cv/saved/stats', requireClientApiKey, (_req, res) => {
  res.json({ ok: true, ...store.getStats() });
});

app.get('/api/cv/saved/export', requireClientApiKey, (req, res) => {
  const {
    q = '',
    platform = '',
    level = '',
    status = '',
    has_contact = 'false',
    has_pdf = 'false',
    min_score = '0',
    sort = 'score'
  } = req.query;

  const data = store.querySaved({
    q: String(q),
    platform: String(platform),
    level: String(level),
    status: String(status),
    hasContact: has_contact === 'true',
    hasPdf: has_pdf === 'true',
    minScore: clampInt(min_score, 0, 0, 100),
    sort: String(sort),
    page: 1,
    limit: 500
  });

  const csv = store.toCSV(data.items);
  const stamp = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="candidates_${stamp}.csv"`);
  res.send(csv);
});

app.get('/api/cv/saved/:id', requireClientApiKey, (req, res) => {
  const candidate = store.getById(req.params.id);
  if (!candidate) return res.status(404).json({ ok: false, error: 'Không tìm thấy ứng viên' });
  res.json({ ok: true, candidate });
});

app.patch('/api/cv/saved/:id', requireClientApiKey, (req, res) => {
  const updated = store.updateById(req.params.id, req.body || {});
  if (!updated) return res.status(404).json({ ok: false, error: 'Không tìm thấy ứng viên' });
  res.json({ ok: true, candidate: updated });
});

app.delete('/api/cv/saved/:id', requireClientApiKey, (req, res) => {
  const removed = store.deleteById(req.params.id);
  res.json({ ok: removed });
});

// ==================== PUBLIC JOB QUEUE (CHROME WORKER API) ====================
app.post('/api/jobs', requireClientApiKey, (req, res) => {
  try {
    const job = jobStore.createJob(req.body || {});
    res.status(201).json({ ok: true, job });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.get('/api/jobs', requireClientApiKey, (req, res) => {
  const limit = clampInt(req.query.limit, 30, 1, 100);
  res.json({ ok: true, jobs: jobStore.listJobs(limit) });
});

app.post('/api/jobs/claim', requireClientApiKey, (req, res) => {
  const workerId = String(req.body?.worker_id || 'chrome-worker');
  const job = jobStore.claimNextJob(workerId);
  res.json({ ok: true, job });
});

app.get('/api/jobs/:id', requireClientApiKey, (req, res) => {
  const job = jobStore.getJobById(req.params.id);
  if (!job) return res.status(404).json({ ok: false, error: 'Không tìm thấy job' });
  res.json({ ok: true, job });
});

app.patch('/api/jobs/:id/progress', requireClientApiKey, (req, res) => {
  const updated = jobStore.updateJobProgress(req.params.id, req.body || {});
  if (!updated) return res.status(404).json({ ok: false, error: 'Không tìm thấy job' });
  res.json({ ok: true, status: updated.status, totalFound: updated.totalFound });
});

app.post('/api/jobs/:id/stop', requireClientApiKey, (req, res) => {
  const stopped = jobStore.stopJob(req.params.id);
  if (!stopped) return res.status(404).json({ ok: false, error: 'Không tìm thấy job' });
  res.json({ ok: true, job: stopped });
});

// ==================== ADMIN: CACHE & CLIENT KEYS ====================
app.post('/api/admin/cache/clear', auth.requireSession, (_req, res) => {
  const cleared = cache.clear();
  res.json({ ok: true, cleared });
});

app.get('/api/admin/client-keys', auth.requireSession, (_req, res) => {
  res.json({ ok: true, keys: keyStore.listClientKeys() });
});

app.post('/api/admin/client-keys', auth.requireSession, (req, res) => {
  const created = keyStore.createClientKey(req.body?.name || 'External App');
  res.json({ ok: true, key: created });
});

app.patch('/api/admin/client-keys/:id', auth.requireSession, (req, res) => {
  const updated = keyStore.toggleClientKey(req.params.id, req.body?.active);
  if (!updated) return res.status(404).json({ ok: false, error: 'Không tìm thấy key' });
  res.json({ ok: true, key: updated });
});

app.delete('/api/admin/client-keys/:id', auth.requireSession, (req, res) => {
  res.json({ ok: keyStore.deleteClientKey(req.params.id) });
});

const PORT = process.env.PORT || 3099;
app.listen(PORT, () => {
  if (!auth.isConfigured()) {
    console.warn('⚠️  Chưa cấu hình HUB_USERNAME / HUB_PASSWORD / SESSION_SECRET (>=32 ký tự) trong .env — không ai đăng nhập được Hub.');
  }
  console.log(`🚀 CV Search API (X-Ray v2) đang chạy tại http://localhost:${PORT} · nguồn tìm kiếm: ${providerChainLabel()}`);
  console.log(`📖 Swagger UI: http://localhost:${PORT}/api-docs`);
});
