/**
 * API tests: read-only GET endpoints — /api/cv/providers, /api/cv/options,
 * /api/cv/saved/stats, /api/cv/saved/:id — and the Swagger spec that documents them.
 * Synthetic data only; the Serper key is fake and never called.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, login, createKey } = require('../helpers/sandbox');

const FAKE_KEYS = 'qa-fake-serper-key-aaa,qa-fake-serper-key-bbb';

const item = (n, over = {}) => ({
  url: `https://www.facebook.com/groups/devvn/posts/info${n}`,
  title: `Ung vien ${n} tìm việc React`,
  snippet: `Mình đang tìm việc React developer ${n}`,
  platform: 'facebook',
  ...over
});

test.describe('Info GET endpoints', () => {
  let srv;
  let cookie;
  const H = () => ({ Cookie: cookie, 'Content-Type': 'application/json' });
  const get = (path, headers = H()) => fetch(`${srv.base}${path}`, { headers });

  test.before(async () => {
    srv = await startServer({ SEARCH_PROVIDER: 'serper', SERPER_API_KEY: FAKE_KEYS, SERPER_URL: 'http://127.0.0.1:9/search' });
    cookie = await login(srv.base);
  });
  test.after(async () => srv.stop());

  test('TC-INFO-001 4 API mới đều cần phiên Hub hoặc x-api-key hợp lệ', async () => {
    for (const p of ['/api/cv/providers', '/api/cv/options', '/api/cv/saved/stats', '/api/cv/saved/abc']) {
      assert.equal((await get(p, {})).status, 401, p);
      assert.equal((await get(p, { 'x-api-key': 'wrong' })).status, 401, p);
    }
    const k = await createKey(srv.base, cookie, 'Info');
    assert.equal((await get('/api/cv/providers', { 'x-api-key': k.key })).status, 200);
    assert.equal((await get(`/api/cv/options?api_key=${encodeURIComponent(k.key)}`, {})).status, 200);
  });

  test('TC-INFO-002 /api/cv/providers báo đúng chế độ, số key Serper và không lộ key', async () => {
    const r = await get('/api/cv/providers');
    assert.equal(r.status, 200);
    const text = await r.text();
    assert.ok(!text.includes('qa-fake-serper-key'), 'API key bị lộ trong response');
    const body = JSON.parse(text);
    assert.equal(body.ok, true);
    assert.equal(body.mode, 'serper');
    assert.deepEqual(body.chain, ['serper']);
    assert.equal(body.chain_label, 'Serper');
    assert.equal(body.providers.serper.enabled, true);
    assert.equal(body.providers.serper.in_chain, true);
    assert.equal(body.providers.searxng.in_chain, false);
    assert.equal(body.usage.serper.keys_total, 2);
    assert.equal(body.usage.serper.keys_available, 2);
    assert.equal(typeof body.anti_blocking.cache_ttl_hours, 'number');
  });

  test('TC-INFO-003 /api/cv/options trả danh sách tham số hợp lệ, không trùng', async () => {
    const body = await (await get('/api/cv/options')).json();
    assert.equal(body.ok, true);
    const keys = body.platforms.map((p) => p.key);
    for (const k of ['pdf', 'gdrive', 'facebook']) assert.ok(keys.includes(k), k);
    assert.ok(body.platforms.every((p) => typeof p.label === 'string' && p.label));
    assert.ok(body.freshness.includes('any'));
    assert.equal(new Set(body.freshness).size, body.freshness.length, 'freshness bị trùng');
    assert.ok(body.pipeline_statuses.includes('new'));
    assert.equal(typeof body.filter_reasons.no_contact, 'string');
    assert.equal(body.limits.saved_limit_max, 500);
  });

  test('TC-INFO-004 /api/cv/saved/stats: kho rỗng rồi đếm đúng sau ingest + PATCH', async () => {
    let s = await (await get('/api/cv/saved/stats')).json();
    assert.equal(s.ok, true);
    assert.equal(s.total, 0);
    assert.equal(s.avg_score, null);

    const ing = await (
      await fetch(`${srv.base}/api/cv/ingest`, {
        method: 'POST',
        headers: H(),
        body: JSON.stringify([item(1), item(2, { snippet: 'Tìm việc React, liên hệ qa.info2.test@gmail.com' }), item(3)])
      })
    ).json();
    assert.equal(ing.ok, true);

    const list = await (await get('/api/cv/saved?limit=10')).json();
    const id = list.results[0].id;
    await fetch(`${srv.base}/api/cv/saved/${id}`, { method: 'PATCH', headers: H(), body: JSON.stringify({ pipeline_status: 'contacted' }) });

    s = await (await get('/api/cv/saved/stats')).json();
    assert.equal(s.total, 3);
    assert.equal(s.by_platform.facebook, 3);
    assert.equal(s.by_pipeline_status.contacted, 1);
    assert.equal(s.by_pipeline_status.new, 2);
    assert.equal(s.added_last_24h, 3);
    assert.ok(s.with_contact >= 1);
    assert.ok(s.latest_created_at);
  });

  test('TC-INFO-005 /api/cv/saved/:id trả ứng viên; id lạ -> 404; không đè route stats/export', async () => {
    const list = await (await get('/api/cv/saved?limit=10')).json();
    const target = list.results[0];
    const r = await get(`/api/cv/saved/${target.id}`);
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.equal(body.ok, true);
    assert.equal(body.candidate.id, target.id);
    assert.equal(body.candidate.url, target.url);

    const nf = await get('/api/cv/saved/khong-ton-tai');
    assert.equal(nf.status, 404);
    assert.equal((await nf.json()).ok, false);

    assert.match((await get('/api/cv/saved/export')).headers.get('content-type'), /csv/);
  });

  test('TC-INFO-006 Swagger có 4 API mới và không còn mô tả cũ sai', async () => {
    const spec = await (await fetch(`${srv.base}/api-docs.json`, { headers: H() })).json();
    assert.ok(spec.paths['/api/cv/providers'].get);
    assert.ok(spec.paths['/api/cv/options'].get);
    assert.ok(spec.paths['/api/cv/saved/stats'].get);
    assert.ok(spec.paths['/api/cv/saved/{id}'].get);
    assert.ok(spec.paths['/api/cv/saved/{id}'].patch);
    assert.equal(spec.paths['/api/cv/search-stream'].get.parameters.length, spec.paths['/api/cv/search'].get.parameters.length);
    assert.ok(spec.paths['/api/cv/search'].get.responses[200].content['application/json'].schema.properties.filter_reasons);
    const text = JSON.stringify(spec);
    assert.ok(!text.includes('Mở tự do'));
    assert.ok(text.includes('Serper'));
  });
});
