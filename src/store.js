/**
 * Candidate JSON Store with Atomic Writes, Accent-Insensitive Search,
 * Pipeline Status/Notes & CSV Export.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'candidates.json');

function stripAccents(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

function ensureDb() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_FILE)) fs.writeFileSync(DB_FILE, '[]', 'utf8');
}

function readAll() {
  ensureDb();
  try {
    const data = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch (_) {
    return [];
  }
}

function writeAll(list) {
  ensureDb();
  const tmpFile = `${DB_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(list, null, 2), 'utf8');
  fs.renameSync(tmpFile, DB_FILE);
}

// Same rule as xray.normalizeUrlForDedup: a google.com/goto?url=<token> link is identified by its token
const GOOGLE_REDIRECT_RX = /^https?:\/\/(www\.)?google\.[a-z.]+\/(goto|url)\?/i;

function normalizeUrl(url) {
  const u = String(url || '').trim();
  if (GOOGLE_REDIRECT_RX.test(u)) return u;
  return u.split('?')[0].replace(/\/+$/, '').toLowerCase();
}

function upsertMany(candidates) {
  const db = readAll();
  const byUrl = new Map(db.map((c) => [normalizeUrl(c.url), c]));
  let inserted = 0;
  let updated = 0;

  for (const c of candidates) {
    if (!c.url) continue;
    const normUrl = normalizeUrl(c.url);
    const now = new Date().toISOString();

    if (byUrl.has(normUrl)) {
      const existing = byUrl.get(normUrl);
      // Preserve recruiter notes & pipeline status on re-upsert
      Object.assign(existing, c, {
        id: existing.id,
        pipeline_status: existing.pipeline_status || 'new',
        notes: existing.notes || '',
        created_at: existing.created_at || now,
        updated_at: now
      });
      updated++;
    } else {
      const record = {
        id: crypto.randomUUID(),
        pipeline_status: 'new',
        notes: '',
        ...c,
        created_at: now,
        updated_at: now
      };
      db.push(record);
      byUrl.set(normUrl, record);
      inserted++;
    }
  }

  writeAll(db);
  return { inserted, updated, total: db.length };
}

function querySaved({
  q = '',
  platform = '',
  level = '',
  status = '',
  hasContact = false,
  hasPdf = false,
  minScore = 0,
  sort = 'score',
  page = 1,
  limit = 50
} = {}) {
  const db = readAll();
  const tokens = stripAccents(q)
    .split(/\s+/)
    .filter(Boolean);
  const platforms = String(platform || '')
    .split(',')
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  const normLevel = String(level || '').trim().toLowerCase();
  const normStatus = String(status || '').trim().toLowerCase();

  const filtered = db.filter((c) => {
    if (minScore && (c.active_score || 0) < minScore) return false;
    if (platforms.length > 0 && !platforms.includes(String(c.platform || '').toLowerCase())) {
      return false;
    }
    if (normLevel && normLevel !== 'any' && String(c.seniority || 'unknown').toLowerCase() !== normLevel) {
      return false;
    }
    if (normStatus && normStatus !== 'any' && String(c.pipeline_status || 'new').toLowerCase() !== normStatus) {
      return false;
    }
    if (hasContact) {
      const hasEmail = (c.contacts?.emails || []).length > 0;
      const hasPhone = (c.contacts?.phones || []).length > 0;
      if (!hasEmail && !hasPhone) return false;
    }
    if (hasPdf) {
      const isPdfRecord =
        Boolean(c.has_pdf) ||
        c.platform === 'pdf' ||
        c.platform === 'gdrive' ||
        /\.pdf(\?|$)/i.test(String(c.url || '')) ||
        /[?&](cv|resume)=pdf/i.test(String(c.url || ''));
      if (!isPdfRecord) return false;
    }
    if (tokens.length > 0) {
      const hay = stripAccents(
        [
          c.candidate_name,
          c.title,
          c.snippet,
          c.url,
          c.seniority,
          c.notes,
          ...(c.skills || []),
          ...(c.contacts?.emails || []),
          ...(c.contacts?.phones || [])
        ]
          .filter(Boolean)
          .join(' ')
      );
      if (!tokens.every((t) => hay.includes(t))) return false;
    }
    return true;
  });

  if (sort === 'newest') {
    filtered.sort((a, b) => Date.parse(b.created_at || 0) - Date.parse(a.created_at || 0));
  } else if (sort === 'experience') {
    filtered.sort((a, b) => (b.experience_years ?? -1) - (a.experience_years ?? -1)); // 0 years is known, null is not
  } else {
    filtered.sort((a, b) => (b.active_score || 0) - (a.active_score || 0));
  }

  const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 500);
  const safePage = Math.max(parseInt(page, 10) || 1, 1);
  const offset = (safePage - 1) * safeLimit;
  const items = filtered.slice(offset, offset + safeLimit);

  return {
    total_matched: filtered.length,
    page: safePage,
    limit: safeLimit,
    total_pages: Math.max(1, Math.ceil(filtered.length / safeLimit)),
    items
  };
}

function updateById(id, patch = {}) {
  const db = readAll();
  const item = db.find((c) => c.id === id);
  if (!item) return null;

  const allowedStatuses = ['new', 'contacted', 'interview', 'hired', 'rejected'];
  if (patch.pipeline_status && allowedStatuses.includes(String(patch.pipeline_status).toLowerCase())) {
    item.pipeline_status = String(patch.pipeline_status).toLowerCase();
  }
  if (typeof patch.notes === 'string') {
    item.notes = patch.notes.slice(0, 2000);
  }
  item.updated_at = new Date().toISOString();
  writeAll(db);
  return item;
}

function getById(id) {
  return readAll().find((c) => c.id === id) || null;
}

/** Counts for the saved-CV dashboard: totals, by platform / pipeline status / seniority, recent additions. */
function getStats() {
  const db = readAll();
  const now = Date.now();
  const DAY = 24 * 3600 * 1000;
  const count = (key) =>
    db.reduce((acc, c) => {
      const k = c[key] || 'unknown';
      acc[k] = (acc[k] || 0) + 1;
      return acc;
    }, {});
  const since = (ms) => db.filter((c) => c.created_at && now - Date.parse(c.created_at) <= ms).length;
  const scores = db.map((c) => Number(c.active_score)).filter(Number.isFinite);
  const latest = db.reduce((m, c) => (c.created_at && (!m || c.created_at > m) ? c.created_at : m), null);
  return {
    total: db.length,
    by_platform: count('platform'),
    by_pipeline_status: count('pipeline_status'),
    by_seniority: count('seniority'),
    with_contact: db.filter((c) => c.has_contact).length,
    with_pdf: db.filter((c) => c.has_pdf).length,
    added_last_24h: since(DAY),
    added_last_7d: since(7 * DAY),
    added_last_30d: since(30 * DAY),
    avg_score: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
    latest_created_at: latest
  };
}

function deleteById(id) {
  const db = readAll();
  const next = db.filter((c) => c.id !== id);
  const removed = next.length !== db.length;
  if (removed) writeAll(next);
  return removed;
}

function getSeenIndex() {
  const db = readAll();
  const urls = new Set();
  const emails = new Set();
  const phones = new Set();

  for (const c of db) {
    if (c.url) urls.add(normalizeUrl(c.url));
    if (c.contacts && Array.isArray(c.contacts.emails)) {
      c.contacts.emails.forEach((e) => emails.add(e.toLowerCase()));
    }
    if (c.contacts && Array.isArray(c.contacts.phones)) {
      c.contacts.phones.forEach((p) => phones.add(p));
    }
  }
  return { urls, emails, phones };
}

function isDuplicate(candidate, seenIndex) {
  if (candidate.url && seenIndex.urls.has(normalizeUrl(candidate.url))) return true;
  if (candidate.contacts && Array.isArray(candidate.contacts.emails)) {
    if (candidate.contacts.emails.some((e) => seenIndex.emails.has(e.toLowerCase()))) return true;
  }
  if (candidate.contacts && Array.isArray(candidate.contacts.phones)) {
    if (candidate.contacts.phones.some((p) => seenIndex.phones.has(p))) return true;
  }
  return false;
}

function csvCell(val) {
  let str = String(val ?? '').replace(/\r\n|[\r\n]/g, ' ');
  // Text scraped from the web is untrusted: a cell starting with = + - @ (or tab / CR) runs as a formula
  // in Excel / Google Sheets (CSV injection). A leading apostrophe makes it plain text.
  if (typeof val === 'string' && /^[=+\-@\t\r]/.test(str)) str = `'${str}`;
  if (/[",]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

function toCSV(list) {
  const headers = [
    'Score',
    'Status',
    'Pipeline',
    'Name',
    'Platform',
    'Seniority',
    'Exp (Years)',
    'Skills',
    'Emails',
    'Phones',
    'Title',
    'URL',
    'Notes',
    'Created At'
  ];
  const rows = list.map((c) =>
    [
      c.active_score ?? '',
      c.status_tag ?? '',
      c.pipeline_status ?? 'new',
      c.candidate_name ?? '',
      c.platform ?? '',
      c.seniority ?? '',
      c.experience_years ?? '',
      (c.skills || []).join('; '),
      (c.contacts?.emails || []).join('; '),
      (c.contacts?.phones || []).join('; '),
      c.title ?? '',
      c.url ?? '',
      c.notes ?? '',
      c.created_at ?? ''
    ]
      .map(csvCell)
      .join(',')
  );

  // UTF-8 BOM for clean Vietnamese rendering in Excel
  return '\uFEFF' + [headers.join(','), ...rows].join('\n');
}

module.exports = {
  upsertMany,
  querySaved,
  updateById,
  deleteById,
  getById,
  getStats,
  getSeenIndex,
  isDuplicate,
  toCSV
};
