/**
 * API tests: Serper.dev provider (Google results over JSON API).
 * SERPER_URL points at a local mock — no real key, no request to serper.dev.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const net = require('net');
const { startServer, login } = require('../helpers/sandbox');

const FAKE_KEY = 'qa-fake-serper-key';
const ORGANIC = [
  {
    title: 'Nguyen Van An - React Developer',
    link: 'https://www.linkedin.com/posts/nguyenvanan_react-activity-1',
    snippet: 'Mình đang tìm việc React Developer 3 năm kinh nghiệm. Liên hệ nguyenvanan.qa@gmail.com',
    position: 1
  },
  {
    title: 'Le Thi Cam - React Frontend',
    link: 'https://www.linkedin.com/posts/lethicam_react-activity-2',
    snippet: 'Open to work: React frontend developer',
    date: '2 days ago',
    position: 2
  },
  { title: 'bad', link: 'javascript:alert(1)', snippet: 'React', position: 3 }
];

/** Mock of POST https://google.serper.dev/search that records headers + JSON body. */
async function startSerperMock(reply) {
  const calls = [];
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      let body = null;
      try {
        body = JSON.parse(raw);
      } catch (_) {
        /* keep null */
      }
      calls.push({ method: req.method, key: req.headers['x-api-key'], type: req.headers['content-type'], body });
      const [status, payload] = reply(body, req.headers['x-api-key']);
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${srv.address().port}/search`, calls, close: () => new Promise((r) => srv.close(r)) };
}

const ok = () => [200, { organic: ORGANIC, credits: 1 }];

function closedPortUrl() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(`http://127.0.0.1:${port}`));
    });
  });
}

async function withServer(env, fn) {
  const srv = await startServer(env);
  try {
    const cookie = await login(srv.base);
    const get = async (p) => (await fetch(`${srv.base}${p}`, { headers: { Cookie: cookie } })).json();
    await fn({ srv, get });
  } finally {
    await srv.stop();
  }
}

test.describe('Google redirect links (src/xray.js resolveRedirects)', () => {
  const { resolveRedirects, normalizeUrlForDedup } = require('../../src/xray');
  const GOTO_A = 'https://www.google.com/goto?url=CAESaaaa';
  const GOTO_B = 'https://www.google.com/goto?url=CAESbbbb';

  test('TC-SERPER-008 goto: 302 -> thay bằng link thật; trang trung gian -> giữ link goto, đánh dấu', async () => {
    const realFetch = global.fetch;
    global.fetch = async (url, opts) => {
      assert.equal(opts.redirect, 'manual');
      if (url === GOTO_A) return new Response(null, { status: 302, headers: { Location: 'https://dev.example/cv.pdf' } });
      return new Response('<html><title>Google</title></html>', { status: 200 });
    };
    try {
      const out = await resolveRedirects([
        { url: GOTO_A, title: 'A' },
        { url: GOTO_B, title: 'B' },
        { url: 'https://plain.example/x.pdf', title: 'C' }
      ]);
      assert.equal(out[0].url, 'https://dev.example/cv.pdf');
      assert.equal(out[0].redirect_url, GOTO_A);
      assert.equal(out[1].url, GOTO_B);
      assert.equal(out[1].unresolved_redirect, true);
      assert.equal(out[2].url, 'https://plain.example/x.pdf');
    } finally {
      global.fetch = realFetch;
    }
  });

  test('TC-SERPER-009 khoá chống trùng giữ token của link goto (không gộp mọi link goto làm một)', () => {
    assert.notEqual(normalizeUrlForDedup(GOTO_A), normalizeUrlForDedup(GOTO_B));
    assert.equal(normalizeUrlForDedup('https://Dev.example/CV.pdf?x=1'), 'https://dev.example/cv.pdf');
  });
});

test.describe('Serper provider (mock)', () => {
  test('TC-SERPER-001 SEARCH_PROVIDER=serper: POST đúng header/body, map organic, bỏ URL không phải http(s)', async () => {
    const serper = await startSerperMock(ok);
    try {
      await withServer({ SEARCH_PROVIDER: 'serper', SERPER_URL: serper.url, SERPER_API_KEY: FAKE_KEY }, async ({ get }) => {
        const b = await get('/api/cv/search?q=React&platforms=linkedin&freshness=any&nocache=true');
        assert.deepEqual(b.results.map((x) => x.url).sort(), ORGANIC.slice(0, 2).map((x) => x.link).sort());
        const c = serper.calls[0];
        assert.equal(c.method, 'POST');
        assert.equal(c.key, FAKE_KEY);
        assert.match(c.type, /application\/json/);
        assert.match(c.body.q, /site:linkedin\.com\/posts/);
        assert.doesNotMatch(c.body.q, /after:/);
        assert.equal(c.body.gl, 'vn');
        assert.equal(c.body.page, 1);
        assert.equal(c.body.num, 10);
        assert.equal(c.body.hl, undefined, 'không gửi hl khi chưa đặt SERPER_HL');
      });
    } finally {
      await serper.close();
    }
  });

  test('TC-SERPER-002 freshness=month thêm after:YYYY-MM-DD; SERPER_HL/GL được gửi; SSE log đếm lượt', async () => {
    const serper = await startSerperMock(ok);
    try {
      await withServer(
        { SEARCH_PROVIDER: 'serper', SERPER_URL: serper.url, SERPER_API_KEY: FAKE_KEY, SERPER_HL: 'vi', SERPER_GL: 'us' },
        async ({ srv }) => {
          const cookie = await login(srv.base);
          const sse = await (await fetch(`${srv.base}/api/cv/search-stream?q=React&platforms=linkedin&freshness=month&nocache=true`, { headers: { Cookie: cookie } })).text();
          assert.match(sse, /Serper: 1 truy vấn \(1\/2500 tháng này\)/);
          assert.match(sse, /đang truy vấn Serper\.\.\./, 'log phải ghi đúng nguồn đang dùng');
          assert.doesNotMatch(sse, /đang truy vấn SearXNG/);
          const c = serper.calls[0];
          assert.match(c.body.q, / after:\d{4}-\d{2}-\d{2}$/);
          assert.equal(c.body.hl, 'vi');
          assert.equal(c.body.gl, 'us');
        }
      );
    } finally {
      await serper.close();
    }
  });

  test('TC-SERPER-003 auto: SearXNG chết, tắt DDGS -> dùng Serper trước Apify/Brave; không có key thì bỏ qua', async () => {
    const serper = await startSerperMock(ok);
    try {
      const down = await closedPortUrl();
      await withServer(
        { SEARCH_PROVIDER: 'auto', SEARXNG_URL: down, DDGS_ENABLED: 'false', SERPER_URL: serper.url, SERPER_API_KEY: FAKE_KEY },
        async ({ get }) => {
          const b = await get('/api/cv/search?q=React&platforms=linkedin&nocache=true');
          assert.equal(b.results.length, 2, JSON.stringify(b.errors));
        }
      );
      const before = serper.calls.length;
      await withServer({ SEARCH_PROVIDER: 'auto', SEARXNG_URL: down, DDGS_ENABLED: 'false', SERPER_URL: serper.url }, async ({ get }) => {
        const b = await get('/api/cv/search?q=React&platforms=linkedin&nocache=true');
        assert.equal(b.results.length, 0);
      });
      assert.equal(serper.calls.length, before, 'không có SERPER_API_KEY thì không gọi Serper');
    } finally {
      await serper.close();
    }
  });

  test('TC-SERPER-004 SEARCH_PROVIDER=serper mà thiếu key -> lỗi rõ ràng, không 500', async () => {
    await withServer({ SEARCH_PROVIDER: 'serper' }, async ({ get }) => {
      const b = await get('/api/cv/search?q=React&platforms=linkedin&nocache=true');
      assert.equal(b.ok, true);
      assert.match(b.errors[0].error, /serper: chưa cấu hình key/);
    });
  });

  test('TC-SERPER-005 Serper 403 (key sai/hết credit): báo lỗi, tạm ngưng, lượt sau không gọi lại', async () => {
    const serper = await startSerperMock(() => [403, { message: 'Not enough credits', statusCode: 403 }]);
    try {
      await withServer({ SEARCH_PROVIDER: 'serper', SERPER_URL: serper.url, SERPER_API_KEY: FAKE_KEY }, async ({ srv, get }) => {
        const first = await get('/api/cv/search?q=React&platforms=linkedin&nocache=true');
        assert.match(first.errors[0].error, /^Serper 403: không còn key dùng được \(key#\w{6} exhausted: Not enough credits\)/);
        const calls = serper.calls.length;
        const second = await get('/api/cv/search?q=Vue&platforms=linkedin&nocache=true');
        assert.equal(serper.calls.length, calls);
        assert.match(second.errors[0].error, /Serper tạm ngưng tới/);
        const health = await (await fetch(`${srv.base}/api/health`)).json();
        assert.equal(health.providers.serper.paused, true);
      });
    } finally {
      await serper.close();
    }
  });

  test('TC-SERPER-007 nguồn PDF: link google.com/goto chưa giải được vẫn được giữ, không bị "sai nguồn", không gộp khi lưu kho', async () => {
    const organic = [
      { title: 'HUU HA DOAN', link: 'https://www.google.com/goto?url=CAESxxxx1', snippet: 'php developer using laravel framework' },
      { title: 'CV - Kien Duong', link: 'https://www.google.com/goto?url=CAESxxxx2', snippet: 'Backend: Laravel, PHP, Node.js' }
    ];
    const serper = await startSerperMock(() => [200, { organic }]);
    try {
      await withServer({ SEARCH_PROVIDER: 'serper', SERPER_URL: serper.url, SERPER_API_KEY: FAKE_KEY }, async ({ get }) => {
        const b = await get('/api/cv/search?q=Laravel&platforms=pdf&freshness=any&save=true&nocache=true');
        assert.deepEqual(b.results.map((x) => x.url).sort(), organic.map((x) => x.link).sort(), JSON.stringify(b.filter_reasons));
        assert.equal(b.saved.inserted, 2);
      });
    } finally {
      await serper.close();
    }
  });

  test('TC-SERPER-010 nhiều key: key đầu hết credit -> tự chuyển key sau trong cùng lượt; lượt sau dùng luôn key sau', async () => {
    const serper = await startSerperMock((_body, key) => (key === 'qa-key-1' ? [403, { message: 'Not enough credits', statusCode: 403 }] : ok()));
    try {
      await withServer(
        { SEARCH_PROVIDER: 'serper', SERPER_URL: serper.url, SERPER_API_KEY: 'qa-key-1, qa-key-2,qa-key-3' },
        async ({ srv, get }) => {
          const first = await get('/api/cv/search?q=React&platforms=linkedin&freshness=any&max_pages=1&nocache=true');
          assert.equal(first.results.length, 2, JSON.stringify(first.errors));
          assert.deepEqual(serper.calls.map((c) => c.key), ['qa-key-1', 'qa-key-2']);

          await get('/api/cv/search?q=Vue&platforms=linkedin&freshness=any&max_pages=1&nocache=true');
          assert.deepEqual(serper.calls.slice(2).map((c) => c.key), ['qa-key-2'], 'key hết credit không bị gọi lại');

          const cookie = await login(srv.base);
          const sse = await (await fetch(`${srv.base}/api/cv/search-stream?q=Node&platforms=linkedin&freshness=any&max_pages=1&nocache=true`, { headers: { Cookie: cookie } })).text();
          assert.match(sse, /key còn dùng được 2\/3/);
        }
      );
    } finally {
      await serper.close();
    }
  });

  test('TC-SERPER-011 key sai (Unauthorized) bị bỏ qua; lỗi 400 (truy vấn) không đổi key', async () => {
    const serper = await startSerperMock((body, key) => {
      if (key === 'qa-bad') return [403, { message: 'Unauthorized.', statusCode: 403 }];
      if (body.q.includes('BADQUERY')) return [400, { message: 'Query not allowed' }];
      return ok();
    });
    try {
      await withServer({ SEARCH_PROVIDER: 'serper', SERPER_URL: serper.url, SERPER_API_KEY: 'qa-bad,qa-good' }, async ({ get }) => {
        const b = await get('/api/cv/search?q=React&platforms=linkedin&freshness=any&max_pages=1&nocache=true');
        assert.equal(b.results.length, 2);
        const before = serper.calls.length;
        const bad = await get('/api/cv/search?q=BADQUERY&platforms=linkedin&freshness=any&max_pages=1&nocache=true');
        assert.match(bad.errors[0].error, /^Serper 400: Query not allowed/);
        assert.deepEqual(serper.calls.slice(before).map((c) => c.key), ['qa-good'], 'lỗi 400 không thử key khác');
      });
    } finally {
      await serper.close();
    }
  });

  test('TC-SERPER-006 SERPER_MONTHLY_LIMIT: hết hạn mức thì không gọi Serper', async () => {
    const serper = await startSerperMock(ok);
    try {
      await withServer(
        { SEARCH_PROVIDER: 'serper', SERPER_URL: serper.url, SERPER_API_KEY: FAKE_KEY, SERPER_MONTHLY_LIMIT: '1' },
        async ({ get }) => {
          await get('/api/cv/search?q=React&platforms=linkedin&nocache=true');
          assert.equal(serper.calls.length, 1);
          const b = await get('/api/cv/search?q=Vue&platforms=linkedin&nocache=true');
          assert.equal(serper.calls.length, 1);
          assert.match(b.errors[0].error, /Serper: đã dùng hết giới hạn 1 lượt\/tháng/);
        }
      );
    } finally {
      await serper.close();
    }
  });
});
