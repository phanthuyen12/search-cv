/**
 * Unit tests for pure modules: cache, analyzer, xray query builder, auth helpers.
 * Case IDs map to qa/test-cases.md.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { ROOT } = require('../helpers/sandbox');

const src = (m) => require(path.join(ROOT, 'src', m));

// ---------------- CACHE ----------------
test.describe('Cache (src/cache.js)', () => {
  const TTLCache = src('cache').constructor;

  test('TC-CACHE-001 get trả về giá trị đã set, tính hit/miss và hit_rate', () => {
    const c = new TTLCache({ maxEntries: 5, defaultTtlMs: 60000 });
    assert.equal(c.get('missing'), null);
    c.set('k', [1, 2]);
    assert.deepEqual(c.get('k'), [1, 2]);
    const s = c.stats();
    assert.equal(s.entries, 1);
    assert.equal(s.hits, 1);
    assert.equal(s.misses, 1);
    assert.equal(s.hit_rate, 50);
  });

  test('TC-CACHE-002 mục hết hạn TTL bị xoá và tính là miss', async () => {
    const c = new TTLCache({ maxEntries: 5, defaultTtlMs: 60000 });
    c.set('k', 'v', 5);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(c.get('k'), null);
    assert.equal(c.stats().entries, 0);
  });

  test('TC-CACHE-003 vượt maxEntries thì loại mục ít dùng gần đây nhất (LRU)', () => {
    const c = new TTLCache({ maxEntries: 2, defaultTtlMs: 60000 });
    c.set('a', 1);
    c.set('b', 2);
    c.get('a'); // a mới dùng -> b là cũ nhất
    c.set('c', 3);
    assert.equal(c.get('b'), null);
    assert.equal(c.get('a'), 1);
    assert.equal(c.get('c'), 3);
  });

  test('TC-CACHE-004 clear() trả về số mục đã xoá', () => {
    const c = new TTLCache();
    c.set('a', 1);
    c.set('b', 2);
    assert.equal(c.clear(), 2);
    assert.equal(c.stats().entries, 0);
  });
});

// ---------------- ANALYZER ----------------
test.describe('Analyzer (src/analyzer.js)', () => {
  const { analyzeCandidate } = src('analyzer');

  test('TC-ANL-001 bài tìm việc: trích tên, email khớp tên, SĐT VN, has_contact, điểm 0-100', () => {
    const c = analyzeCandidate(
      {
        title: 'Nguyen Van An - React Developer',
        url: 'https://www.linkedin.com/posts/nguyenvanan_react-activity-1',
        snippet: 'Mình đang tìm việc React Developer 3 năm kinh nghiệm. Liên hệ nguyenvanan.qa@gmail.com, 0912 345 678',
        platform: 'linkedin',
        date: new Date().toISOString()
      },
      { keyword: 'React', location: 'Ho Chi Minh' }
    );
    assert.equal(c.candidate_name, 'Nguyen Van An');
    assert.deepEqual(c.contacts.emails, ['nguyenvanan.qa@gmail.com']);
    assert.deepEqual(c.contacts.phones, ['0912345678']);
    assert.equal(c.has_contact, true);
    assert.equal(c.is_likely_hr, false);
    assert.equal(c.experience_years, 3);
    assert.ok(c.active_score >= 0 && c.active_score <= 100);
    assert.ok(c.score_breakdown.relevance > 0);
  });

  test('TC-ANL-002 bài HR tuyển dụng bị gắn is_likely_hr và điểm bị chặn <= 25', () => {
    const c = analyzeCandidate(
      {
        title: 'Công ty ABC tuyển dụng React Developer',
        url: 'https://www.linkedin.com/posts/abc-corp_hiring-1',
        snippet: 'Chúng tôi đang tuyển dụng React Developer, gửi CV về hr@abc-corp.vn. We are hiring!',
        platform: 'linkedin'
      },
      { keyword: 'React' }
    );
    assert.equal(c.is_likely_hr, true);
    assert.ok(c.active_score <= 25);
    assert.ok(c.contacts.other_emails.includes('hr@abc-corp.vn'));
  });

  test('TC-ANL-003 không khớp từ khoá thì relevance = 0', () => {
    const c = analyzeCandidate(
      { title: 'Tran Thi Binh', url: 'https://www.linkedin.com/posts/ttb_java-1', snippet: 'Looking for Java backend job', platform: 'linkedin' },
      { keyword: 'React' }
    );
    assert.equal(c.score_breakdown.relevance, 0);
  });

  test('TC-ANL-004 item ingest chỉ có source_url vẫn được dùng làm url; thiếu platform -> unknown', () => {
    const c = analyzeCandidate({ source_url: 'https://example.com/cv/le-van-c', title: 'Le Van C CV' });
    assert.equal(c.url, 'https://example.com/cv/le-van-c');
    assert.equal(c.platform, 'unknown');
  });

  test('TC-ANL-005 URL .pdf được đánh dấu has_pdf', () => {
    const c = analyzeCandidate({ url: 'https://example.com/files/cv-nguyen-van-an.pdf', title: 'CV Nguyen Van An', platform: 'pdf' });
    assert.equal(c.has_pdf, true);
  });
});

// ---------------- XRAY ----------------
test.describe('X-Ray query builder (src/xray.js)', () => {
  const { buildXrayQuery, isPersonalPageUrl, SUPPORTED_PLATFORMS, freshnessCutoff } = src('xray');

  test('TC-XRAY-001 mỗi nền tảng sinh toán tử site:/filetype: đúng và chứa từ khoá', () => {
    const expect = {
      linkedin: 'site:linkedin.com/posts/',
      linkedin_profile: 'site:linkedin.com/in/',
      facebook: 'site:facebook.com/groups/',
      github: 'site:github.com',
      pdf: 'filetype:pdf',
      gdrive: 'site:drive.google.com/file/d/'
    };
    for (const p of SUPPORTED_PLATFORMS) {
      const q = buildXrayQuery({ keyword: 'React', location: '', platform: p });
      assert.match(q, /React/i, `${p}: thiếu từ khoá`);
      if (expect[p]) assert.ok(q.includes(expect[p]), `${p}: thiếu ${expect[p]} trong "${q}"`);
    }
  });

  test('TC-XRAY-002 exclude sinh -"term" và loại dấu " khỏi term; mode active thêm lọc HR', () => {
    const q = buildXrayQuery({ keyword: 'Java', platform: 'linkedin', exclude: ['intern', 'bad"term'], mode: 'active' });
    assert.ok(q.includes('-"intern"'));
    assert.ok(q.includes('-"badterm"'));
    assert.ok(q.includes('-"tuyển dụng"'));
  });

  test('TC-XRAY-003 isPersonalPageUrl loại trang việc làm / mạng xã hội / URL hỏng', () => {
    assert.equal(isPersonalPageUrl('https://nguyenvanan.dev/'), true);
    assert.equal(isPersonalPageUrl('https://www.topcv.vn/cv/abc'), false);
    assert.equal(isPersonalPageUrl('https://someco.com/careers/react'), false);
    assert.equal(isPersonalPageUrl('not a url'), false);
  });

  test('TC-XRAY-004 freshnessCutoff: any -> rỗng, week -> YYYY-MM-DD cách 7 ngày', () => {
    assert.equal(freshnessCutoff('any'), '');
    const d = freshnessCutoff('week');
    assert.match(d, /^\d{4}-\d{2}-\d{2}$/);
    const diffDays = Math.round((Date.now() - Date.parse(d)) / 86400000);
    assert.ok(diffDays >= 7 && diffDays <= 8);
  });
});

// ---------------- AUTH (unit) ----------------
test.describe('Auth helpers (src/auth.js)', () => {
  const ENV = { HUB_USERNAME: 'qa_admin', HUB_PASSWORD: 'qa-pass', SESSION_SECRET: 'x'.repeat(40) };
  let saved;
  test.beforeEach(() => {
    saved = { ...process.env };
    Object.assign(process.env, ENV);
  });
  test.afterEach(() => {
    for (const k of Object.keys(ENV)) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });
  const auth = src('auth');

  const cookieFrom = (res) => res.headers['Set-Cookie'].split(';')[0];
  const fakeRes = () => {
    const r = { headers: {}, setHeader: (k, v) => (r.headers[k] = v) };
    return r;
  };

  test('TC-AUTH-U01 token hợp lệ -> getSession trả về user; token bị sửa chữ ký -> null', () => {
    const res = fakeRes();
    auth.setSessionCookie({ headers: {} }, res, 'qa_admin');
    const cookie = cookieFrom(res);
    assert.equal(auth.getSession({ headers: { cookie } }).u, 'qa_admin');
    const tampered = cookie.slice(0, -2) + (cookie.endsWith('AA') ? 'BB' : 'AA');
    assert.equal(auth.getSession({ headers: { cookie: tampered } }), null);
  });

  test('TC-AUTH-U02 đổi HUB_USERNAME làm phiên cũ mất hiệu lực', () => {
    const res = fakeRes();
    auth.setSessionCookie({ headers: {} }, res, 'qa_admin');
    process.env.HUB_USERNAME = 'other_admin';
    assert.equal(auth.getSession({ headers: { cookie: cookieFrom(res) } }), null);
  });

  test('TC-AUTH-U03 phiên hết hạn (TTL) -> null', () => {
    process.env.SESSION_TTL_HOURS = '-1';
    try {
      const res = fakeRes();
      auth.setSessionCookie({ headers: {} }, res, 'qa_admin');
      assert.equal(auth.getSession({ headers: { cookie: cookieFrom(res) } }), null);
    } finally {
      delete process.env.SESSION_TTL_HOURS;
    }
  });

  test('TC-AUTH-U04 cookie mã hoá % hỏng không được làm getSession ném lỗi', () => {
    assert.doesNotThrow(() => auth.getSession({ headers: { cookie: 'hub_session=%E0%A4%A' } }));
    assert.equal(auth.getSession({ headers: { cookie: 'hub_session=%E0%A4%A' } }), null);
  });

  test('TC-AUTH-U05 SESSION_SECRET < 32 ký tự -> isConfigured false, getSession null', () => {
    process.env.SESSION_SECRET = 'short';
    assert.equal(auth.isConfigured(), false);
    assert.equal(auth.getSession({ headers: { cookie: 'hub_session=a.b' } }), null);
  });

  test('TC-AUTH-U06 cookie có cờ HttpOnly, SameSite=Lax; Secure khi x-forwarded-proto=https', () => {
    const r1 = fakeRes();
    auth.setSessionCookie({ headers: {} }, r1, 'qa_admin');
    assert.match(r1.headers['Set-Cookie'], /HttpOnly/);
    assert.match(r1.headers['Set-Cookie'], /SameSite=Lax/);
    assert.doesNotMatch(r1.headers['Set-Cookie'], /Secure/);
    const r2 = fakeRes();
    auth.setSessionCookie({ headers: { 'x-forwarded-proto': 'https' } }, r2, 'qa_admin');
    assert.match(r2.headers['Set-Cookie'], /Secure/);
  });
});
