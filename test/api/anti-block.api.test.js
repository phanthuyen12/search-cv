/**
 * API tests: anti-blocking — SearXNG "blocked" detection, per-provider circuit breaker,
 * request throttling, default page budget. Engines are local mock servers — no real network.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, startMock, login } = require('../helpers/sandbox');

const ITEM = {
  title: 'Nguyen Van An - React Developer',
  url: 'https://www.linkedin.com/posts/nguyenvanan_react-activity-1',
  content: 'Mình đang tìm việc React Developer. Liên hệ nguyenvanan.qa@gmail.com',
  snippet: 'Mình đang tìm việc React Developer. Liên hệ nguyenvanan.qa@gmail.com'
};

const json = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};

// SearXNG answering 200 but with every engine refusing (what a blocked IP looks like)
const blockedSearx = (_req, res) =>
  json(res, 200, { results: [], unresponsive_engines: [['duckduckgo', 'CAPTCHA'], ['brave', 'too many requests']] });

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

test.describe('Chống bị chặn (anti-blocking)', () => {
  test('TC-BLOCK-001 SearXNG bị chặn: báo rõ engine, tạm ngưng SearXNG, không gọi lại; health hiện trạng thái', async () => {
    const searx = await startMock(blockedSearx);
    try {
      await withServer({ SEARXNG_URL: searx.url }, async ({ srv, get }) => {
        const first = await get('/api/cv/search?q=React&platforms=linkedin&nocache=true');
        assert.match(first.errors[0].error, /^SearXNG bị chặn: duckduckgo \(CAPTCHA\), brave \(too many requests\)/);
        const calls = searx.requests.length;

        const second = await get('/api/cv/search?q=Vue&platforms=linkedin&nocache=true');
        assert.equal(searx.requests.length, calls, 'SearXNG đang tạm ngưng thì không được gọi');
        assert.match(second.errors[0].error, /SearXNG tạm ngưng tới \d{2}:\d{2} vì bị chặn/);

        const health = await (await fetch(`${srv.base}/api/health`)).json();
        assert.equal(health.providers.searxng.paused, true);
        assert.ok(Date.parse(health.providers.searxng.until) > Date.now() + 10 * 60 * 1000, 'mặc định tạm ngưng ~15 phút');
        assert.equal(health.providers.ddgs.paused, false);
      });
    } finally {
      await searx.close();
    }
  });

  test('TC-BLOCK-002 auto: SearXNG bị chặn -> DDGS trả lời; lượt sau đi thẳng DDGS', async () => {
    const searx = await startMock(blockedSearx);
    const ddgs = await startMock((_req, res) => json(res, 200, { results: [ITEM] }));
    try {
      await withServer({ SEARCH_PROVIDER: 'auto', SEARXNG_URL: searx.url, DDGS_URL: ddgs.url }, async ({ get }) => {
        const first = await get('/api/cv/search?q=React&platforms=linkedin&nocache=true');
        assert.deepEqual(first.results.map((x) => x.url), [ITEM.url]);
        const searxCalls = searx.requests.length;
        const ddgsCalls = ddgs.requests.length;

        const second = await get('/api/cv/search?q=React Developer&platforms=linkedin&nocache=true');
        assert.equal(second.results.length, 1);
        assert.equal(searx.requests.length, searxCalls);
        assert.ok(ddgs.requests.length > ddgsCalls);
      });
    } finally {
      await searx.close();
      await ddgs.close();
    }
  });

  test('TC-BLOCK-003 lỗi thường (500) hoặc 0 kết quả kèm timeout không làm tạm ngưng', async () => {
    let mode = '500';
    const searx = await startMock((_req, res) =>
      mode === '500' ? json(res, 500, { error: 'boom' }) : json(res, 200, { results: [], unresponsive_engines: [['mojeek', 'timeout']] })
    );
    try {
      await withServer({ SEARXNG_URL: searx.url }, async ({ srv, get }) => {
        await get('/api/cv/search?q=React&platforms=linkedin&nocache=true');
        mode = 'empty';
        const before = searx.requests.length;
        const b = await get('/api/cv/search?q=React&platforms=linkedin&nocache=true');
        assert.ok(searx.requests.length > before, 'vẫn gọi SearXNG');
        assert.equal((b.errors || []).length, 0, JSON.stringify(b.errors));
        await get('/api/cv/search?q=Vue&platforms=linkedin&nocache=true');
        const health = await (await fetch(`${srv.base}/api/health`)).json();
        assert.equal(health.providers.searxng.paused, false);
      });
    } finally {
      await searx.close();
    }
  });

  test('TC-BLOCK-004 giảm tốc: tối đa SEARCH_CONCURRENCY truy vấn cùng lúc, cách nhau >= SEARCH_DELAY_MIN_MS', async () => {
    let active = 0;
    let maxActive = 0;
    const starts = [];
    const searx = await startMock((_req, res) => {
      starts.push(Date.now());
      active++;
      maxActive = Math.max(maxActive, active);
      setTimeout(() => {
        active--;
        json(res, 200, { results: [] });
      }, 50);
    });
    try {
      await withServer(
        { SEARXNG_URL: searx.url, SEARCH_CONCURRENCY: '1', SEARCH_DELAY_MIN_MS: '200', SEARCH_DELAY_MAX_MS: '200' },
        async ({ get }) => {
          await get('/api/cv/search?q=React&platforms=linkedin,github,facebook&nocache=true');
          assert.ok(starts.length >= 3, `số truy vấn: ${starts.length}`);
          assert.equal(maxActive, 1);
          const gaps = starts.slice(1).map((t, i) => t - starts[i]);
          assert.ok(gaps.every((g) => g >= 180), `khoảng cách: ${gaps.join(', ')} ms`);
        }
      );
    } finally {
      await searx.close();
    }
  });

  test('TC-BLOCK-005 mặc định quét tối đa 3 trang mỗi lượt (trước đây 6)', async () => {
    // Every page brings one new valid candidate, so only the page budget can stop the scan
    let n = 0;
    const searx = await startMock((_req, res) => {
      n++;
      json(res, 200, { results: [{ ...ITEM, url: `https://www.linkedin.com/posts/nguyenvanan_react-activity-${n}` }] });
    });
    try {
      await withServer({ SEARXNG_URL: searx.url, SEARCH_MAX_PAGES: undefined }, async ({ get }) => {
        const b = await get('/api/cv/search?q=React&platforms=linkedin&limit=50&nocache=true');
        assert.equal(Number.parseInt(b.pages_scanned, 10), 3, String(b.pages_scanned));
        assert.equal(b.has_more, true);
      });
    } finally {
      await searx.close();
    }
  });
});
