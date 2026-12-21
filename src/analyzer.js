/**
 * Professional Candidate Intent Analyzer, Entity Extractor & Multi-Factor Scorer
 * - Accent-insensitive Vietnamese + English intent & HR noise detection
 * - Extracts candidate name, years of experience, seniority level, skills, contacts & links
 * - Computes transparent multi-factor score breakdown (intent, relevance, freshness, contact)
 */

function stripAccents(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function normalizeText(str) {
  return stripAccents(str).toLowerCase();
}

const HIGH_INTENT_SIGNALS = [
  { label: 'tìm việc', norm: 'tim viec', weight: 16 },
  { label: 'rải CV', norm: 'rai cv', weight: 18 },
  { label: 'đi làm ngay', norm: 'di lam ngay', weight: 20 },
  { label: 'sẵn sàng đi làm', norm: 'san sang di lam', weight: 18 },
  { label: 'đang tìm cơ hội', norm: 'dang tim co hoi', weight: 16 },
  { label: 'tìm cơ hội mới', norm: 'tim co hoi moi', weight: 16 },
  { label: 'cần tìm job', norm: 'can tim job', weight: 18 },
  { label: 'nhận job', norm: 'nhan job', weight: 14 },
  { label: 'open to work', norm: 'open to work', weight: 18 },
  { label: '#opentowork', norm: '#opentowork', weight: 20 },
  { label: 'available immediately', norm: 'available immediately', weight: 20 },
  { label: 'looking for a new role', norm: 'looking for a new role', weight: 18 },
  { label: 'looking for new opportunities', norm: 'looking for new opportunities', weight: 16 },
  { label: 'seeking a new', norm: 'seeking a new', weight: 16 },
  { label: 'actively looking', norm: 'actively looking', weight: 18 },
  { label: 'gửi CV', norm: 'gui cv', weight: 12 },
  { label: 'xin việc', norm: 'xin viec', weight: 16 },
  { label: 'ứng tuyển', norm: 'ung tuyen', weight: 10 },
  { label: 'resume / cv', norm: 'curriculum vitae', weight: 12 }
];

const HR_NOISE_SIGNALS = [
  'can tuyen',
  'tuyen dung',
  'tuyen gap',
  'cong ty tuyen',
  'we are hiring',
  'we\'re hiring',
  'hiring now',
  'is hiring',
  'apply now',
  'mo ta cong viec',
  'yeu cau ung vien',
  'quyen loi duoc huong',
  'gui cv ve mail cong ty',
  'job description',
  'job list',
  'join our team',
  'headhunt',
  'recruiter',
  'talent acquisition',
  'mau cv',
  'cv template',
  'cach viet cv',
  'cach sua ho so',
  'top 10 mau',
  'top 20 mau',
  'top 30 mau'
];

const HR_URL_PATTERNS = [
  /[_\-/]hiring[_\-/]/i,
  /[_\-/]recruiter/i,
  /[_\-/]talent[a-z0-9]*[_\-/]/i,
  /hr\d*[_\-]/i,
  /[_\-/]job-list[_\-/]/i,
  /[_\-/]tuyen-?dung/i,
  /springer\.com|sciencedirect\.com|researchgate\.net|arxiv\.org|adb\.org|ieee\.org/i,
  /\/(issues|pull|discussions)\/\d+/i
];

const HR_EMAIL_PREFIXES = [
  'hr@',
  'tuyendung@',
  'recruitment@',
  'recruiting@',
  'careers@',
  'career@',
  'jobs@',
  'job@',
  'talent@',
  'hiring@',
  'info@',
  'contact@',
  'support@',
  'admin@'
];

const ALREADY_HIRED_SIGNALS = [
  'da nhan viec',
  'da tim duoc viec',
  'da co viec',
  'closed',
  'i am happy to share that i am starting a new position',
  'happy to share that i\'m starting',
  'thrilled to announce',
  'excited to announce that i have joined'
];

const SKILL_DICTIONARY = [
  // Frontend
  'React', 'ReactJS', 'Next.js', 'Vue', 'VueJS', 'Nuxt', 'Angular', 'TypeScript', 'JavaScript',
  'HTML', 'CSS', 'Tailwind', 'Redux', 'GraphQL', 'Webpack', 'Vite', 'Svelte',
  // Backend
  'Node.js', 'Express', 'NestJS', 'Python', 'Django', 'FastAPI', 'Flask', 'Java', 'Spring Boot',
  'C#', '.NET', 'ASP.NET', 'Go', 'Golang', 'PHP', 'Laravel', 'Ruby', 'Rails', 'Rust', 'C++',
  // Mobile
  'React Native', 'Flutter', 'Swift', 'iOS', 'Kotlin', 'Android',
  // Data / AI
  'SQL', 'PostgreSQL', 'MySQL', 'MongoDB', 'Redis', 'Elasticsearch', 'Kafka', 'Spark',
  'Machine Learning', 'Deep Learning', 'AI', 'LLM', 'PyTorch', 'TensorFlow', 'Data Analyst',
  'Power BI', 'Tableau', 'Excel',
  // DevOps / Cloud
  'Docker', 'Kubernetes', 'AWS', 'GCP', 'Azure', 'CI/CD', 'Terraform', 'Linux', 'Nginx',
  // QA / PM / BA / Design
  'QA', 'QC', 'Automation Test', 'Selenium', 'Playwright', 'Cypress', 'Manual Test',
  'Figma', 'UI/UX', 'Photoshop', 'Illustrator', 'Product Manager', 'Business Analyst', 'Scrum', 'Agile',
  // Business / Marketing / Sales / Finance / HR
  'SEO', 'SEM', 'Google Ads', 'Facebook Ads', 'TikTok Ads', 'Content Marketing', 'Digital Marketing',
  'Copywriting', 'Social Media', 'B2B Sales', 'Telesales', 'Account Manager', 'CRM', 'SAP',
  'Accounting', 'Kế toán', 'HR', 'C&B', 'Recruiter', 'Supply Chain', 'Logistics', 'IELTS', 'TOEIC'
];

function extractEmails(text) {
  const matches = String(text || '').match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
  const unique = [...new Set(matches.map((e) => e.toLowerCase()))];
  const personal = [];
  const hrEmails = [];

  for (const email of unique) {
    if (HR_EMAIL_PREFIXES.some((prefix) => email.startsWith(prefix))) {
      hrEmails.push(email);
    } else {
      personal.push(email);
    }
  }
  return { all: unique, personal, hrEmails };
}

function extractPhones(text) {
  const matches = String(text || '').match(/(?:\+?84|0)(?:3|5|7|8|9)[0-9.\-\s]{7,10}/g) || [];
  const cleaned = matches
    .map((p) => p.replace(/[.\-\s]/g, ''))
    .filter((p) => p.length >= 9 && p.length <= 12);
  return [...new Set(cleaned)];
}

function extractExperienceYears(normText) {
  const patterns = [
    /(\d+(?:[.,]\d+)?)\s*\+?\s*(?:nam kinh nghiem|nam kn|years? of experience|yrs? of experience|years? exp|yrs? exp)/i,
    /(?:kinh nghiem|exp(?:erience)?)\s*[:\-]?\s*(\d+(?:[.,]\d+)?)\s*\+?\s*(?:nam|years?|yrs?)/i,
    /(\d+(?:[.,]\d+)?)\s*\+?\s*(?:nam|years?|yrs?)\b/i
  ];

  for (const rx of patterns) {
    const m = normText.match(rx);
    if (m) {
      const val = parseFloat(m[1].replace(',', '.'));
      if (!Number.isNaN(val) && val >= 0 && val <= 35) {
        return val;
      }
    }
  }
  return null;
}

function detectSeniority(normText, expYears) {
  if (/\b(intern|internship|thuc tap|thuc tap sinh|senior student|final year student|sinh vien)\b/.test(normText)) {
    return 'intern';
  }
  if (/\b(tech lead|team lead|principal|staff engineer|head of|director|vp|manager|truong nhom|truong phong)\b/.test(normText)) {
    return 'lead';
  }
  if (/\b(senior|sr\.?)\b/.test(normText)) return 'senior';
  if (/\b(middle|mid-level|mid level)\b/.test(normText)) return 'middle';
  if (/\b(junior|jr\.?)\b/.test(normText)) return 'junior';
  if (/\b(fresher|moi ra truong|graduate)\b/.test(normText)) return 'fresher';

  if (expYears !== null) {
    if (expYears >= 5) return 'senior';
    if (expYears >= 2.5) return 'middle';
    if (expYears >= 1) return 'junior';
    return 'fresher';
  }
  return 'unknown';
}

function extractCandidateName(title, url, platform) {
  const rawTitle = String(title || '').trim();
  if (!rawTitle) return null;

  // LinkedIn profile/post patterns: "Nguyen Van A - Senior React | LinkedIn" or "Nguyen Van A on LinkedIn: ..."
  if (platform === 'linkedin' || platform === 'linkedin_profile') {
    const onMatch = rawTitle.match(/^(.+?)\s+on\s+linkedin/i);
    if (onMatch && onMatch[1].length >= 2 && onMatch[1].length <= 50) return onMatch[1].trim();

    const dashMatch = rawTitle.match(/^([^-|–—:]+?)\s*[-|–—]/);
    if (dashMatch && dashMatch[1].length >= 2 && dashMatch[1].length <= 50) {
      const candidate = dashMatch[1].trim();
      if (!/linkedin|post|hiring|job/i.test(candidate)) return candidate;
    }
  }

  // PDF / Google Drive filename pattern: "CV_Nguyen_Van_A_React.pdf"
  if (platform === 'pdf' || platform === 'gdrive') {
    const cleaned = rawTitle
      .replace(/\.pdf$/i, '')
      .replace(/^(cv|resume|curriculum vitae)[_\-\s]+/i, '')
      .replace(/[_]+/g, ' ')
      .split(/[-|–—]/)[0]
      .trim();
    if (cleaned.length >= 2 && cleaned.length <= 45) return cleaned;
  }

  // GitHub pattern: "username (Full Name) · GitHub"
  if (platform === 'github') {
    const ghMatch = rawTitle.match(/\(([^)]+)\)/);
    if (ghMatch && ghMatch[1].length >= 2 && ghMatch[1].length <= 50) return ghMatch[1].trim();
  }

  return null;
}

function extractSkills(rawText, requestedTerms = []) {
  const normText = normalizeText(rawText);
  const found = new Set();

  for (const skill of SKILL_DICTIONARY) {
    const normSkill = normalizeText(skill);
    // Avoid false positives for very short tokens like "AI", "Go", "HR", "QA", "QC", "C#"
    if (normSkill.length <= 3) {
      const escaped = normSkill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const rx = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i');
      if (rx.test(normText)) found.add(skill);
    } else if (normText.includes(normSkill)) {
      found.add(skill);
    }
  }

  for (const term of requestedTerms) {
    const clean = String(term || '').trim();
    if (clean && normText.includes(normalizeText(clean))) {
      found.add(clean);
    }
  }

  return [...found].slice(0, 12);
}

function extractProfiles(rawText, url) {
  const combined = `${url || ''} ${rawText || ''}`;
  const profiles = {};

  const li = combined.match(/https?:\/\/(?:www\.)?linkedin\.com\/in\/[a-zA-Z0-9\-_%]+/i);
  if (li) profiles.linkedin = li[0];

  const gh = combined.match(/https?:\/\/(?:www\.)?github\.com\/[a-zA-Z0-9\-_]+/i);
  if (gh) profiles.github = gh[0];

  const gd = combined.match(/https?:\/\/drive\.google\.com\/file\/d\/[a-zA-Z0-9\-_]+/i);
  if (gd) profiles.cv_drive = gd[0];

  if (/\.pdf(\?|$)/i.test(String(url || ''))) {
    profiles.cv_pdf = url;
  }

  return profiles;
}

function computeFreshnessScore(dateStr) {
  const d = normalizeText(dateStr || '');
  if (!d) return 5;
  if (d.includes('hour') || d.includes('gio') || d.includes('min') || d.includes('phut') || d.includes('today') || d.includes('hom nay')) {
    return 15;
  }
  if (d.includes('day') || d.includes('ngay')) {
    const m = d.match(/(\d+)/);
    const days = m ? parseInt(m[1], 10) : 7;
    if (days <= 2) return 14;
    if (days <= 5) return 11;
    if (days <= 10) return 8;
    return 4;
  }
  if (d.includes('week') || d.includes('tuan')) return 7;

  // ISO date fallback
  const parsed = Date.parse(dateStr);
  if (!Number.isNaN(parsed)) {
    const ageDays = (Date.now() - parsed) / (1000 * 60 * 60 * 24);
    if (ageDays <= 1) return 15;
    if (ageDays <= 3) return 13;
    if (ageDays <= 7) return 10;
    if (ageDays <= 30) return 6;
    return 2;
  }
  return 5;
}

function analyzeCandidate(item, searchContext = {}) {
  const rawCombined = `${item.title || ''} ${item.snippet || ''} ${item.content || ''}`;
  const normCombined = normalizeText(rawCombined);

  // 1. Intent & Noise Analysis (0 - 45 pts)
  let intentScore = 15;
  const matchedSignals = [];
  let isLikelyHR = false;
  let isLikelyHired = false;

  for (const sig of HIGH_INTENT_SIGNALS) {
    if (normCombined.includes(sig.norm)) {
      intentScore += sig.weight;
      matchedSignals.push(sig.label);
    }
  }

  // Direct PDF/GDrive CV inherently has strong candidate signal
  if (item.platform === 'pdf' || item.platform === 'gdrive') {
    intentScore += 14;
    matchedSignals.push('Direct CV File');
  }

  const emailInfo = extractEmails(rawCombined);
  const phones = extractPhones(rawCombined);

  // HR email prefix is a very strong indicator of HR posting
  if (emailInfo.hrEmails.length > 0 && emailInfo.personal.length === 0) {
    intentScore -= 35;
    isLikelyHR = true;
  }

  for (const hr of HR_NOISE_SIGNALS) {
    if (normCombined.includes(hr)) {
      intentScore -= 30;
      isLikelyHR = true;
    }
  }

  // Catch standalone "hiring" in title or HR/recruiter slugs in URL
  const normTitleForHr = normalizeText(item.title || '');
  const rawUrl = String(item.url || item.source_url || '');
  if (/\bhiring\b/.test(normTitleForHr) || HR_URL_PATTERNS.some((rx) => rx.test(rawUrl))) {
    intentScore -= 35;
    isLikelyHR = true;
  }

  for (const hired of ALREADY_HIRED_SIGNALS) {
    if (normCombined.includes(hired)) {
      intentScore -= 45;
      isLikelyHired = true;
    }
  }

  intentScore = Math.max(0, Math.min(45, intentScore));

  // 2. Query Relevance Analysis (0 - 25 pts)
  const queryTerms = [];
  if (searchContext.keyword) {
    String(searchContext.keyword)
      .split(/[,|\s]+/)
      .map((s) => s.replace(/["()]/g, '').trim())
      .filter((s) => s.length >= 2 && !/^(or|and)$/i.test(s))
      .forEach((s) => queryTerms.push(s));
  }
  const requestedSkills = Array.isArray(searchContext.skills)
    ? searchContext.skills
    : String(searchContext.skills || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

  const allTargets = [...new Set([...queryTerms, ...requestedSkills])];
  let relevanceScore = 15; // default when no searchContext (e.g. /ingest)
  const matchedQueryTerms = [];

  if (allTargets.length > 0) {
    const normWithUrl = normalizeText(`${rawCombined} ${item.url || item.source_url || ''}`);
    for (const t of allTargets) {
      if (normWithUrl.includes(normalizeText(t))) {
        matchedQueryTerms.push(t);
      }
    }
    const ratio = matchedQueryTerms.length / allTargets.length;
    relevanceScore = Math.round(ratio * 25);
    // Title match bonus
    const normTitle = normalizeText(item.title || '');
    if (allTargets.some((t) => normTitle.includes(normalizeText(t)))) {
      relevanceScore = Math.min(25, relevanceScore + 4);
    }
  }

  // 3. Freshness Score (0 - 15 pts)
  const freshnessScore = computeFreshnessScore(item.date || item.posted_at);

  // 4. Contact & Actionability Score (0 - 15 pts)
  let contactScore = 0;
  if (emailInfo.personal.length > 0) contactScore += 8;
  if (phones.length > 0) contactScore += 8;
  if (item.platform === 'pdf' || item.platform === 'gdrive' || item.platform === 'linkedin_profile') {
    contactScore += 4;
  }
  contactScore = Math.min(15, contactScore);

  // Combine total score (0 - 100), penalizing HR / Hired heavily
  let activeScore = intentScore + relevanceScore + freshnessScore + contactScore;
  if (isLikelyHR) activeScore = Math.min(activeScore, 25);
  if (isLikelyHired) activeScore = Math.min(activeScore, 20);
  activeScore = Math.max(0, Math.min(100, activeScore));

  // Structured entity extraction
  const expYears = extractExperienceYears(normCombined);
  const seniority = detectSeniority(normCombined, expYears);
  const skills = extractSkills(rawCombined, requestedSkills);
  const candidateName = extractCandidateName(item.title, item.url || item.source_url, item.platform);
  const profiles = extractProfiles(rawCombined, item.url || item.source_url);
  const hasContact = emailInfo.personal.length > 0 || phones.length > 0;
  const rawUrlStr = String(item.url || item.source_url || '');
  const hasPdf =
    item.platform === 'pdf' ||
    item.platform === 'gdrive' ||
    /\.pdf(\?|$)/i.test(rawUrlStr) ||
    /[?&](cv|resume)=pdf/i.test(rawUrlStr) ||
    Boolean(profiles.cv_pdf || profiles.cv_drive);

  let statusTag = 'Mở (Cần kiểm tra)';
  if (isLikelyHR) statusTag = 'Nghi bài HR tuyển dụng';
  else if (isLikelyHired) statusTag = 'Có thể đã có việc';
  else if (activeScore >= 75) statusTag = 'Rất nóng (Đang tìm việc)';
  else if (activeScore >= 55) statusTag = 'Tiềm năng';

  return {
    candidate_name: candidateName,
    title: item.title || '',
    url: item.url || item.source_url || '',
    snippet: item.snippet || (item.content ? item.content.slice(0, 300) : ''),
    platform: item.platform || 'unknown',
    posted_at: item.date || item.posted_at || null,
    active_score: activeScore,
    score_breakdown: {
      intent: intentScore,
      relevance: relevanceScore,
      freshness: freshnessScore,
      contact: contactScore
    },
    status_tag: statusTag,
    is_likely_hr: isLikelyHR,
    is_likely_hired: isLikelyHired,
    seniority,
    experience_years: expYears,
    skills,
    matched_signals: [...new Set(matchedSignals)],
    matched_query_terms: matchedQueryTerms,
    has_contact: hasContact,
    has_pdf: hasPdf,
    contacts: {
      emails: emailInfo.personal.length > 0 ? emailInfo.personal : emailInfo.all,
      phones
    },
    profiles,
    images: Array.isArray(item.images) ? item.images : []
  };
}

module.exports = {
  analyzeCandidate,
  stripAccents
};
