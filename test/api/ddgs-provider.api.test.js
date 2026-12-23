/**
 * API tests: DDGS sidecar provider (ddgs-service/app.py) as seen from the Node API.
 * The sidecar is a local mock HTTP server — no real search engine is contacted.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('net');
const { startServer, startMock, login } = require('../helpers/sandbox');

const DDGS_RESULTS = [
  {
    title: 'Nguyen Van An - React Developer',
    url: 'https://www.linkedin.com/posts/nguyenvanan_react-activity-1',
    snippet: 'Mình đang tìm việc React Developer 3 năm kinh nghiệm. Liên hệ nguyenvanan.qa@gmail.com',
    provider: 'duckduckgo'
  },
  {
    title: 'Le Thi Cam - React Frontend',
    url: 'https://www.linkedin.com/posts/lethicam_react-activity-2',
    snippet: 'Open to work: React frontend developer',
    provider: 'brave'
  },
  { title: 'bad', url: 'javascript:alert(1)', snippet: 'React', provider: 'x' }
];

function ddgsHandler(req, res) {
  const u = new URL(req.url, 'http://x');
  const q = u.searchParams.get('q') || '';
  res.setHeader('Content-Type', 'application/json');
  if (q.includes('RATELIMIT')) {
    res.writeHead(429);
    return res.end(JSON.stringify({ error: 'rate limited: duckduckgo 202' }));
  }
  res.writeHead(200);
  res.end(JSON.stringify({ results: u.searchParams.get('page') === '1' ? DDGS_RESULTS : [], backend: 'duckduckgo,brave' }));
}

function closedPortUrl() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(`http://127.0.0.1:${port}`));
    });
  });
}

async function search(srv, cookie, qs) {
  return (await fetch(`${srv.base}/api/cv/search?${qs}`, { headers: { Cookie: cookie } })).json();
}

test.describe('DDGS provider (mock sidecar)', () => {
  let ddgs;
  test.before(async () => {
    ddgs = await startMock(ddgsHandler);
  });
  test.after(async () => {
    await ddgs.close();
  });

  test('TC-DDGS-001 SEARCH_PROVIDER=ddgs: lấy kết quả từ sidecar, gửi đúng tham số, bỏ URL không phải http(s)', async () => {
    const srv = await startServer({
      SEARCH_PROVIDER: 'ddgs',
      DDGS_URL: ddgs.url,
      DDGS_BACKENDS: 'duckduckgo,brave,mojeek',
      DDGS_REGION: 'vn-vi'
    });
    try {
      const cookie = await login(srv.base);
      ddgs.requests.length = 0;
      const b = await search(srv, cookie, 'q=React&platforms=linkedin&freshness=month&nocache=true');
      assert.equal(b.ok, true);
      const urls = b.results.map((x) => x.url).sort();
      assert.deepEqual(urls, DDGS_RESULTS.slice(0, 2).map((x) => x.url).sort());
      const sent = new URL(ddgs.requests[0].url, 'http://x').searchParams;
      assert.match(sent.get('q'), /site:linkedin\.com\/posts/);
      assert.equal(sent.get('timelimit'), 'm');
      assert.equal(sent.get('page'), '1');
      assert.equal(sent.get('backend'), 'duckduckgo,brave,mojeek');
      assert.equal(sent.get('region'), 'vn-vi');
    } finally {
      await srv.stop();
    }
  });

  test('TC-DDGS-002 auto: SearXNG chết -> tự chuyển sang DDGS (trước Apify/Brave), log SSE ghi "DDGS: n truy vấn"', async () => {
    const srv = await startServer({ SEARCH_PROVIDER: 'auto', SEARXNG_URL: await closedPortUrl(), DDGS_URL: ddgs.url });
    try {
      const cookie = await login(srv.base);
      const b = await search(srv, cookie, 'q=React&platforms=linkedin&nocache=true');
      assert.equal(b.results.length, 2, JSON.stringify(b.errors));
      const sse = await (await fetch(`${srv.base}/api/cv/search-stream?q=React&platforms=linkedin&nocache=true`, { headers: { Cookie: cookie } })).text();
      assert.match(sse, /DDGS: 1 truy vấn/);
    } finally {
      await srv.stop();
    }
  });

  test('TC-DDGS-003 auto + DDGS_ENABLED=false: không gọi DDGS', async () => {
    const srv = await startServer({ SEARCH_PROVIDER: 'auto', SEARXNG_URL: await closedPortUrl(), DDGS_URL: ddgs.url, DDGS_ENABLED: 'false' });
    try {
      const cookie = await login(srv.base);
      ddgs.requests.length = 0;
      const b = await search(srv, cookie, 'q=React&platforms=linkedin&nocache=true');
      assert.equal(ddgs.requests.length, 0);
      assert.equal(b.results.length, 0);
      const health = await (await fetch(`${srv.base}/api/health`)).json();
      assert.equal(health.ddgs_url, null);
    } finally {
      await srv.stop();
    }
  });

  test('TC-DDGS-004 sidecar không chạy: lỗi nêu địa chỉ và cách khởi động', async () => {
    const down = await closedPortUrl();
    const srv = await startServer({ SEARCH_PROVIDER: 'ddgs', DDGS_URL: down });
    try {
      const cookie = await login(srv.base);
      const b = await search(srv, cookie, 'q=React&platforms=linkedin&nocache=true');
      assert.equal(b.total, 0);
      const msg = b.errors[0].error;
      assert.ok(msg.startsWith(`DDGS ${down} không kết nối được (ECONNREFUSED)`), msg);
      assert.match(msg, /docker compose up -d ddgs/);
    } finally {
      await srv.stop();
    }
  });

  test('TC-DDGS-005 sidecar trả 429 (bị chặn): lỗi "DDGS 429: ...", API không 500', async () => {
    const srv = await startServer({ SEARCH_PROVIDER: 'ddgs', DDGS_URL: ddgs.url });
    try {
      const cookie = await login(srv.base);
      const r = await fetch(`${srv.base}/api/cv/search?q=RATELIMIT&platforms=linkedin&nocache=true`, { headers: { Cookie: cookie } });
      assert.equal(r.status, 200);
      const b = await r.json();
      assert.match(b.errors[0].error, /^DDGS 429: rate limited/);
    } finally {
      await srv.stop();
    }
  });
});
