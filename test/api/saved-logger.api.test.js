/**
 * API tests: ingest / saved CV CRM / CSV export / JSON body errors, and the request logger.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { startServer, login, createKey, QA_PASS } = require('../helpers/sandbox');

const item = (n, over = {}) => ({
  url: `https://www.facebook.com/groups/devvn/posts/${n}`,
  title: `Ung vien ${n} tìm việc React`,
  snippet: `Mình đang tìm việc React developer ${n}`,
  platform: 'facebook',
  ...over
});

test.describe('Saved CV / CRM API', () => {
  let srv;
  let cookie;
  const H = () => ({ Cookie: cookie, 'Content-Type': 'application/json' });
  const ingest = (body) => fetch(`${srv.base}/api/cv/ingest`, { method: 'POST', headers: H(), body: JSON.stringify(body) });
  const saved = async (qs = '') => (await fetch(`${srv.base}/api/cv/saved${qs}`, { headers: H() })).json();

  test.before(async () => {
    srv = await startServer();
    cookie = await login(srv.base);
  });
  test.after(async () => srv.stop());

  test('TC-STORE-001 ingest nhận mảng, {items:[...]} và 1 object; dùng được source_url', async () => {
    let r = await (await ingest([item(1), item(2)])).json();
    assert.equal(r.inserted, 2);
    r = await (await ingest({ items: [item(3)] })).json();
    assert.equal(r.inserted, 1);
    r = await (await ingest({ source_url: 'https://www.facebook.com/groups/devvn/posts/4', title: 'Ung vien 4' })).json();
    assert.equal(r.inserted, 1);
    assert.equal(r.processed[0].url, 'https://www.facebook.com/groups/devvn/posts/4');
    assert.equal((await saved()).total_matched, 4);
  });

  test('TC-STORE-002 ingest không có url / mảng rỗng -> 400', async () => {
    assert.equal((await ingest({ title: 'no url' })).status, 400);
    assert.equal((await ingest([])).status, 400);
    assert.equal((await ingest([null, 5])).status, 400);
  });

  test('TC-STORE-003 ingest lại cùng URL -> updated, không nhân bản', async () => {
    const r = await (await ingest(item(1, { url: 'https://www.facebook.com/groups/devvn/posts/1/?ref=x' }))).json();
    assert.equal(r.inserted, 0);
    assert.equal(r.updated, 1);
  });

  test('TC-STORE-004 ingest URL không phải http(s) (javascript:, data:) bị từ chối, không lưu', async () => {
    const r = await ingest({ url: 'javascript:alert(document.cookie)', title: 'xss' });
    assert.equal(r.status, 400);
    const mixed = await (await ingest([item(50), { url: 'data:text/html,<script>alert(1)</script>' }])).json();
    assert.equal(mixed.inserted, 1);
    const all = await saved('?limit=500');
    assert.ok(all.results.every((x) => /^https?:\/\//i.test(x.url)));
  });

  test('TC-STORE-005 GET saved: tìm không dấu, phân trang, kẹp limit 1..500', async () => {
    assert.ok((await saved('?q=UNG%20VIEN%201')).total_matched >= 1);
    const p = await saved('?limit=2&page=1');
    assert.equal(p.results.length, 2);
    assert.equal(p.limit, 2);
    assert.equal((await saved('?limit=0')).limit, 1);
    assert.equal((await saved('?limit=99999')).limit, 500);
    assert.equal((await saved('?page=abc')).page, 1);
  });

  test('TC-STORE-006 PATCH cập nhật status/notes; id không tồn tại -> 404', async () => {
    const id = (await saved()).results[0].id;
    const r = await fetch(`${srv.base}/api/cv/saved/${id}`, { method: 'PATCH', headers: H(), body: JSON.stringify({ pipeline_status: 'contacted', notes: 'Đã gọi' }) });
    assert.equal(r.status, 200);
    const c = (await r.json()).candidate;
    assert.equal(c.pipeline_status, 'contacted');
    assert.equal(c.notes, 'Đã gọi');
    assert.equal((await saved('?status=contacted')).total_matched, 1);
    const nf = await fetch(`${srv.base}/api/cv/saved/nope`, { method: 'PATCH', headers: H(), body: '{}' });
    assert.equal(nf.status, 404);
  });

  test('TC-STORE-007 DELETE -> ok:true, xoá lần 2 -> ok:false', async () => {
    const before = (await saved()).total_matched;
    const id = (await saved()).results[0].id;
    const d1 = await (await fetch(`${srv.base}/api/cv/saved/${id}`, { method: 'DELETE', headers: H() })).json();
    assert.deepEqual(d1, { ok: true });
    const d2 = await (await fetch(`${srv.base}/api/cv/saved/${id}`, { method: 'DELETE', headers: H() })).json();
    assert.deepEqual(d2, { ok: false });
    assert.equal((await saved()).total_matched, before - 1);
  });

  test('TC-STORE-008 export CSV: text/csv, attachment candidates_YYYY-MM-DD.csv, BOM, header', async () => {
    const r = await fetch(`${srv.base}/api/cv/saved/export`, { headers: H() });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/csv/);
    assert.match(r.headers.get('content-disposition'), /attachment; filename="candidates_\d{4}-\d{2}-\d{2}\.csv"/);
    const buf = Buffer.from(await r.arrayBuffer());
    assert.deepEqual([...buf.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
    assert.ok(buf.toString('utf8').includes('Score,Status,Pipeline,Name'));
  });

  test('TC-STORE-009 body JSON hỏng -> 400 JSON; body > 5mb -> 413 JSON', async () => {
    const bad = await fetch(`${srv.base}/api/cv/ingest`, { method: 'POST', headers: H(), body: '{"url":' });
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).error, /JSON/);
    const big = await fetch(`${srv.base}/api/cv/ingest`, { method: 'POST', headers: H(), body: JSON.stringify({ url: 'https://x.dev', pad: 'a'.repeat(5.5 * 1024 * 1024) }) });
    assert.equal(big.status, 413);
    assert.equal((await big.json()).ok, false);
  });

  test('TC-STORE-010 ingest/saved/export/patch/delete không auth -> 401', async () => {
    const calls = [
      ['POST', '/api/cv/ingest'],
      ['GET', '/api/cv/saved'],
      ['GET', '/api/cv/saved/export'],
      ['PATCH', '/api/cv/saved/x'],
      ['DELETE', '/api/cv/saved/x']
    ];
    for (const [method, p] of calls) {
      const r = await fetch(`${srv.base}${p}`, { method, headers: { 'Content-Type': 'application/json' }, body: ['GET', 'DELETE'].includes(method) ? undefined : '{}' });
      assert.equal(r.status, 401, `${method} ${p}`);
    }
  });
});

// ---------------- REQUEST LOGGER ----------------
/** Wait until the log has >= n lines (or, with a predicate, until some line matches). */
async function waitForLines(file, n, timeoutMs = 3000, match = null) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (fs.existsSync(file)) {
      const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
      if (lines.length >= n && (!match || lines.some(match))) return lines;
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`log ${file} chưa có ${n} dòng`);
}

test.describe('Request logger — tắt mặc định', () => {
  let srv;
  test.before(async () => (srv = await startServer({ REQUEST_LOG: undefined })));
  test.after(async () => srv.stop());

  test('TC-LOG-001 REQUEST_LOG không đặt -> không tạo thư mục/file log', async () => {
    await fetch(`${srv.base}/api/cv/saved?api_key=cvhub_x`);
    await fetch(`${srv.base}/api/health`);
    assert.equal(fs.existsSync(srv.sandbox.file('logs')), false);
  });
});

test.describe('Request logger — scope client (mặc định)', () => {
  let srv;
  let cookie;
  let key;
  let logFile;
  test.before(async () => {
    srv = await startServer({ REQUEST_LOG: 'true', REQUEST_LOG_MAX_BODY: '120' });
    logFile = srv.sandbox.file('logs', 'api-requests.log');
    cookie = await login(srv.base);
    key = (await createKey(srv.base, cookie, 'LogClient')).key;
  });
  test.after(async () => srv.stop());

  test('TC-LOG-002 gọi bằng key: ghi 1 dòng, che key/password/token, ghi client, status', async () => {
    // Hub calls (login, createKey) above are skipped in client scope; login itself has no session -> logged without body
    const r = await fetch(`${srv.base}/api/cv/ingest?api_key=${key}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': key },
      body: JSON.stringify({ url: 'https://www.facebook.com/groups/a/posts/1', password: 'P@ss-Secret', token: 'TOKEN-SECRET' })
    });
    assert.equal(r.status, 200);
    // Startup health checks (no key, no session) are logged too, so wait for the ingest line itself
    const lines = await waitForLines(logFile, 1, 3000, (l) => l.path === '/api/cv/ingest');
    const e = lines.find((l) => l.path === '/api/cv/ingest');
    assert.ok(e, 'thiếu dòng log ingest');
    assert.equal(e.method, 'POST');
    assert.equal(e.status, 200);
    assert.equal(e.client, 'LogClient');
    assert.equal(e.api_key, `${key.slice(0, 8)}…${key.slice(-4)}`);
    assert.equal(e.query.api_key, `${key.slice(0, 8)}…${key.slice(-4)}`);
    const raw = fs.readFileSync(logFile, 'utf8');
    assert.ok(!raw.includes(key), 'key thô bị lộ trong log');
    assert.ok(!raw.includes('P@ss-Secret') && !raw.includes('TOKEN-SECRET'), 'secret trong body bị lộ');
  });

  test('TC-LOG-003 đăng nhập: không bao giờ ghi body (mật khẩu)', async () => {
    const lines = await waitForLines(logFile, 1);
    const loginLine = lines.find((l) => l.path === '/api/auth/login');
    assert.ok(loginLine);
    assert.equal(loginLine.body, undefined);
    assert.ok(!fs.readFileSync(logFile, 'utf8').includes(QA_PASS));
  });

  test('TC-LOG-004 lời gọi của Hub (cookie, không key) bị bỏ qua; 401 ghi lý do lỗi', async () => {
    const before = fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).length;
    await fetch(`${srv.base}/api/cv/saved`, { headers: { Cookie: cookie } }); // skipped
    await fetch(`${srv.base}/api/cv/saved`); // no key, no session -> logged with error
    const lines = await waitForLines(logFile, before + 1);
    assert.equal(lines.length, before + 1);
    const last = lines.at(-1);
    assert.equal(last.status, 401);
    assert.match(last.error, /x-api-key/);
  });

  test('TC-LOG-005 body dài bị cắt theo REQUEST_LOG_MAX_BODY', async () => {
    const before = fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).length;
    await fetch(`${srv.base}/api/cv/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': key },
      body: JSON.stringify({ url: 'https://www.facebook.com/groups/a/posts/2', snippet: 'z'.repeat(500) })
    });
    const e = (await waitForLines(logFile, before + 1)).at(-1);
    assert.match(e.body, /…\(\+\d+ ký tự\)$/);
    assert.ok(e.body.length < 200);
  });

  test('TC-LOG-006 JSON hỏng vẫn được ghi log với status 400', async () => {
    const before = fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).length;
    await fetch(`${srv.base}/api/cv/ingest`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': key }, body: '{bad' });
    const e = (await waitForLines(logFile, before + 1)).at(-1);
    assert.equal(e.status, 400);
    assert.match(e.error, /JSON/);
  });

  test('TC-LOG-007 đường dẫn ngoài /api/ không được ghi', async () => {
    const before = fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).length;
    await fetch(`${srv.base}/login.html?api_key=${key}`);
    await fetch(`${srv.base}/api/cv/saved?api_key=${key}`);
    const lines = await waitForLines(logFile, before + 1);
    assert.equal(lines.length, before + 1);
    assert.equal(lines.at(-1).path, '/api/cv/saved');
  });

  test('TC-LOG-008 cookie mã hoá hỏng khi bật log -> server KHÔNG crash', async () => {
    const r = await fetch(`${srv.base}/api/health`, { headers: { Cookie: 'hub_session=%E0%A4%A' } });
    assert.equal(r.status, 200);
    await fetch(`${srv.base}/api/cv/saved`, { headers: { Cookie: 'hub_session=%E0%A4%A' } }).catch(() => {});
    const again = await fetch(`${srv.base}/api/health`).catch((e) => e);
    assert.ok(srv.alive(), `server đã chết:\n${srv.output()}`);
    assert.equal(again.status, 200);
  });
});

test.describe('Request logger — scope all & console', () => {
  let srv;
  test.before(async () => (srv = await startServer({ REQUEST_LOG: 'true', REQUEST_LOG_SCOPE: 'all', REQUEST_LOG_FILE: '' })));
  test.after(async () => srv.stop());

  test('TC-LOG-009 scope=all + REQUEST_LOG_FILE rỗng -> ghi ra console, gồm cả lời gọi Hub (client=hub)', async () => {
    const cookie = await login(srv.base);
    await fetch(`${srv.base}/api/cv/saved`, { headers: { Cookie: cookie } });
    const end = Date.now() + 2000;
    while (!/"client":"hub"/.test(srv.output()) && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
    assert.match(srv.output(), /\[api-request\] .*"path":"\/api\/cv\/saved".*"client":"hub"/);
    assert.equal(fs.existsSync(srv.sandbox.file('logs')), false);
  });
});

test.describe('Request logger — file log không ghi được', () => {
  let srv;
  test.before(async () => {
    // Path whose parent is a regular file: mkdir fails with ENOTDIR
    srv = await startServer({ REQUEST_LOG: 'true', REQUEST_LOG_SCOPE: 'all', REQUEST_LOG_FILE: 'src/server.js/api.log' });
  });
  test.after(async () => srv.stop());

  test('TC-LOG-010 lỗi ghi log không làm crash server, request vẫn được trả lời', async () => {
    const r1 = await fetch(`${srv.base}/api/auth/me`).catch((e) => e);
    assert.equal(r1.status, 200);
    const r2 = await fetch(`${srv.base}/api/auth/me`).catch((e) => e);
    assert.ok(srv.alive(), `server đã chết:\n${srv.output()}`);
    assert.equal(r2.status, 200);
    assert.match(srv.output(), /Không ghi được file log/);
  });
});

test.describe('Request logger — file log là thư mục (lỗi mở file bất đồng bộ)', () => {
  let srv;
  test.before(async () => {
    // mkdir succeeds, but opening a directory as a file fails later with EISDIR on the stream
    srv = await startServer({ REQUEST_LOG: 'true', REQUEST_LOG_SCOPE: 'all', REQUEST_LOG_FILE: 'src' });
  });
  test.after(async () => srv.stop());

  test('TC-LOG-011 lỗi stream (EISDIR) không làm crash server; log chuyển sang console', async () => {
    await fetch(`${srv.base}/api/auth/me`).catch(() => {});
    const end = Date.now() + 2000;
    while (srv.alive() && !/Không ghi được file log/.test(srv.output()) && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
    const r = await fetch(`${srv.base}/api/auth/me`).catch((e) => e);
    assert.ok(srv.alive(), `server đã chết:\n${srv.output()}`);
    assert.equal(r.status, 200);
    assert.match(srv.output(), /\[api-request\] .*"path":"\/api\/auth\/me"/);
  });
});

