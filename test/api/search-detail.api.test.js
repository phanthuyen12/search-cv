/**
 * API tests: X-Ray search (JSON + SSE), preview-query, cache, and /api/cv/detail.
 * SearXNG and target pages are local mock HTTP servers — no real network.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('net');
const { startServer, startMock, login } = require('../helpers/sandbox');

const ITEMS = [
  {
    title: 'Nguyen Van An - React Developer',
    url: 'https://www.linkedin.com/posts/nguyenvanan_react-activity-1',
    content: 'Mình đang tìm việc React Developer 3 năm kinh nghiệm tại Hồ Chí Minh. Liên hệ nguyenvanan.qa@gmail.com',
    publishedDate: null
  },
  {
    title: 'Le Thi Cam - React Frontend',
    url: 'https://www.linkedin.com/posts/lethicam_react-activity-2',
    content: 'Open to work: React frontend developer, 2 năm kinh nghiệm.',
    publishedDate: null
  },
  {
    title: 'Công ty ABC tuyển dụng React Developer',
    url: 'https://www.linkedin.com/posts/abc-corp_hiring-3',
    content: 'Chúng tôi đang tuyển dụng React Developer, gửi CV về hr@abc-corp.vn. We are hiring!',
    publishedDate: null
  },
  {
    title: 'Tran Thi Binh',
    url: 'https://www.linkedin.com/posts/ttb_java-4',
    content: 'Looking for Java backend job',
    publishedDate: null
  }
];

// Search for "Marketing": job descriptions, course material and articles mixed with one real CV
const MARKETING_ITEMS = [
  {
    title: 'Marketing Executive',
    url: 'https://acme.example/files/marketing-executive.pdf',
    content: 'Responsibilities: plan campaigns. Requirements: Bachelor degree. Skills: SEO. Benefits: 13th salary.',
    publishedDate: null
  },
  {
    title: 'Digital Marketing - Week 3',
    url: 'https://uni.example/slides/digital-marketing-week3.pdf',
    content: 'Learning objective: understand SEO. Skills you will gain: content.',
    publishedDate: null
  },
  {
    title: 'Trần Minh Anh - Marketing tổng hợp',
    url: 'https://site.example/tran-minh-anh.pdf',
    content: 'Marketing tổng hợp, chạy quảng cáo Facebook, SEO',
    publishedDate: null
  },
  {
    title: '5 xu hướng Marketing 2026',
    url: 'https://www.linkedin.com/pulse/5-xu-huong-marketing-2026-abc',
    content: 'Marketing đang thay đổi nhanh chóng với AI',
    publishedDate: null
  }
];

function searxHandler(req, res) {
  const u = new URL(req.url, 'http://x');
  const q = u.searchParams.get('q') || '';
  if (q.includes('FAILME')) {
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    return res.end('engine down');
  }
  const page = parseInt(u.searchParams.get('pageno') || '1', 10);
  res.writeHead(200, { 'Content-Type': 'application/json' });
  const list = q.includes('Marketing') ? MARKETING_ITEMS : ITEMS;
  res.end(JSON.stringify({ results: page === 1 ? list : [] }));
}

test.describe('Search API (SearXNG mock)', () => {
  let srv;
  let searx;
  let cookie;
  const H = () => ({ Cookie: cookie });
  const get = (p) => fetch(`${srv.base}${p}`, { headers: H() });

  test.before(async () => {
    searx = await startMock(searxHandler);
    srv = await startServer({ SEARXNG_URL: searx.url });
    cookie = await login(srv.base);
  });
  test.after(async () => {
    await srv.stop();
    await searx.close();
  });

  test('TC-SEARCH-001 thiếu q -> 400', async () => {
    const r = await get('/api/cv/search');
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /q=/);
    assert.equal((await get('/api/cv/search?q=%20%20')).status, 400);
  });

  test('TC-SEARCH-002 platforms rỗng (",") -> 400', async () => {
    assert.equal((await get('/api/cv/search?q=React&platforms=,')).status, 400);
  });

  test('TC-SEARCH-003 không có phiên/key -> 401', async () => {
    assert.equal((await fetch(`${srv.base}/api/cv/search?q=React`)).status, 401);
  });

  test('TC-SEARCH-004 tìm kiếm: lọc bài HR + không liên quan, đủ trường hợp đồng', async () => {
    const r = await get('/api/cv/search?q=React&platforms=linkedin&nocache=true');
    assert.equal(r.status, 200);
    const b = await r.json();
    assert.equal(b.ok, true);
    const urls = b.results.map((x) => x.url);
    assert.ok(urls.includes(ITEMS[0].url));
    assert.ok(!urls.includes(ITEMS[2].url), 'bài HR phải bị lọc mặc định');
    assert.ok(!urls.includes(ITEMS[3].url), 'bài không liên quan phải bị lọc');
    assert.ok(b.filtered_out >= 2);
    assert.equal(b.total, b.results.length);
    assert.equal(b.links_verified, false);
    assert.match(b.queries.linkedin, /site:linkedin\.com\/posts\//);
    for (const k of ['facets', 'next_cursor', 'has_more', 'requested_limit', 'took_ms']) assert.ok(k in b, k);
    // sorted by score desc
    const scores = b.results.map((x) => x.active_score);
    assert.deepEqual(scores, [...scores].sort((a, c) => c - a));
  });

  test('TC-SEARCH-005 hide_hr=false -> bài HR được giữ lại', async () => {
    const b = await (await get('/api/cv/search?q=React&platforms=linkedin&hide_hr=false&nocache=true')).json();
    assert.ok(b.results.some((x) => x.url === ITEMS[2].url));
  });

  test('TC-SEARCH-006 limit=1 -> 1 kết quả, has_more=true, next_cursor dạng "si:page"', async () => {
    const b = await (await get('/api/cv/search?q=React&platforms=linkedin&limit=1&nocache=true')).json();
    assert.equal(b.total, 1);
    assert.equal(b.requested_limit, 1);
    assert.equal(b.has_more, true);
    assert.match(b.next_cursor, /^\d+:\d+$/);
  });

  test('TC-SEARCH-007 biên limit: "abc" -> 20, 99999 -> 10000, 0 -> 1', async () => {
    const lim = async (v) => (await (await get(`/api/cv/search?q=React&platforms=linkedin&limit=${v}`)).json()).requested_limit;
    assert.equal(await lim('abc'), 20);
    assert.equal(await lim('99999'), 10000);
    assert.equal(await lim('0'), 1);
  });

  test('TC-SEARCH-008 cache: lần 2 giống hệt -> cached=true, không gọi SearXNG; nocache gọi lại; admin xoá cache', async () => {
    const q = '/api/cv/search?q=Vue&platforms=linkedin';
    await get(q);
    const before = searx.requests.length;
    const b2 = await (await get(q)).json();
    assert.equal(b2.cached, true);
    assert.equal(searx.requests.length, before);
    await get(`${q}&nocache=true`);
    assert.equal(searx.requests.length, before + 1);
    const clr = await (await fetch(`${srv.base}/api/admin/cache/clear`, { method: 'POST', headers: H() })).json();
    assert.ok(clr.cleared >= 1);
    const b3 = await (await get(q)).json();
    assert.equal(b3.cached, false);
  });

  test('TC-SEARCH-009 save=true lưu vào kho; only_new=true bỏ qua người đã lưu', async () => {
    const b = await (await get('/api/cv/search?q=React&platforms=linkedin&save=true&nocache=true')).json();
    assert.ok(b.saved && b.saved.inserted >= 1);
    const saved = await (await get('/api/cv/saved')).json();
    assert.ok(saved.results.some((x) => x.url === ITEMS[0].url));
    const n = await (await get('/api/cv/search?q=React&platforms=linkedin&only_new=true')).json();
    assert.equal(n.total, 0);
    assert.ok(n.skipped_duplicates >= 1);
  });

  test('TC-SEARCH-010 SearXNG lỗi 500 -> API vẫn 200, errors có thông tin, results rỗng', async () => {
    const r = await get('/api/cv/search?q=FAILME&platforms=linkedin&nocache=true');
    assert.equal(r.status, 200);
    const b = await r.json();
    assert.equal(b.total, 0);
    assert.ok(Array.isArray(b.errors) && b.errors[0].error.includes('SearXNG 500'));
  });

  test('TC-SEARCH-011 min_score=100 -> 0 kết quả, filtered_out tăng', async () => {
    const b = await (await get('/api/cv/search?q=React&platforms=linkedin&min_score=100&nocache=true')).json();
    assert.equal(b.total, 0);
    assert.ok(b.filtered_out >= 1);
  });

  test('TC-SEARCH-012 SSE: header event-stream, có sự kiện log, batch, done', async () => {
    const r = await get('/api/cv/search-stream?q=React&platforms=linkedin&nocache=true');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/event-stream/);
    const text = await r.text();
    const events = [...text.matchAll(/^event: (\w+)$/gm)].map((m) => m[1]);
    assert.ok(events.includes('log'));
    assert.ok(events.includes('batch'));
    assert.equal(events.at(-1), 'done');
    const done = JSON.parse(text.trim().split('\n').at(-1).replace(/^data: /, ''));
    assert.equal(done.ok, true);
    assert.equal(done.total, done.results.length);
  });

  test('TC-SEARCH-013 SSE thiếu q -> 400 JSON', async () => {
    const r = await get('/api/cv/search-stream');
    assert.equal(r.status, 400);
    assert.equal((await r.json()).ok, false);
  });

  test('TC-SEARCH-014 preview-query: chỉ trả query cho nền tảng được chọn; chưa auth -> 401', async () => {
    const b = await (await get('/api/cv/preview-query?q=Java&platforms=linkedin,github&exclude=intern')).json();
    assert.deepEqual(Object.keys(b.queries).sort(), ['github', 'linkedin']);
    assert.ok(b.queries.github.includes('site:github.com'));
    assert.ok(b.queries.linkedin.includes('-"intern"'));
    assert.equal((await fetch(`${srv.base}/api/cv/preview-query`)).status, 401);
  });

  const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);

  test('TC-SEARCH-015 filter_reasons: đếm theo lý do, tổng = filtered_out', async () => {
    const b = await (await get('/api/cv/search?q=React&platforms=linkedin&nocache=true')).json();
    assert.ok(b.filter_reasons.hr >= 1, JSON.stringify(b.filter_reasons));
    assert.ok(b.filter_reasons.no_keyword >= 1, JSON.stringify(b.filter_reasons));
    assert.equal(sum(b.filter_reasons), b.filtered_out);
  });

  test('TC-SEARCH-016 has_contact=true: ứng viên không có liên hệ được đếm là no_contact', async () => {
    const b = await (await get('/api/cv/search?q=React&platforms=linkedin&has_contact=true&nocache=true')).json();
    assert.ok(b.results.every((x) => x.has_contact));
    assert.ok(b.filter_reasons.no_contact >= 1, JSON.stringify(b.filter_reasons));
    assert.equal(sum(b.filter_reasons), b.filtered_out);
  });

  test('TC-SEARCH-017 SSE: log ghi rõ lý do lọc; done có filter_reasons', async () => {
    const text = await (await get('/api/cv/search-stream?q=React&platforms=linkedin&nocache=true')).text();
    assert.match(text, /Lọc rác: \d+ \([^)]*bài HR tuyển dụng \d+/);
    assert.match(text, /Tổng đã lọc \d+: [^"]*không khớp từ khoá \d+/);
    const done = JSON.parse(text.trim().split('\n').at(-1).replace(/^data: /, ''));
    assert.equal(sum(done.filter_reasons), done.filtered_out);
  });

  test('TC-SEARCH-019 lọc rác: JD/slide PDF -> not_cv, bài LinkedIn Pulse -> not_person, CV ngành ngoài IT được giữ', async () => {
    // One search per source: a URL already seen under another source is counted only once (as wrong_source)
    const pdf = await (await get('/api/cv/search?q=Marketing&platforms=pdf&nocache=true')).json();
    assert.deepEqual(pdf.results.map((x) => x.url), ['https://site.example/tran-minh-anh.pdf'], JSON.stringify(pdf.filter_reasons));
    assert.equal(pdf.filter_reasons.not_cv, 2, JSON.stringify(pdf.filter_reasons));
    assert.equal(sum(pdf.filter_reasons), pdf.filtered_out);
    const li = await (await get('/api/cv/search?q=Marketing&platforms=linkedin&nocache=true')).json();
    assert.equal(li.results.length, 0, JSON.stringify(li.results.map((x) => x.url)));
    assert.equal(li.filter_reasons.not_person, 1, JSON.stringify(li.filter_reasons));
  });

  test('TC-SEARCH-020 từ khoá khớp nguyên từ: "Java" không khớp bài chỉ có JavaScript', async () => {
    const b = await (await get('/api/cv/search?q=Java&platforms=linkedin&nocache=true')).json();
    assert.ok(b.results.every((x) => !/javascript/i.test(x.snippet) || /\bjava\b/i.test(x.snippet)));
    assert.ok(b.results.some((x) => x.url.includes('ttb_java-4')), 'bài "Java backend" phải được giữ');
  });
});

test.describe('Search API — SearXNG không chạy', () => {
  let srv;
  let cookie;
  let downUrl;
  test.before(async () => {
    // A port that was just free and is now closed: connection refused, like SearXNG not started
    const port = await new Promise((r) => {
      const t = net.createServer().listen(0, '127.0.0.1', () => {
        const p = t.address().port;
        t.close(() => r(p));
      });
    });
    downUrl = `http://127.0.0.1:${port}`;
    srv = await startServer({ SEARXNG_URL: downUrl });
    cookie = await login(srv.base);
  });
  test.after(async () => srv.stop());

  test('TC-SEARCH-018 lỗi kết nối SearXNG nêu rõ địa chỉ và cách khắc phục (không còn "fetch failed")', async () => {
    const b = await (await fetch(`${srv.base}/api/cv/search?q=React&platforms=linkedin&nocache=true`, { headers: { Cookie: cookie } })).json();
    assert.equal(b.total, 0);
    const msg = b.errors[0].error;
    assert.ok(msg.startsWith(`SearXNG ${downUrl} không kết nối được (ECONNREFUSED)`), msg);
    assert.match(msg, /docker compose up -d/);
    const sse = await (await fetch(`${srv.base}/api/cv/search-stream?q=React&platforms=linkedin&nocache=true`, { headers: { Cookie: cookie } })).text();
    assert.ok(sse.includes(`⚠ SearXNG ${downUrl} không kết nối được`));
    assert.doesNotMatch(sse, /⚠ fetch failed/);
  });
});

test.describe('Detail API (trang đích mock)', () => {
  let srv;
  let target;
  let cookie;
  const get = (p) => fetch(`${srv.base}${p}`, { headers: { Cookie: cookie } });

  test.before(async () => {
    target = await startMock((req, res) => {
      if (req.url === '/profile') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(
          '<html><head><title>Nguyen Van An | React Dev</title><meta name="description" content="React developer open to work">' +
            '<script>var secret="SCRIPT_SHOULD_NOT_APPEAR"</script></head><body><p>Tôi đang tìm việc React. Email nguyenvanan.qa@gmail.com</p></body></html>'
        );
      }
      if (req.url === '/cv.pdf') {
        res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': '18' });
        return res.end('%PDF-1.4 synthetic');
      }
      res.writeHead(404);
      res.end('not found');
    });
    srv = await startServer();
    cookie = await login(srv.base);
  });
  test.after(async () => {
    await srv.stop();
    await target.close();
  });

  test('TC-DETAIL-001 thiếu url hoặc không phải http(s) -> 400', async () => {
    assert.equal((await get('/api/cv/detail')).status, 400);
    assert.equal((await get('/api/cv/detail?url=ftp://example.com/x')).status, 400);
    assert.equal((await get('/api/cv/detail?url=javascript:alert(1)')).status, 400);
  });

  test('TC-DETAIL-002 trang HTML -> fetched, title, description, extracted; bỏ nội dung <script>', async () => {
    const b = await (await get(`/api/cv/detail?url=${encodeURIComponent(`${target.url}/profile`)}`)).json();
    assert.equal(b.fetched, true);
    assert.equal(b.is_pdf, false);
    assert.equal(b.page_title, 'Nguyen Van An | React Dev');
    assert.equal(b.page_description, 'React developer open to work');
    assert.ok(b.extracted && typeof b.extracted.active_score === 'number');
    assert.ok(!b.content_preview.includes('SCRIPT_SHOULD_NOT_APPEAR'));
  });

  test('TC-DETAIL-003 trang đích 404 -> ok:true, fetched:false, http_status=404', async () => {
    const b = await (await get(`/api/cv/detail?url=${encodeURIComponent(`${target.url}/missing`)}`)).json();
    assert.equal(b.ok, true);
    assert.equal(b.fetched, false);
    assert.equal(b.http_status, 404);
  });

  test('TC-DETAIL-004 PDF -> is_pdf=true, size_bytes từ Content-Length', async () => {
    const b = await (await get(`/api/cv/detail?url=${encodeURIComponent(`${target.url}/cv.pdf`)}`)).json();
    assert.equal(b.is_pdf, true);
    assert.equal(b.size_bytes, 18);
  });

  test('TC-DETAIL-005 không kết nối được -> fetched:false, có note, không 500', async () => {
    const r = await get(`/api/cv/detail?url=${encodeURIComponent('http://127.0.0.1:9/x')}`);
    assert.equal(r.status, 200);
    const b = await r.json();
    assert.equal(b.fetched, false);
    assert.match(b.note, /Không đọc trực tiếp được/);
  });

  test('TC-DETAIL-006 chặn SSRF tới địa chỉ nội bộ (loopback / private / metadata)', { skip: 'NEEDS_CLARIFICATION: chưa có yêu cầu chặn SSRF — xem BUG-006' }, () => {});
});
