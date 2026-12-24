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

/* ------------------------------------------------------------------ */
/* Text cleaning                                                        */
/* ------------------------------------------------------------------ */
const HTML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', hellip: '…', ndash: '–', mdash: '—' };

function decodeEntities(str) {
  return String(str || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return HTML_ENTITIES[code.toLowerCase()] ?? m;
  });
}

/** Strip HTML tags/entities and collapse whitespace. */
function cleanText(str) {
  return decodeEntities(
    String(str || '')
      .replace(/<\/?(strong|b|em|i|u|span|mark|font)\b[^>]*>/gi, '')
      .replace(/<[^>]*>/g, ' ')
  )
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const TITLE_SITE_SUFFIX =
  /\s*[|\-–—·:]\s*(linkedin|facebook|github|google drive|behance|dribbble|notion|read\.cv|topcv|vietnamworks|scribd|studocu|issuu)\s*$/i;

/** Remove trailing site names ("| LinkedIn", "- Facebook", "· GitHub") and trailing ellipses. */
function cleanTitle(title) {
  let t = cleanText(title);
  for (let i = 0; i < 3; i++) {
    const next = t
      .replace(TITLE_SITE_SUFFIX, '')
      .replace(/\s*[|\-–—]\s*professional profile\s*$/i, '')
      .replace(/\s*(\.{3}|…)\s*$/, '')
      .trim();
    if (next === t) break;
    t = next;
  }
  return t;
}

/* Common Vietnamese family names: a match on one of these alone does not prove an email belongs to someone */
const VN_SURNAMES = new Set([
  'nguyen', 'tran', 'le', 'pham', 'hoang', 'huynh', 'phan', 'vu', 'vo', 'dang', 'bui', 'do', 'ho', 'ngo',
  'duong', 'ly', 'truong', 'dinh', 'lam', 'mai', 'cao', 'luu', 'ha', 'ta', 'trinh', 'doan', 'van', 'thi'
]);

const FREE_MAIL_DOMAINS = /@(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|icloud|me|proton|protonmail|zoho|gmx|aol|yandex|mail)\.[a-z.]+$/i;

function nameTokens(name) {
  return normalizeText(name)
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

/**
 * Does the email's local part look like it belongs to this person?
 * Needs a given-name token (>=3 chars, not a common surname), or two name tokens together.
 */
function emailMatchesName(email, name) {
  const tokens = nameTokens(name);
  if (!tokens.length) return false;
  const local = normalizeText(email.split('@')[0]).replace(/[^a-z]/g, '');
  if (!local) return false;

  const strong = tokens.filter((t) => t.length >= 3 && !VN_SURNAMES.has(t));
  if (strong.some((t) => local.includes(t))) return true;

  const hits = tokens.filter((t) => t.length >= 3 && local.includes(t));
  if (hits.length >= 2) return true;

  // Initials + surname, e.g. "nhhminh" for "Nguyen Huu Hoang Minh", "tungnt" for "Thanh Tung Nguyen"
  const initials = tokens.map((t) => t[0]).join('');
  return initials.length >= 3 && (local.includes(initials) || local.includes([...initials].reverse().join('')));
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

// Title opens like a job ad. "em can tim viec" / "em can job" is a seeker, so those are excluded.
const RECRUIT_TITLE_RX =
  /\btuyen\b(?! sinh)|^\s*(\[[^\]]*\]\s*)?(tuyen|can tuyen|hiring|we are hiring|urgent hiring|tim kiem (?!viec|co hoi|job)|(em|minh|ben em|team em|cty|cong ty|anh|chi) can (?!tim|xin|job|viec|co hoi))/;
const RECRUIT_TEXT_RX =
  /\bluong (den|upto|up to|tu|toi|len den|thoa thuan)\b|\bup to \d+\s*(m|tr|trieu|\$|usd|k)\b|\b\d+\s*slots?\b|\bonboard (ngay|asap|som)\b|#(recruitment|hiring|tuyendung|vieclam|jobs?|hr)\b|\bheadhunt|\bjd\s*[:\-]|\bapply (now|tai|here)\b|\bung tuyen ngay\b|\bgui cv (ve|qua|toi)\b|\binbox (em|minh) (de|nhan) jd\b/;
const HR_EMAIL_RX = /^(hr|tuyendung|recruit\w*|career\w*|talent\w*|hiring|jobs?)[._\-0-9]|^(hr|tuyendung)\w*@/;

const HR_URL_PATTERNS = [
  /headhunt/i,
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

/**
 * Vietnamese mobile numbers in any common form: 0912345678, 0912.345.678, +84 912 345 678,
 * (+84) 968.126.242, +84 033 696 1996. Returned normalized as 0XXXXXXXXX with their position.
 */
function extractPhonesWithIndex(text) {
  const rx = /(?<![\d+])(?:\(?\+?84\)?[\s.\-]*0?|0)([35789](?:[\s.\-]?\d){8})(?![\d])/g;
  const out = [];
  const seen = new Set();
  let m;
  while ((m = rx.exec(String(text || '')))) {
    const phone = `0${m[1].replace(/\D/g, '')}`;
    if (phone.length !== 10 || /^0(\d)\1{8}$/.test(phone) || seen.has(phone)) continue;
    seen.add(phone);
    out.push({ phone, index: m.index });
  }
  return out;
}

function extractPhones(text) {
  return extractPhonesWithIndex(text).map((p) => p.phone);
}

function extractExperienceYears(normText) {
  // Only explicit experience phrases: a bare "3 nam" / "3 years" matches far too much
  // (job requirements, "sinh vien nam 3", project durations...).
  const patterns = [
    /(\d+(?:[.,]\d+)?)\s*\+?\s*(?:nam kinh nghiem|nam kn|years? of (?:professional |working |work |industry )?experience|yrs? of experience|years? exp\b|yrs? exp\b|(?:years?|yrs?) (?:in|at|with) )/i,
    /(?:kinh nghiem|experience|exp)\s*[:\-]?\s*(\d+(?:[.,]\d+)?)\s*\+?\s*(?:nam|years?|yrs?)\b/i,
    // "6+ years shipping ...", "over 6 years of programming experience", "7 years of React and TypeScript work"
    /(\d+(?:[.,]\d+)?)\s*\+?\s*(?:years?|yrs?|nam)\s+(?:of\s+)?(?:[a-z0-9.#/+&-]+\s+){0,5}?(?:experience|kinh nghiem|work|working|shipping|building|developing|programming|lam viec)\b/i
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

function seniorityFromKeywords(normText) {
  if (/\b(intern|internship|thuc tap|thuc tap sinh|final year student|sinh vien nam cuoi)\b/.test(normText)) return 'intern';
  if (/\b(tech lead|team lead|technical lead|principal|staff engineer|head of|director|engineering manager|truong nhom|truong phong)\b/.test(normText)) {
    return 'lead';
  }
  if (/\b(senior|sr\.?)\b/.test(normText)) return 'senior';
  if (/\b(middle|mid-level|mid level)\b/.test(normText)) return 'middle';
  if (/\b(junior|jr\.?)\b/.test(normText)) return 'junior';
  if (/\b(fresher|moi ra truong|new grad|recent graduate)\b/.test(normText)) return 'fresher';
  return null;
}

function seniorityFromYears(expYears) {
  if (expYears >= 5) return 'senior';
  if (expYears >= 2.5) return 'middle';
  if (expYears >= 1) return 'junior';
  return 'fresher';
}

/** The title (the person's headline) is trusted over the snippet; stated years beat a contradicting keyword. */
function detectSeniority(normText, expYears, normTitle = '') {
  const kw = seniorityFromKeywords(normTitle) || seniorityFromKeywords(normText);
  if (kw && expYears !== null) {
    const byYears = seniorityFromYears(expYears);
    if ((kw === 'intern' || kw === 'fresher') && expYears >= 2) return byYears;
    if ((kw === 'senior' || kw === 'lead') && expYears < 2) return byYears;
  }
  if (kw) return kw;

  if (expYears !== null) {
    return seniorityFromYears(expYears);
  }
  return 'unknown';
}

const NAME_NOISE_WORDS = /(^|[\s\-_])(cv|resume|résumé|curriculum vitae|profile|portfolio|hồ sơ|ho so)(?=[\s\-_]|$)/gi;
const NAME_LOWERCASE_PARTICLES = new Set(['de', 'da', 'van', 'von', 'der', 'den', 'la', 'le', 'di', 'du', 'dos', 'bin', 'binti']);
const LOCATION_WORDS = /\b(ho chi minh( city)?|hồ chí minh|hcmc?|ha ?noi|hà nội|da nang|đà nẵng|viet ?nam|việt nam)\b.*$/i;

const NON_NAME_WORDS_RX =
  /\b(executive|marketing|specialist|officer|assistant|accountant|accounting|sales|staff|coordinator|consultant|director|digital|content|seo|ebook|chapter|lesson|slides?|week|ke toan|nhan vien|chuyen vien|truong phong|thuc tap|tong hop|hanh chinh|nhan su|kinh doanh|tro ly|giam doc|services|consulting|media|position|overview|description|introduction|details|requirements|recruitment|vacancy|opening|opportunit\w*|program|training|policy|template|sample|form)\b/;

/** Reject anything that does not look like a person's name. */
function sanitizeName(raw) {
  if (!raw) return null;
  let n = cleanText(raw)
    .replace(/\.(pdf|docx?)$/i, '')
    .replace(/\([^)]*\)?/g, ' ') // nicknames "(Dylan)", also an unclosed "(Gnud"
    .replace(/^(about( me)?|giới thiệu|gioi thieu|hi,? i'?m|i'?m|hello,? i'?m|xin chào,? tôi là|tôi là)\s+/i, '')
    .replace(/['’]s\b/g, '')
    .replace(/[_]+/g, ' ')
    .replace(LOCATION_WORDS, '')
    .replace(NAME_NOISE_WORDS, ' ')
    .replace(/[,;:•·|()[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—.]+|[\s\-–—]+$/g, '')
    .trim();
  if (n.length < 2 || n.length > 50) return null;
  if (/[@/\\]|https?|www\.|\d{2,}/i.test(n)) return null;
  let words = n.split(' ');
  if (words.length > 6) return null;
  // Normalize ALL-CAPS / all-lowercase names: "TRAN CONG KHANH", "nguyen hoang phuc" -> "Tran Cong Khanh"
  if (n === n.toUpperCase() || n === n.toLowerCase()) {
    words = words.map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
    n = words.join(' ');
  }
  // Every word of a name starts with a capital letter ("The CEO in post", "khoa252000" are not names)
  if (words.some((w) => !/^\p{Lu}/u.test(w) && !NAME_LOWERCASE_PARTICLES.has(w.toLowerCase()))) return null;
  if (words[0] === 'The') return null;
  if (words.some((w) => /\p{Ll}\p{Lu}/u.test(w))) return null; // "TopDev", "VietnamITMarketR" are not people
  if (words.length < 2) return null; // a single word ("React", "Don", "Percy") is not a usable name
  if (
    /\b(developer|dev|engineer|engineering|designer|frontend|front-end|backend|back-end|fullstack|full-stack|full|stack|software|portfolio|lead|senior|junior|manager|intern|hiring|tuyen|tuyển|job|jobs|download|tải|group|nhóm|cong ty|công ty|company|team|co\.?|ltd|jsc|corp|inc|university|đại học|dai hoc|school|lab|labs|studio|agency|official|mục lục|muc luc|handbook|report|guide|book|information|course|react|vue|angular|node|python|java)\b/i.test(n)
  ) {
    return null;
  }
  // Non-IT job titles / document words ("Marketing Executive", "Ke Toan Tong Hop", "Digital Marketing Ebook")
  if (NON_NAME_WORDS_RX.test(normalizeText(n))) return null;
  return n;
}

function extractCandidateName(title, url, platform) {
  return sanitizeName(extractRawCandidateName(title, url, platform)) || nameFromTitleSegments(title);
}

/**
 * Fallback for portfolio/personal sites and new title formats: "Hoang Phuong | Frontend Developer",
 * "Developer | Portfolio: Tran Vu Duy", "Lead Engineer, BonBon - Nguyen Le Phong".
 * Takes the first segment that reads as a person's name (2-5 capitalised words, no job words).
 */
function nameFromTitleSegments(title) {
  const segments = cleanTitle(title).split(/\s*[|–—:·•]\s*|\s+-\s+|,\s+/);
  const names = segments.map(sanitizeName).filter((n) => n && n.split(' ').length <= 5);
  // A segment carrying a Vietnamese family name beats e.g. a company name ("BonBon Mobility")
  const vn = names.find((n) => nameTokens(n).some((t) => VN_SURNAMES.has(t) && t.length >= 2));
  return vn || names[0] || null;
}

function extractRawCandidateName(title, url, platform) {
  const rawTitle = cleanTitle(title);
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
      .split(/\s[-|–—•·]\s|[|–—•·]/)[0]
      .trim();
    if (cleaned.length >= 2 && cleaned.length <= 45) return cleaned;
  }

  // GitHub: "Full Name username" (current) or "username (Full Name) · GitHub" (older)
  if (platform === 'github') {
    const user = String(url || '').match(/github\.com\/([A-Za-z0-9-]+)/i)?.[1];
    if (user) {
      const words = rawTitle.split(/\s+/);
      if (words.length >= 2 && words[words.length - 1].toLowerCase() === user.toLowerCase()) {
        return words.slice(0, -1).join(' ');
      }
    }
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

/**
 * Keep only contacts that plausibly belong to the candidate. Search snippets often splice in
 * text from other people (a recruiter, a colleague, a company footer).
 * - Email whose local part matches the candidate's name: kept.
 * - Non-matching email on a company domain: dropped.
 * - Non-matching free-mail email: kept only for the candidate's own CV file (pdf/gdrive) or when no name is known.
 * - A phone printed right next to a dropped email belongs to that other person: dropped.
 * Dropped values go to `other_emails` / `other_phones` so nothing is silently lost.
 */
function attributeContacts(text, personalEmails, candidateName, platform) {
  const ownFile = platform === 'pdf' || platform === 'gdrive';
  const emails = [];
  const otherEmails = [];

  for (const email of personalEmails) {
    if (candidateName && emailMatchesName(email, candidateName)) emails.push(email);
    else if (!candidateName && FREE_MAIL_DOMAINS.test(email)) emails.push(email);
    else if (!candidateName && ownFile) emails.push(email);
    else if (candidateName && ownFile && FREE_MAIL_DOMAINS.test(email)) emails.push(email);
    else otherEmails.push(email);
  }

  const lower = text.toLowerCase();
  const otherEmailPos = otherEmails.map((e) => lower.indexOf(e)).filter((i) => i >= 0);
  const phones = [];
  const otherPhones = [];
  for (const { phone, index } of extractPhonesWithIndex(text)) {
    const nearOther = otherEmailPos.some((pos) => Math.abs(pos - index) <= 80);
    (nearOther ? otherPhones : phones).push(phone);
  }

  return { emails, phones, otherEmails, otherPhones };
}

// PDFs that are clearly not a person's CV: reports, theses, handbooks, official letters, catalogues
const NOT_CV_DOC_RX =
  /\b(muc luc|handbook|guide ?book|huong dan|giao trinh|bai giang|luan an|luan van|khoa luan|cong van|quyet dinh|thong bao|ke hoach|bao cao|annual report|report 20\d\d|proceedings|journal|tap chi|hoi thao|conference|lecture notes|catalog(ue)?|brochure|price list|bang gia|ho so nang luc|company profile|de thi|syllabus|tuyen sinh|chuong trinh dao tao|universal registration document|theory|thesis|dissertation|research paper|statutory accounts|offshore|khoa hoc|course|e-?book|chapter|lessons?|bai \d+|week \d+|tuan \d+|module \d+|slides?|workbook|tai lieu|mau cv|cv mau|cv templates?|job description|mo ta cong viec|jd)\b/;
// The file says it is a CV (title or file name)
const CV_TITLE_RX = /\b(cv|resume|curriculum vitae|so yeu ly lich|ho so (xin viec|ca nhan|ung vien))\b/;
// Sections a CV has; one generic word ("skills", "education") alone is not enough without a name
const CV_SECTION_RXS = [
  /\b(cv|resume|curriculum vitae|so yeu ly lich)\b/,
  /\b(work experience|professional experience|employment history|experience|kinh nghiem)\b/,
  /\b(education|hoc van|trinh do|bang cap)\b/,
  /\b(skills|ky nang)\b/,
  /\b(objective|muc tieu nghe nghiep|summary|about me|gioi thieu ban than)\b/,
  /\b(certificat\w*|chung chi|awards?|giai thuong|references|nguoi tham chieu|hobbies|so thich)\b/,
  /\b(date of birth|ngay sinh|gioi tinh|gender)\b/
];
// Employer-side wording of a job description (JD); two of them, or one strong one, mean "not a CV"
const JD_STRONG_RX = /\b(job description|mo ta cong viec|what we offer|why join us|quyen loi duoc huong|che do dai ngo|hinh thuc ung tuyen|ung tuyen ngay|apply now)\b/;
const JD_MARKER_RXS = [
  /\b(requirements?|qualifications)\b/,
  /\b(responsibilities)\b.*\b(requirements?|benefits)\b/,
  /\b(benefits|quyen loi|phuc loi)\b/,
  /\b(yeu cau (cong viec|ung vien)|yeu cau)\b\s*:/,
  /\b(salary range|luong thang 13|13th salary|bhxh|bao hiem xa hoi|thuong tet)\b/,
  /\b(nop ho so|han nop|gui cv)\b/
];
// Course material / teaching text
const LEARNING_TEXT_RX = /\b(learning objectives?|you will learn|skills you will gain|muc tieu (bai hoc|mon hoc|khoa hoc)|sau khi hoc|hoc vien se)\b/;
const IT_JOB_TITLE_RX = /\b(developer|engineer|designer|analyst|tester|qa|qc|devops|architect|programmer|lap trinh vien|ky su)\b/;

/**
 * For pdf/gdrive results: does this file look like a person's CV?
 * `titleMatchesQuery`: the title carries the searched keyword ("Tran Minh Anh - Ke toan" for "Kế toán").
 */
function looksLikeCvDocument(normTitle, normText, rawUrl, candidateName, hasContact, titleMatchesQuery = false) {
  let normUrl = '';
  try {
    normUrl = normalizeText(decodeURIComponent(rawUrl || ''));
  } catch (_) {
    normUrl = normalizeText(rawUrl || '');
  }
  const fileName = normUrl.split('?')[0].split('/').pop() || '';
  if (NOT_CV_DOC_RX.test(normTitle) || NOT_CV_DOC_RX.test(normUrl)) return false;

  const text = `${normTitle} ${normText}`;
  const jdHits = JD_MARKER_RXS.filter((rx) => rx.test(text)).length;
  if (JD_STRONG_RX.test(text) || jdHits >= 2 || LEARNING_TEXT_RX.test(text)) return false;

  // "_" counts as a word character for \b, so split file-style titles first ("marketing_resume.pdf")
  const spaced = (v) => v.replace(/[-_.]+/g, ' ');
  if (CV_TITLE_RX.test(spaced(normTitle)) || CV_TITLE_RX.test(spaced(fileName))) return true;

  const sections = CV_SECTION_RXS.filter((rx) => rx.test(normText)).length;
  if (candidateName) {
    // A file titled with a person's name. The X-Ray query already demanded "CV"/"Resume" wording,
    // and the snippet is only ~150 characters, so missing CV sections in it prove nothing.
    // With employer wording ("Requirements:") only contact details make it a CV.
    if (jdHits >= 1) return hasContact;
    return true;
  }
  // No name: needs real CV structure and no employer wording at all
  return jdHits === 0 && ((hasContact && sections >= 1) || sections >= 2);
}

// Not a candidate on profile/post sources: course ads, promotions, articles, resource repos
const PROMO_TEXT_RX =
  /\b(khoa hoc|dang ky ngay|dang ky khoa|hoc phi|uu dai|khuyen mai|giam \d+ ?%|giam gia|flash sale|webinar|livestream|xu huong|bi quyet|top \d+|tuyen sinh|free course|sign up|register now|enroll|trends? \d{4}|\d+ (tips|ways|xu huong|cach|meo))\b/;
const RESOURCE_REPO_RX =
  /(^|[\s/:_-])awesome([\s:_-]|$)|curated list|collection of|boilerplate|starter( kit)?\b|\btemplates?\b|\btutorials?\b|cheat ?sheet|\broadmap\b|interview questions/;

/**
 * Profile/post sources (not pdf/gdrive): is this clearly not a person looking for work?
 * Only for results without a candidate name and without job-seeking wording.
 */
function looksLikeNonCandidate(platform, normTitle, normText, rawUrl, candidateName, hasIntentSignal) {
  if (candidateName || hasIntentSignal) return false;
  if (platform === 'linkedin' && /linkedin\.com\/pulse\//i.test(rawUrl)) return true; // articles
  if (platform === 'github' && RESOURCE_REPO_RX.test(normTitle)) return true;
  return PROMO_TEXT_RX.test(`${normTitle} ${normText}`);
}

/* Whole-word matching of search terms (accent-insensitive): "Java" must not match "JavaScript", "AI" not "mail" */
function termRegex(term) {
  const t = normalizeText(term).trim();
  if (!t) return null;
  const esc = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s\\-_]+');
  const head = /^[a-z0-9]/.test(t) ? '(?<![a-z0-9])' : '';
  const tail = /[a-z0-9]$/.test(t) ? '(?:e?s|js|ers?|ing)?(?![a-z0-9])' : '';
  return new RegExp(head + esc + tail);
}

function termMatches(normText, term) {
  const rx = termRegex(term);
  return Boolean(rx && rx.test(normText));
}

// Words too common to prove a result is about the keyword ("React Developer" must not match any developer)
const GENERIC_TERMS = new Set([
  'developer', 'developers', 'dev', 'engineer', 'engineers', 'senior', 'junior', 'middle', 'mid', 'lead', 'intern',
  'fresher', 'manager', 'specialist', 'staff', 'executive', 'officer', 'it', 'software', 'web', 'nhan', 'vien',
  'chuyen', 'ky', 'su', 'lap', 'trinh'
]);

/**
 * Does the result carry the keyword? The search engine matched the full page/file, but we only see a
 * ~150-character snippet, so one distinctive word of any OR-alternative is enough ("Laravel" for
 * ("PHP Developer" OR "Backend Developer") "Laravel"). Generic words count only when the keyword has nothing else.
 */
function keywordInText(alternatives, normText) {
  return alternatives.some((alt) => {
    const distinctive = alt.filter((t) => !GENERIC_TERMS.has(normalizeText(t)));
    return (distinctive.length ? distinctive : alt).some((t) => termMatches(normText, t));
  });
}

/**
 * Keyword -> alternatives, each a list of words that must all appear.
 * "Digital Marketing" -> [[digital, marketing]]; "React OR Vue" -> [[react], [vue]]; "Kế toán, Excel" -> [[ke, toan, excel]]
 */
function keywordAlternatives(keyword) {
  const raw = String(keyword || '').trim();
  if (!raw) return [];
  return raw
    .split(/\s+OR\s+|\|/)
    .map((alt) =>
      alt
        .split(/[,\s]+/)
        .map((s) => s.replace(/["()]/g, '').trim())
        .filter((s) => s.length >= 2 && !/^(or|and)$/i.test(s))
    )
    .filter((alt) => alt.length > 0);
}

function analyzeCandidate(item, searchContext = {}) {
  item = {
    ...item,
    title: cleanTitle(item.title),
    snippet: cleanText(item.snippet),
    content: item.content ? cleanText(item.content) : item.content
  };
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
  const candidateName = extractCandidateName(item.title, item.url || item.source_url, item.platform);
  const attributed = attributeContacts(rawCombined, emailInfo.personal, candidateName, item.platform);
  const phones = attributed.phones;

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

  // Recruiting posts: "Tuyển ...", "[HCM] Em cần Fullstack ...", "lương đến 18 triệu", "3 slots", "#recruitment"
  const normTitleForHr = normalizeText(item.title || '');
  // On a profile/CV the snippet can quote someone else's job post (LinkedIn activity "#Hiring"),
  // so only the title counts there; posts (LinkedIn/Facebook) are judged on their whole text.
  const isPost = item.platform === 'linkedin' || item.platform === 'facebook';
  if (
    RECRUIT_TITLE_RX.test(normTitleForHr) ||
    RECRUIT_TEXT_RX.test(isPost ? normCombined : normTitleForHr) ||
    emailInfo.all.some((e) => HR_EMAIL_RX.test(e))
  ) {
    intentScore -= 35;
    isLikelyHR = true;
  }

  // Catch standalone "hiring" in title or HR/recruiter slugs in URL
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
  const kwAlternatives = keywordAlternatives(searchContext.keyword);
  const queryTerms = [...new Set(kwAlternatives.flat())];
  const requestedSkills = Array.isArray(searchContext.skills)
    ? searchContext.skills
    : String(searchContext.skills || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

  const allTargets = [...new Set([...queryTerms, ...requestedSkills])];
  let relevanceScore = 15; // default when no searchContext (e.g. /ingest)
  const matchedQueryTerms = [];

  const normTitleText = normalizeText(item.title || '');
  // null = no keyword given (/ingest); otherwise every word of at least one alternative must appear
  let keywordMatched = null;
  let titleMatchesQuery = false;

  if (allTargets.length > 0) {
    const normWithUrl = normalizeText(`${rawCombined} ${item.url || item.source_url || ''}`);
    for (const t of allTargets) {
      if (termMatches(normWithUrl, t)) {
        matchedQueryTerms.push(t);
      }
    }
    const ratio = matchedQueryTerms.length / allTargets.length;
    relevanceScore = Math.round(ratio * 25);
    // Title match bonus
    if (allTargets.some((t) => termMatches(normTitleText, t))) {
      relevanceScore = Math.min(25, relevanceScore + 4);
    }
    if (kwAlternatives.length > 0) {
      keywordMatched = keywordInText(kwAlternatives, normWithUrl);
      titleMatchesQuery = kwAlternatives.some((alt) => alt.every((t) => termMatches(normTitleText, t)));
    }
  }

  // 3. Freshness Score (0 - 15 pts)
  const freshnessScore = computeFreshnessScore(item.date || item.posted_at);

  // 4. Contact & Actionability Score (0 - 15 pts)
  let contactScore = 0;
  if (attributed.emails.length > 0) contactScore += 8;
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
  const seniority = detectSeniority(normCombined, expYears, normalizeText(item.title || ''));
  const skills = extractSkills(rawCombined, requestedSkills);
  const profiles = extractProfiles(rawCombined, item.url || item.source_url);
  const hasContact = attributed.emails.length > 0 || phones.length > 0;
  const rawUrlStr = String(item.url || item.source_url || '');
  const hasPdf =
    item.platform === 'pdf' ||
    item.platform === 'gdrive' ||
    /\.pdf(\?|$)/i.test(rawUrlStr) ||
    /[?&](cv|resume)=pdf/i.test(rawUrlStr) ||
    Boolean(profiles.cv_pdf || profiles.cv_drive);

  const isFile = item.platform === 'pdf' || item.platform === 'gdrive';
  let isCvDocument = null;
  let isNonCandidate = false;
  if (isFile) {
    isCvDocument = looksLikeCvDocument(normTitleText, normCombined, rawUrlStr, candidateName, hasContact, titleMatchesQuery);
  } else {
    // Job-seeking wording; "ứng tuyển" / "gửi CV" also appear in ads, so they do not count here
    const hasIntentSignal = matchedSignals.some((l) => !['Direct CV File', 'ứng tuyển', 'gửi CV'].includes(l));
    isNonCandidate = looksLikeNonCandidate(item.platform, normTitleText, normCombined, rawUrlStr, candidateName, hasIntentSignal);
  }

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
    // pdf/gdrive only: false = a document that is not a CV (report, thesis, handbook...); null for other sources
    is_cv_document: isCvDocument,
    // profile/post sources only: true = course ad, promotion, article or resource repo, not a person
    is_non_candidate: isNonCandidate,
    // false = the searched keyword (all its words) is not in the result; null when no keyword was given
    keyword_matched: keywordMatched,
    seniority,
    experience_years: expYears,
    skills,
    matched_signals: [...new Set(matchedSignals)],
    matched_query_terms: matchedQueryTerms,
    has_contact: hasContact,
    has_pdf: hasPdf,
    contacts: {
      emails: attributed.emails,
      phones,
      // Found in the same snippet but most likely someone else's (recruiter, colleague, company)
      other_emails: [...attributed.otherEmails, ...emailInfo.hrEmails],
      other_phones: attributed.otherPhones
    },
    profiles,
    images: Array.isArray(item.images) ? item.images : []
  };
}

module.exports = {
  analyzeCandidate,
  cleanText,
  cleanTitle,
  stripAccents
};
