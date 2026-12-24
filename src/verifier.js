/**
 * Link verifier: opens each result URL and checks the page is alive and really about the candidate.
 *
 * Verdicts (link_check.status):
 *   ok             page loaded and mentions the keyword/skills or the candidate's name      -> keep
 *   ok_file        a real PDF file (its text is compressed, so content is not checked)      -> keep
 *   login_required LinkedIn / Facebook: needs login, cannot be fetched by a server           -> keep, unverified
 *   unverified     timeout, network error, blocked (403/429), or a JS-only page with no text -> keep, unverified
 *   dead           404/410/402, removed page, parked/for-sale domain, deleted Drive file         -> drop
 *   restricted     Google Drive file that needs access permission                            -> drop
 *   mismatch       page loaded but mentions neither the keyword/skills nor the candidate     -> drop
 */
const VERIFY_TIMEOUT_MS = parseInt(process.env.VERIFY_TIMEOUT_MS || '7000', 10);
const VERIFY_CONCURRENCY = parseInt(process.env.VERIFY_CONCURRENCY || '6', 10);
const VERIFY_CACHE_TTL_MS = parseFloat(process.env.VERIFY_CACHE_HOURS || '6') * 3600 * 1000;
const MAX_HTML_BYTES = 400 * 1024;
const MAX_CACHED_TEXT = 40 * 1024;
const CACHE_MAX = 600;

const DROP_STATUSES = new Set(['dead', 'restricted', 'mismatch']);
const LOGIN_WALL_HOSTS = ['linkedin.com', 'facebook.com', 'fb.com', 'instagram.com'];

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

// Page-level "this is gone" markers, looked for only in the title and the start of the text
const DEAD_MARKERS = [
  '404', 'page not found', 'not found', 'khong tim thay', 'trang khong ton tai', "this page isn't available",
  'this page is not available', 'this content isn\'t available', 'deployment_not_found', 'deployment not found',
  'site not found', 'there isn\'t a github pages site here', 'domain is for sale', 'buy this domain',
  'this domain is for sale', 'domain parked', 'parked free', 'account suspended', 'website expired',
  'ten mien nay dang duoc rao ban', 'file does not exist', 'sorry, the file you have requested does not exist'
];
const DRIVE_RESTRICTED_MARKERS = ['you need access', 'request access', 'ban can quyen truy cap', 'yeu cau quyen truy cap'];

/* ------------------------------------------------------------------ */
const pageCache = new Map(); // url -> { expiresAt, value }

function cacheGet(url) {
  const e = pageCache.get(url);
  if (!e) return null;
  if (Date.now() > e.expiresAt) {
    pageCache.delete(url);
    return null;
  }
  return e.value;
}

function cacheSet(url, value) {
  if (pageCache.size >= CACHE_MAX) pageCache.delete(pageCache.keys().next().value);
  pageCache.set(url, { value, expiresAt: Date.now() + VERIFY_CACHE_TTL_MS });
}

function norm(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

function htmlToText(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&#?\w+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch (_) {
    return '';
  }
}

function pathOf(url) {
  try {
    return new URL(url).pathname;
  } catch (_) {
    return '';
  }
}

/** Read at most maxBytes of a response body, then stop downloading. */
async function readLimited(res, maxBytes) {
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value));
      total += value.length;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks).subarray(0, maxBytes);
}

/**
 * Fetch a URL once and summarise it (cached per URL, independent of the search terms).
 * Returns { kind: 'html'|'pdf'|'gone'|'blocked'|'error', http, title, text, note }
 */
async function fetchPage(url) {
  const cached = cacheGet(url);
  if (cached) return cached;

  let summary;
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,application/pdf,*/*;q=0.8', 'Accept-Language': 'vi,en;q=0.8' },
      redirect: 'follow',
      signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS)
    });
    const type = String(res.headers.get('content-type') || '').toLowerCase();

    // 402: Vercel/read.cv answer this for a deployment that was shut down
    if (res.status === 404 || res.status === 410 || res.status === 402) {
      res.body?.cancel().catch(() => {});
      summary = { kind: 'gone', http: res.status };
    } else if (!res.ok) {
      res.body?.cancel().catch(() => {});
      summary = { kind: 'blocked', http: res.status }; // 401/403/429/5xx: cannot judge the content
    } else {
      const isPdfType = type.includes('application/pdf') || type.includes('octet-stream');
      const buf = await readLimited(res, isPdfType ? 8 * 1024 : MAX_HTML_BYTES);
      if (buf.subarray(0, 1024).toString('latin1').includes('%PDF')) {
        summary = { kind: 'pdf', http: res.status };
      } else {
        const html = buf.toString('utf8');
        const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
        const metaDesc =
          html.match(/<meta[^>]+(?:name|property)=["'](?:og:)?description["'][^>]+content=["']([^"']*)["']/i)?.[1] || '';
        summary = {
          kind: 'html',
          http: res.status,
          finalUrl: res.url,
          title: htmlToText(titleMatch ? titleMatch[1] : '').slice(0, 200),
          text: `${htmlToText(metaDesc)} ${htmlToText(html)}`.slice(0, MAX_CACHED_TEXT),
          expectedPdf: isPdfType
        };
      }
    }
  } catch (err) {
    summary = { kind: 'error', note: err.name === 'TimeoutError' ? 'timeout' : err.message.slice(0, 80) };
  }

  cacheSet(url, summary);
  return summary;
}

function searchTerms(ctx, candidate) {
  const terms = [];
  String(ctx.keyword || '')
    .split(/[,|\s]+/)
    .map((s) => s.replace(/["()]/g, '').trim())
    .filter((s) => s.length >= 2 && !/^(or|and|developer|engineer)$/i.test(s))
    .forEach((s) => terms.push(s));
  for (const s of ctx.skills || []) if (String(s).trim()) terms.push(String(s).trim());
  if (candidate.candidate_name) terms.push(candidate.candidate_name);
  return [...new Set(terms.map(norm))].filter(Boolean);
}

/** Verify one analyzed candidate. Never throws. */
async function verifyCandidate(candidate, ctx = {}) {
  const url = String(candidate.url || '');
  const host = hostOf(url);
  const checkedAt = new Date().toISOString();

  if (!host) return { status: 'dead', note: 'URL không hợp lệ', checked_at: checkedAt };
  if (/^(www\.)?google\.[a-z.]+$/.test(host) && /^\/(goto|url)$/.test(pathOf(url))) {
    return { status: 'unverified', note: 'Link chuyển hướng của Google — mở bằng trình duyệt để tới file', checked_at: checkedAt };
  }
  if (LOGIN_WALL_HOSTS.some((d) => host === d || host.endsWith(`.${d}`))) {
    return { status: 'login_required', note: 'Cần đăng nhập, không kiểm tra tự động được', checked_at: checkedAt };
  }

  const page = await fetchPage(url);
  const base = { http: page.http ?? null, checked_at: checkedAt };

  if (page.kind === 'gone') return { ...base, status: 'dead', note: `Trang trả HTTP ${page.http}` };
  if (page.kind === 'blocked') return { ...base, status: 'unverified', note: `Trang chặn truy cập tự động (HTTP ${page.http})` };
  if (page.kind === 'error') return { ...base, status: 'unverified', note: `Không tải được (${page.note})` };
  if (page.kind === 'pdf') return { ...base, status: 'ok_file', note: 'File PDF thật' };

  const titleN = norm(page.title);
  const textN = norm(page.text);
  const head = `${titleN} ${textN.slice(0, 1500)}`;
  const isDrive = host === 'drive.google.com' || host === 'docs.google.com';

  if (isDrive && DRIVE_RESTRICTED_MARKERS.some((m) => head.includes(m))) {
    return { ...base, status: 'restricted', note: 'File Drive bị khoá quyền xem' };
  }
  // Short pages only: a long real page may mention "404" or "not found" in passing
  if (textN.length < 3000 && DEAD_MARKERS.some((m) => head.includes(m))) {
    return { ...base, status: 'dead', note: 'Trang báo lỗi / đã bị xoá / tên miền rao bán' };
  }
  if (candidate.platform === 'pdf' && page.expectedPdf === false && /\.pdf(\?|$)/i.test(url)) {
    return { ...base, status: 'dead', note: 'Link PDF trả về trang HTML thay vì file' };
  }

  const terms = searchTerms(ctx, candidate);
  const matched = terms.filter((t) => textN.includes(t) || titleN.includes(t));
  if (matched.length > 0) {
    return { ...base, status: 'ok', note: `Trang có: ${matched.slice(0, 4).join(', ')}`, page_title: page.title || undefined };
  }
  // Drive shows the file name in the title; JS-rendered portfolios (React/Vercel) serve almost no text
  if (isDrive || textN.length < 400) {
    return { ...base, status: 'unverified', note: 'Trang dựng bằng JavaScript, không đọc được nội dung', page_title: page.title || undefined };
  }
  if (!terms.length) return { ...base, status: 'ok', note: 'Trang còn hoạt động' };
  return { ...base, status: 'mismatch', note: 'Nội dung trang không có từ khoá / tên ứng viên', page_title: page.title || undefined };
}

/**
 * Verify candidates in order, `concurrency` at a time, until `needed` pass (or the list ends).
 * Returns { kept: [candidate with link_check], dropped: [candidate with link_check] }.
 */
async function verifyCandidates(candidates, ctx = {}, needed = Infinity, shouldStop = () => false) {
  const kept = [];
  const dropped = [];
  for (let i = 0; i < candidates.length && kept.length < needed && !shouldStop(); i += VERIFY_CONCURRENCY) {
    const chunk = candidates.slice(i, i + VERIFY_CONCURRENCY);
    const checks = await Promise.all(chunk.map((c) => verifyCandidate(c, ctx)));
    chunk.forEach((c, j) => {
      c.link_check = checks[j];
      (DROP_STATUSES.has(checks[j].status) ? dropped : kept).push(c);
    });
  }
  return { kept: kept.slice(0, needed), dropped };
}

module.exports = { verifyCandidate, verifyCandidates, DROP_STATUSES };
