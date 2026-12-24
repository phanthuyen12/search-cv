/**
 * Content Script — Reads & cleans organic results on Google Search pages.
 * Extracts clean title, candidate name, emails, normalized VN phones, posted time & filters junk/templates.
 */

const JUNK_URL_RX = /topcv\.vn\/mau-cv|canva\.com|springer\.com|sciencedirect\.com|researchgate\.net|arxiv\.org|ieee\.org|slideshare\.net|scribd\.com|academia\.edu|studocu\.com|tailieu\.vn|123doc|luanvan|tandfonline\.com|wiley\.com|sagepub\.com|mdpi\.com|emerald\.com|semanticscholar\.org|scholar\.google/i;
const JUNK_TEXT_RX = /\b(mau cv|cv template|cach viet cv|tuyen dung gap|we are hiring|hiring now|job description|mo ta cong viec|viet boi|trich dan|cited by|khoa luan|luan van|tieu luan|bao cao thuc tap|company profile|company credentials|ho so nang luc|gioi thieu cong ty|chung toi se giup ban|digital marketing agency|journal of|cogent social|proceedings of|doi\.org)\b/i;
const CV_POSITIVE_RX = /\b(cv|resume|curriculum vitae|kinh nghiem|experience|work history|hoc van|education|ky nang|skills|career objective|muc tieu nghe nghiep|summary|portfolio|specialist|developer|engineer|designer|manager|executive|@gmail|linkedin\.com\/in)\b/i;
const HR_EMAIL_PREFIXES = ['hr@', 'tuyendung@', 'recruitment@', 'careers@', 'jobs@', 'talent@', 'info@', 'contact@', 'support@', 'admin@'];

function stripAccents(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function detectPlatform(url) {
  const u = String(url || '').toLowerCase();
  if (/\.pdf(\?|$)/i.test(u) || /[?&](cv|resume)=pdf/i.test(u)) return 'pdf';
  if (u.includes('drive.google.com/file/')) return 'gdrive';
  if (u.includes('linkedin.com/in/')) return 'linkedin_profile';
  if (u.includes('linkedin.com/')) return 'linkedin';
  if (u.includes('github.com/')) return 'github';
  if (u.includes('facebook.com/')) return 'facebook';
  return 'web';
}

function extractEmails(text) {
  const matches = String(text || '').match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
  const unique = [...new Set(matches.map((e) => e.toLowerCase()))];
  const personal = unique.filter((e) => !HR_EMAIL_PREFIXES.some((p) => e.startsWith(p)));
  return personal.length > 0 ? personal : [];
}

function extractPhones(text) {
  const matches = String(text || '').match(/(?:\+?84|0)(?:3|5|7|8|9)[0-9.\-\s]{7,11}/g) || [];
  const cleaned = matches
    .map((p) => p.replace(/[.\-\s]/g, '').replace(/^\+?84/, '0'))
    .filter((p) => /^0(?:3|5|7|8|9)\d{8}$/.test(p));
  return [...new Set(cleaned)];
}

function extractPostedTimeAndCleanSnippet(rawSnippet) {
  let s = String(rawSnippet || '').replace(/\s+/g, ' ').trim();
  let postedAt = null;

  // Match Vietnamese & English Google date prefixes:
  // "12 thg 10, 2025 — ...", "Oct 12, 2025 — ...", "3 ngày trước — ...", "5 days ago — ..."
  const datePrefixRx = /^((?:\d{1,2}\s+thg\s+\d{1,2},?\s+\d{4})|(?:[A-Z][a-z]{2,8}\s+\d{1,2},?\s+\d{4})|(?:\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})|(?:\d+\s+(?:ngày|giờ|phút|tuần|tháng|days?|hours?|mins?|weeks?|months?)\s+(?:trước|ago)))\s*[—–\-·•]+\s*/i;

  const m = s.match(datePrefixRx);
  if (m) {
    postedAt = m[1].trim();
    s = s.slice(m[0].length).trim();
  }
  return { postedAt, cleanSnippet: s };
}

function cleanTitle(rawTitle) {
  return String(rawTitle || '')
    .replace(/^\[?PDF\]?\s*[-:|]?\s*/i, '')
    .replace(/\s*\|\s*LinkedIn$/i, '')
    .replace(/\s*-\s*Google Drive$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function guessCandidateName(title, url, platform) {
  const t = cleanTitle(title);
  if (platform === 'linkedin_profile' || platform === 'linkedin') {
    const m = t.match(/^([^-|–—:]+?)\s*[-|–—]/);
    if (m && m[1].length >= 2 && m[1].length <= 45) return m[1].trim();
  }
  if (platform === 'pdf' || platform === 'gdrive') {
    let base = t.replace(/\.pdf$/i, '').replace(/^(cv|resume|curriculum vitae)[_\-\s]+/i, '').replace(/[_]+/g, ' ');
    base = base.split(/[-|–—]/)[0].trim();
    if (base.length >= 2 && base.length <= 45 && !/^https?:/i.test(base)) return base;
    try {
      const file = decodeURIComponent(new URL(url).pathname.split('/').pop() || '')
        .replace(/\.pdf$/i, '')
        .replace(/^(cv|resume)[_\-\s]+/i, '')
        .replace(/[_\-]+/g, ' ')
        .trim();
      if (file.length >= 2 && file.length <= 45) return file;
    } catch (_) {}
  }
  return null;
}

function isCaptchaPage() {
  const href = location.href.toLowerCase();
  if (href.includes('/sorry/')) return true;
  if (document.querySelector('#captcha-form, iframe[src*="recaptcha"], div.g-recaptcha')) return true;
  const bodyText = (document.body?.innerText || '').toLowerCase();
  if (bodyText.includes('unusual traffic from your computer') || bodyText.includes('lưu lượng truy cập bất thường')) {
    return true;
  }
  return false;
}

function extractGoogleResults() {
  if (isCaptchaPage()) {
    return { captcha: true, items: [], filteredJunk: 0, nextUrl: null };
  }

  const seen = new Set();
  const items = [];
  let filteredJunk = 0;
  const headings = document.querySelectorAll('#search a h3, #rso a h3');

  headings.forEach((h3) => {
    const linkEl = h3.closest('a');
    if (!linkEl) return;
    let url = linkEl.href || '';
    if (!url || !/^https?:\/\//i.test(url)) return;
    if (url.includes('google.com/search') || url.includes('webcache.googleusercontent.com')) return;

    try {
      const parsed = new URL(url);
      if (parsed.hostname.includes('google.') && parsed.pathname === '/url' && parsed.searchParams.get('q')) {
        url = parsed.searchParams.get('q');
      }
    } catch (_) {}

    const norm = url.split('?')[0].replace(/\/+$/, '').toLowerCase();
    if (seen.has(norm)) return;
    seen.add(norm);

    const card = linkEl.closest('div.g, div.MjjYud, div[data-hveid]') || linkEl.parentElement;
    const rawTitle = (h3.innerText || '').trim();
    let rawSnippet = '';

    if (card) {
      const snippetEl = card.querySelector('div.VwiC3b, span.aCOpRe, div[data-sncf], div.IsZvec');
      rawSnippet = (snippetEl?.innerText || '').trim();
      if (!rawSnippet) {
        rawSnippet = (card.innerText || '').replace(rawTitle, '').trim().slice(0, 340);
      }
    }

    const title = cleanTitle(rawTitle);
    const { postedAt, cleanSnippet } = extractPostedTimeAndCleanSnippet(rawSnippet);
    const normCheck = stripAccents(`${title} ${cleanSnippet}`).toLowerCase();
    const normUrlCheck = stripAccents(url).toLowerCase();
    const platform = detectPlatform(url);

    // 1. Reject academic papers, theses, agency brochures, templates & HR job posts
    if (JUNK_URL_RX.test(url) || JUNK_TEXT_RX.test(normCheck)) {
      filteredJunk++;
      return;
    }

    // 2. Reject generic "Untitled" company docs without CV signals
    if (/^untitled$/i.test(title) && !/cv|resume/i.test(normUrlCheck)) {
      filteredJunk++;
      return;
    }

    // 3. When query asks for filetype:pdf, strictly keep only PDF/Drive files that look like real CVs
    const isPdfQuery = /filetype:pdf/i.test(location.search);
    if (isPdfQuery && platform !== 'pdf' && platform !== 'gdrive') {
      filteredJunk++;
      return;
    }

    // 4. Require at least 1 real CV / candidate signal in title, URL or snippet
    if (!CV_POSITIVE_RX.test(`${normCheck} ${normUrlCheck}`)) {
      filteredJunk++;
      return;
    }

    const fullText = `${title} ${cleanSnippet}`;
    const emails = extractEmails(fullText);
    const phones = extractPhones(fullText);

    items.push({
      candidate_name: guessCandidateName(title, url, platform),
      title,
      url,
      snippet: cleanSnippet,
      platform,
      posted_at: postedAt,
      scanned_at: new Date().toISOString(),
      contacts: { emails, phones }
    });
  });

  const nextEl = document.querySelector('#pnnext, a[aria-label="Next"], a[aria-label="Tiếp theo"]');
  const nextUrl = nextEl?.href || null;

  return { captcha: false, items, filteredJunk, nextUrl };
}

function submitSearchBox(query) {
  const box = document.querySelector('textarea[name="q"], input[name="q"]');
  if (!box) return false;
  if (query) {
    box.focus();
    box.value = query;
    box.dispatchEvent(new Event('input', { bubbles: true }));
  }
  const form = box.closest('form');
  if (form) {
    if (typeof form.requestSubmit === 'function') form.requestSubmit();
    else form.submit();
    return true;
  }
  box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
  return true;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'EXTRACT_PAGE') {
    try {
      sendResponse(extractGoogleResults());
    } catch (err) {
      sendResponse({ error: err.message, items: [], filteredJunk: 0, nextUrl: null });
    }
    return true;
  }
  if (msg?.type === 'SUBMIT_SEARCH_BOX') {
    try {
      sendResponse({ ok: submitSearchBox(msg.query) });
    } catch (err) {
      sendResponse({ ok: false, error: err.message });
    }
    return true;
  }
});
