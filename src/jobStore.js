/**
 * Lightweight Persistent Job Queue for Chrome Extension Workers
 * Supports: queued -> running -> (paused_captcha) -> done | stopped | failed
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
const JOBS_FILE = path.join(DATA_DIR, 'jobs.json');

const LEVEL_QUERY_MAP = {
  intern: '("Intern" OR "Thực tập")',
  fresher: '("Fresher" OR "Graduate")',
  junior: '"Junior"',
  middle: '("Middle" OR "Mid-level")',
  senior: '"Senior"',
  lead: '("Lead" OR "Manager")'
};

function ensureFile() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(JOBS_FILE)) fs.writeFileSync(JOBS_FILE, '[]', 'utf8');
}

function readAll() {
  ensureFile();
  try {
    const data = JSON.parse(fs.readFileSync(JOBS_FILE, 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch (_) {
    return [];
  }
}

function writeAll(list) {
  ensureFile();
  // Keep latest 100 jobs to stay lightweight
  const trimmed = list.slice(-100);
  const tmpFile = `${JOBS_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(trimmed, null, 2), 'utf8');
  fs.renameSync(tmpFile, JOBS_FILE);
}

function buildGoogleQueryFromJob(input = {}) {
  if (input.query && String(input.query).trim()) {
    return String(input.query).trim();
  }

  const roles = String(input.role || input.q || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const skills = String(input.skills || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const loc = String(input.location || 'Vietnam').trim();
  const type = String(input.type || 'pdf').trim().toLowerCase();
  const level = String(input.level || '').trim().toLowerCase();
  const excludes = String(input.exclude || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const parts = [];
  if (type === 'gdrive') parts.push('site:drive.google.com/file/d/ ("CV" OR "Resume")');
  else if (type === 'linkedin') parts.push('site:linkedin.com/in/');
  else if (type === 'github') parts.push('site:github.com');

  if (roles.length === 1) parts.push(`"${roles[0]}"`);
  else if (roles.length > 1) parts.push(`(${roles.map((r) => `"${r}"`).join(' OR ')})`);

  if (level && LEVEL_QUERY_MAP[level]) parts.push(LEVEL_QUERY_MAP[level]);
  skills.forEach((s) => parts.push(`"${s}"`));

  if (type === 'pdf') {
    parts.push('("CV" OR "Resume" OR "Curriculum Vitae")');
    parts.push('filetype:pdf');
    parts.push('-"khóa luận" -"luận văn" -"company profile" -"credentials" -"hồ sơ năng lực"');
  }
  if (loc) parts.push(`"${loc}"`);
  excludes.forEach((ex) => parts.push(`-"${ex.replace(/"/g, '')}"`));

  return parts.join(' ').trim();
}

function createJob(payload = {}) {
  const query = buildGoogleQueryFromJob(payload);
  if (!query) throw new Error('Thiếu role/q hoặc query để tạo job tìm CV');

  const jobs = readAll();
  const now = new Date().toISOString();
  const job = {
    id: crypto.randomUUID(),
    status: 'queued',
    query,
    timeRange: String(payload.timeRange || payload.time_range || '').trim(),
    targetLimit: Math.max(parseInt(payload.limit || payload.targetLimit || '30', 10) || 30, 1),
    delaySec: Math.max(parseInt(payload.delaySec || payload.delay_sec || '5', 10) || 5, 3),
    currentPage: 0,
    totalFound: 0,
    workerId: null,
    results: [],
    logs: [`[${now.slice(11, 19)}] Job đã vào hàng đợi: ${query}`],
    createdAt: now,
    updatedAt: now
  };

  jobs.push(job);
  writeAll(jobs);
  return job;
}

function listJobs(limit = 30) {
  return readAll()
    .slice()
    .reverse()
    .slice(0, limit)
    .map(({ results, ...summary }) => summary);
}

function getJobById(id) {
  return readAll().find((j) => j.id === id) || null;
}

function claimNextJob(workerId = 'chrome-worker') {
  const jobs = readAll();
  const next = jobs.find((j) => j.status === 'queued');
  if (!next) return null;

  next.status = 'running';
  next.workerId = String(workerId || 'chrome-worker');
  next.updatedAt = new Date().toISOString();
  next.logs = [...(next.logs || []), `[${next.updatedAt.slice(11, 19)}] Worker (${next.workerId}) đã nhận job`].slice(-80);
  writeAll(jobs);
  return next;
}

function updateJobProgress(id, patch = {}) {
  const jobs = readAll();
  const job = jobs.find((j) => j.id === id);
  if (!job) return null;

  if (patch.status && ['queued', 'running', 'paused_captcha', 'done', 'stopped', 'failed'].includes(patch.status)) {
    // Do not overwrite user-requested stop unless explicitly done/stopped
    if (!(job.status === 'stopped' && patch.status === 'running')) {
      job.status = patch.status;
    }
  }
  if (typeof patch.currentPage === 'number') job.currentPage = patch.currentPage;
  if (Array.isArray(patch.addedResults) && patch.addedResults.length > 0) {
    const existingUrls = new Set((job.results || []).map((r) => String(r.url || '').toLowerCase()));
    for (const item of patch.addedResults) {
      const u = String(item.url || '').toLowerCase();
      if (u && !existingUrls.has(u)) {
        existingUrls.add(u);
        job.results.push(item);
      }
    }
    job.totalFound = job.results.length;
  }
  if (patch.log) {
    const t = new Date().toISOString().slice(11, 19);
    job.logs = [...(job.logs || []), `[${t}] ${patch.log}`].slice(-80);
  }
  job.updatedAt = new Date().toISOString();
  writeAll(jobs);
  return job;
}

function stopJob(id) {
  return updateJobProgress(id, { status: 'stopped', log: 'Đã nhận lệnh dừng từ API' });
}

module.exports = {
  createJob,
  listJobs,
  getJobById,
  claimNextJob,
  updateJobProgress,
  stopJob
};
