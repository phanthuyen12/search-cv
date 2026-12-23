/**
 * API tests: Hub login/session, page guard, client API keys, admin authorization, health.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, login, createKey, QA_USER, QA_PASS } = require('../helpers/sandbox');

const postJson = (url, body, headers = {}) =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

test.describe('Auth API', () => {
  let srv;
  test.before(async () => (srv = await startServer()));
  test.after(async () => srv.stop());

  test('TC-AUTH-001 đăng nhập đúng -> 200, cookie HttpOnly; /api/auth/me logged_in=true', async () => {
    const r = await postJson(`${srv.base}/api/auth/login`, { username: QA_USER, password: QA_PASS });
    assert.equal(r.status, 200);
    const sc = r.headers.get('set-cookie');
    assert.match(sc, /^hub_session=[^;]+;/);
    assert.match(sc, /HttpOnly/);
    assert.match(sc, /SameSite=Lax/);
    const me = await (await fetch(`${srv.base}/api/auth/me`, { headers: { Cookie: sc.split(';')[0] } })).json();
    assert.deepEqual(me, { ok: true, logged_in: true, username: QA_USER });
  });

  test('TC-AUTH-002 sai mật khẩu -> 401, không set cookie', async () => {
    const r = await postJson(`${srv.base}/api/auth/login`, { username: QA_USER, password: 'wrong' });
    assert.equal(r.status, 401);
    assert.equal(r.headers.get('set-cookie'), null);
    assert.equal((await r.json()).ok, false);
  });

  test('TC-AUTH-003 thiếu body -> 401 (không phải 500)', async () => {
    const r = await fetch(`${srv.base}/api/auth/login`, { method: 'POST' });
    assert.equal(r.status, 401);
  });

  test('TC-AUTH-004 /api/auth/me không cookie -> logged_in=false', async () => {
    const me = await (await fetch(`${srv.base}/api/auth/me`)).json();
    assert.deepEqual(me, { ok: true, logged_in: false, username: null });
  });

  test('TC-AUTH-005 logout -> cookie bị xoá (Max-Age=0)', async () => {
    const r = await fetch(`${srv.base}/api/auth/logout`, { method: 'POST' });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('set-cookie'), /hub_session=;.*Max-Age=0/);
  });

  test('TC-AUTH-006 trang Hub/Swagger cần đăng nhập; login.html, style.css công khai', async () => {
    const opt = { redirect: 'manual' };
    const root = await fetch(`${srv.base}/`, opt);
    assert.equal(root.status, 302);
    assert.equal(root.headers.get('location'), '/login.html?next=%2F');
    assert.equal((await fetch(`${srv.base}/api-docs.json`, opt)).status, 302);
    assert.equal((await fetch(`${srv.base}/api-docs/`, opt)).status, 302);
    assert.equal((await fetch(`${srv.base}/login.html`, opt)).status, 200);
    assert.equal((await fetch(`${srv.base}/style.css`, opt)).status, 200);
    const cookie = await login(srv.base);
    const spec = await fetch(`${srv.base}/api-docs.json`, { ...opt, headers: { Cookie: cookie } });
    assert.equal(spec.status, 200);
    assert.ok((await spec.json()).openapi);
    assert.equal((await fetch(`${srv.base}/`, { ...opt, headers: { Cookie: cookie } })).status, 200);
  });

  test('TC-AUTH-007 cookie mã hoá hỏng -> API 401 JSON, trang -> redirect (không 500)', async () => {
    const bad = { Cookie: 'hub_session=%E0%A4%A' };
    const api = await fetch(`${srv.base}/api/cv/saved`, { headers: bad });
    assert.equal(api.status, 401);
    assert.equal((await api.json()).ok, false);
    const page = await fetch(`${srv.base}/`, { headers: bad, redirect: 'manual' });
    assert.equal(page.status, 302);
    const me = await fetch(`${srv.base}/api/auth/me`, { headers: bad });
    assert.equal(me.status, 200);
  });

  test('TC-AUTH-008 cookie giả mạo chữ ký -> không có quyền admin', async () => {
    const forged = Buffer.from(JSON.stringify({ u: QA_USER, exp: Date.now() + 1e9 })).toString('base64url');
    const r = await fetch(`${srv.base}/api/admin/client-keys`, { headers: { Cookie: `hub_session=${forged}.fakesig` } });
    assert.equal(r.status, 401);
  });
});

test.describe('Auth API — giới hạn đăng nhập sai', () => {
  let srv;
  test.before(async () => (srv = await startServer()));
  test.after(async () => srv.stop());

  test('TC-AUTH-009 sau 10 lần sai trong 15 phút -> 429, kể cả mật khẩu đúng', async () => {
    for (let i = 0; i < 10; i++) {
      const r = await postJson(`${srv.base}/api/auth/login`, { username: QA_USER, password: `wrong${i}` });
      assert.equal(r.status, 401);
    }
    const blocked = await postJson(`${srv.base}/api/auth/login`, { username: QA_USER, password: 'wrong' });
    assert.equal(blocked.status, 429);
    const right = await postJson(`${srv.base}/api/auth/login`, { username: QA_USER, password: QA_PASS });
    assert.equal(right.status, 429);
  });
});

test.describe('Auth API — chưa cấu hình', () => {
  let srv;
  test.before(async () => (srv = await startServer({ SESSION_SECRET: 'too-short' })));
  test.after(async () => srv.stop());

  test('TC-AUTH-010 SESSION_SECRET < 32 ký tự -> login 503, API cv 401', async () => {
    const r = await postJson(`${srv.base}/api/auth/login`, { username: QA_USER, password: QA_PASS });
    assert.equal(r.status, 503);
    assert.equal((await fetch(`${srv.base}/api/cv/saved`)).status, 401);
    assert.match(srv.output(), /Chưa cấu hình/);
  });
});

test.describe('Client API Keys & Admin', () => {
  let srv;
  let cookie;
  test.before(async () => {
    srv = await startServer();
    cookie = await login(srv.base);
  });
  test.after(async () => srv.stop());

  test('TC-KEY-001 chưa có key nào, không đăng nhập -> /api/cv/* 401 (không có chế độ mở)', async () => {
    const r = await fetch(`${srv.base}/api/cv/saved`);
    assert.equal(r.status, 401);
    assert.match((await r.json()).error, /x-api-key/);
    assert.equal((await fetch(`${srv.base}/api/cv/saved`, { headers: { 'x-api-key': 'anything' } })).status, 401);
  });

  test('TC-KEY-002 phiên Hub gọi được /api/cv/*', async () => {
    assert.equal((await fetch(`${srv.base}/api/cv/saved`, { headers: { Cookie: cookie } })).status, 200);
  });

  test('TC-KEY-003 key hợp lệ qua header hoặc ?api_key= -> 200; key sai -> 401', async () => {
    const k = await createKey(srv.base, cookie);
    assert.equal((await fetch(`${srv.base}/api/cv/saved`, { headers: { 'x-api-key': k.key } })).status, 200);
    assert.equal((await fetch(`${srv.base}/api/cv/saved?api_key=${k.key}`)).status, 200);
    assert.equal((await fetch(`${srv.base}/api/cv/saved`, { headers: { 'x-api-key': `${k.key}x` } })).status, 401);
  });

  test('TC-KEY-004 khoá key -> 401; mở lại -> 200; xoá -> 401', async () => {
    const k = await createKey(srv.base, cookie, 'Toggle');
    const patch = (active) =>
      fetch(`${srv.base}/api/admin/client-keys/${k.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ active })
      });
    assert.equal((await (await patch(false)).json()).key.active, false);
    assert.equal((await fetch(`${srv.base}/api/cv/saved`, { headers: { 'x-api-key': k.key } })).status, 401);
    await patch(true);
    assert.equal((await fetch(`${srv.base}/api/cv/saved`, { headers: { 'x-api-key': k.key } })).status, 200);
    const del = await fetch(`${srv.base}/api/admin/client-keys/${k.id}`, { method: 'DELETE', headers: { Cookie: cookie } });
    assert.deepEqual(await del.json(), { ok: true });
    assert.equal((await fetch(`${srv.base}/api/cv/saved`, { headers: { 'x-api-key': k.key } })).status, 401);
  });

  test('TC-KEY-005 chỉ có API key (không phiên Hub) -> mọi endpoint admin trả 401', async () => {
    const k = await createKey(srv.base, cookie, 'NotAdmin');
    const h = { 'x-api-key': k.key, 'Content-Type': 'application/json' };
    const calls = [
      ['POST', '/api/admin/cache/clear'],
      ['GET', '/api/admin/client-keys'],
      ['POST', '/api/admin/client-keys'],
      ['PATCH', `/api/admin/client-keys/${k.id}`],
      ['DELETE', `/api/admin/client-keys/${k.id}`]
    ];
    for (const [method, p] of calls) {
      const r = await fetch(`${srv.base}${p}`, { method, headers: h, body: method === 'GET' ? undefined : '{}' });
      assert.equal(r.status, 401, `${method} ${p}`);
    }
  });

  test('TC-KEY-006 PATCH id không tồn tại -> 404; DELETE id không tồn tại -> ok:false', async () => {
    const p = await fetch(`${srv.base}/api/admin/client-keys/nope`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: '{"active":true}'
    });
    assert.equal(p.status, 404);
    const d = await fetch(`${srv.base}/api/admin/client-keys/nope`, { method: 'DELETE', headers: { Cookie: cookie } });
    assert.deepEqual(await d.json(), { ok: false });
  });

  test('TC-KEY-007 requestsCount tăng theo mỗi lần gọi bằng key; tên mặc định "External App"', async () => {
    const r = await fetch(`${srv.base}/api/admin/client-keys`, { method: 'POST', headers: { Cookie: cookie } });
    const k = (await r.json()).key;
    assert.equal(k.name, 'External App');
    for (let i = 0; i < 3; i++) await fetch(`${srv.base}/api/cv/saved`, { headers: { 'x-api-key': k.key } });
    const list = await (await fetch(`${srv.base}/api/admin/client-keys`, { headers: { Cookie: cookie } })).json();
    const rec = list.keys.find((x) => x.id === k.id);
    assert.equal(rec.requestsCount, 3);
    assert.ok(rec.lastUsedAt);
  });

  test('TC-HEALTH-001 /api/health công khai, đủ trường, không lộ giá trị key', async () => {
    const k = await createKey(srv.base, cookie, 'HealthCheck');
    const r = await fetch(`${srv.base}/api/health`);
    assert.equal(r.status, 200);
    const text = await r.text();
    const body = JSON.parse(text);
    assert.equal(body.ok, true);
    assert.ok(Array.isArray(body.supported_platforms) && body.supported_platforms.length === 8);
    assert.ok(body.client_keys_count >= 1);
    assert.ok(body.cache && typeof body.cache.entries === 'number');
    assert.ok(!text.includes(k.key));
  });
});
