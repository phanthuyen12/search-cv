/**
 * Unit tests for the JSON stores (store.js, keyStore.js) and the link verifier (verifier.js).
 * Stores are loaded from a disposable sandbox copy so the real data/ folder is never touched.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { makeSandbox, startMock } = require('../helpers/sandbox');

const cand = (over = {}) => ({
  url: 'https://www.linkedin.com/posts/nguyenvanan_react-1',
  title: 'Nguyễn Văn An - React Developer',
  candidate_name: 'Nguyễn Văn An',
  platform: 'linkedin',
  seniority: 'middle',
  experience_years: 3,
  active_score: 70,
  skills: ['React'],
  contacts: { emails: ['nguyenvanan.qa@gmail.com'], phones: [] },
  ...over
});

// ---------------- STORE ----------------
test.describe('Store (src/store.js)', () => {
  let sb;
  let store;
  test.beforeEach(() => {
    sb = makeSandbox();
    store = sb.require('store');
  });
  test.afterEach(() => sb.cleanup());

  test('TC-STORE-U01 upsert chèn mới với id, pipeline_status=new, notes rỗng, timestamps', () => {
    const r = store.upsertMany([cand()]);
    assert.deepEqual(r, { inserted: 1, updated: 0, total: 1 });
    const [rec] = JSON.parse(fs.readFileSync(sb.file('data', 'candidates.json'), 'utf8'));
    assert.match(rec.id, /^[0-9a-f-]{36}$/);
    assert.equal(rec.pipeline_status, 'new');
    assert.equal(rec.notes, '');
    assert.ok(rec.created_at && rec.updated_at);
  });

  test('TC-STORE-U02 trùng URL (khác hoa/thường, query, dấu /) thì cập nhật, giữ id/notes/status', () => {
    store.upsertMany([cand()]);
    const id = store.querySaved().items[0].id;
    store.updateById(id, { pipeline_status: 'interview', notes: 'Hẹn PV thứ 5' });
    const r = store.upsertMany([cand({ url: 'https://WWW.linkedin.com/posts/nguyenvanan_react-1/?utm=x', active_score: 90 })]);
    assert.deepEqual(r, { inserted: 0, updated: 1, total: 1 });
    const rec = store.querySaved().items[0];
    assert.equal(rec.id, id);
    assert.equal(rec.pipeline_status, 'interview');
    assert.equal(rec.notes, 'Hẹn PV thứ 5');
    assert.equal(rec.active_score, 90);
  });

  test('TC-STORE-U03 tìm kiếm không dấu, nhiều token AND, lọc platform/level/status/min_score', () => {
    store.upsertMany([
      cand(),
      cand({ url: 'https://github.com/tranthibinh', title: 'Trần Thị Bình', candidate_name: 'Trần Thị Bình', platform: 'github', seniority: 'senior', active_score: 40, skills: ['Java'], contacts: { emails: [], phones: [] } })
    ]);
    assert.equal(store.querySaved({ q: 'nguyen van an' }).total_matched, 1);
    assert.equal(store.querySaved({ q: 'NGUYỄN react' }).total_matched, 1);
    assert.equal(store.querySaved({ q: 'nguyen java' }).total_matched, 0);
    assert.equal(store.querySaved({ platform: 'github,pdf' }).total_matched, 1);
    assert.equal(store.querySaved({ level: 'senior' }).total_matched, 1);
    assert.equal(store.querySaved({ status: 'new' }).total_matched, 2);
    assert.equal(store.querySaved({ minScore: 50 }).total_matched, 1);
    assert.equal(store.querySaved({ hasContact: true }).total_matched, 1);
  });

  test('TC-STORE-U04 phân trang: limit kẹp 1..500, page >= 1, total_pages >= 1', () => {
    store.upsertMany(Array.from({ length: 5 }, (_, i) => cand({ url: `https://example.com/cv/${i}`, active_score: i })));
    const p = store.querySaved({ page: 2, limit: 2 });
    assert.equal(p.items.length, 2);
    assert.equal(p.total_pages, 3);
    assert.deepEqual(p.items.map((x) => x.active_score), [2, 1]);
    assert.equal(store.querySaved({ limit: 99999 }).limit, 500);
    assert.equal(store.querySaved({ page: -3 }).page, 1);
    assert.equal(store.querySaved({ q: 'không-tồn-tại' }).total_pages, 1);
  });

  test('TC-STORE-U05 sort=experience: 0 năm xếp trên ứng viên chưa rõ số năm (null)', () => {
    store.upsertMany([
      cand({ url: 'https://example.com/a', experience_years: null, active_score: 99 }),
      cand({ url: 'https://example.com/b', experience_years: 0, active_score: 1 }),
      cand({ url: 'https://example.com/c', experience_years: 5 })
    ]);
    const order = store.querySaved({ sort: 'experience' }).items.map((x) => x.url);
    assert.deepEqual(order, ['https://example.com/c', 'https://example.com/b', 'https://example.com/a']);
  });

  test('TC-STORE-U06 updateById: status ngoài enum bị bỏ qua, notes cắt 2000 ký tự, id lạ -> null', () => {
    store.upsertMany([cand()]);
    const id = store.querySaved().items[0].id;
    const u = store.updateById(id, { pipeline_status: 'HIRED', notes: 'x'.repeat(2500) });
    assert.equal(u.pipeline_status, 'hired');
    assert.equal(u.notes.length, 2000);
    assert.equal(store.updateById(id, { pipeline_status: 'deleted' }).pipeline_status, 'hired');
    assert.equal(store.updateById('nope', {}), null);
  });

  test('TC-STORE-U07 deleteById xoá đúng bản ghi, id lạ -> false', () => {
    store.upsertMany([cand()]);
    const id = store.querySaved().items[0].id;
    assert.equal(store.deleteById('nope'), false);
    assert.equal(store.deleteById(id), true);
    assert.equal(store.querySaved().total_matched, 0);
  });

  test('TC-STORE-U08 getSeenIndex/isDuplicate theo URL chuẩn hoá, email (không phân biệt hoa), SĐT', () => {
    store.upsertMany([cand({ contacts: { emails: ['nguyenvanan.qa@gmail.com'], phones: ['0912345678'] } })]);
    const seen = store.getSeenIndex();
    assert.equal(store.isDuplicate({ url: 'https://www.linkedin.com/posts/nguyenvanan_react-1/' }, seen), true);
    assert.equal(store.isDuplicate({ url: 'https://x.dev', contacts: { emails: ['NGUYENVANAN.QA@gmail.com'] } }, seen), true);
    assert.equal(store.isDuplicate({ url: 'https://x.dev', contacts: { phones: ['0912345678'] } }, seen), true);
    assert.equal(store.isDuplicate({ url: 'https://x.dev' }, seen), false);
  });

  test('TC-STORE-U09 file JSON hỏng -> đọc như kho rỗng, không ném lỗi', () => {
    fs.writeFileSync(sb.file('data', 'candidates.json'), '{not json');
    assert.equal(store.querySaved().total_matched, 0);
  });

  test('TC-STORE-U10 CSV: BOM UTF-8, header, escape dấu phẩy/nháy, xuống dòng thành khoảng trắng', () => {
    const csv = store.toCSV([cand({ title: 'Dev, "Senior"\nHCM', notes: 'a\r\nb' })]);
    assert.ok(csv.startsWith('\uFEFFScore,Status,Pipeline,Name'));
    const lines = csv.split('\n');
    assert.equal(lines.length, 2);
    assert.ok(lines[1].includes('"Dev, ""Senior"" HCM"'));
    assert.ok(lines[1].includes('a b'));
  });

  test('TC-STORE-U11 CSV chống formula injection: ô bắt đầu bằng = + - @ được vô hiệu hoá', () => {
    const csv = store.toCSV([cand({ candidate_name: '=HYPERLINK("http://evil.test","x")', title: '+SUM(1,1)', notes: '@cmd', url: '-2+3' })]);
    const row = csv.split('\n')[1];
    // A cell must not start with the raw formula character, quoted or not
    for (const bad of ['=HYPERLINK', '+SUM', '@cmd', '-2+3']) {
      assert.ok(!row.includes(`,${bad}`) && !row.includes(`,"${bad}`), `ô "${bad}" chưa được vô hiệu hoá: ${row}`);
    }
  });

  test('TC-STORE-U12 CSV: ký tự \\r đơn lẻ không được tách dòng', () => {
    const csv = store.toCSV([cand({ notes: 'dòng1\rdòng2' })]);
    assert.ok(!csv.split('\n')[1].includes('\r'));
  });
});

// ---------------- KEY STORE ----------------
test.describe('KeyStore (src/keyStore.js)', () => {
  let sb;
  let ks;
  test.beforeEach(() => {
    sb = makeSandbox();
    ks = sb.require('keyStore');
  });
  test.afterEach(() => sb.cleanup());

  test('TC-KEY-U01 tạo key: tiền tố cvhub_ + 36 hex, active, đếm 0', () => {
    const k = ks.createClientKey('  CRM Tuyển Dụng  ');
    assert.match(k.key, /^cvhub_[0-9a-f]{36}$/);
    assert.equal(k.name, 'CRM Tuyển Dụng');
    assert.equal(k.active, true);
    assert.equal(k.requestsCount, 0);
  });

  test('TC-KEY-U02 validate: key đúng tăng requestsCount + lastUsedAt; sai/khoá -> invalid', () => {
    const k = ks.createClientKey('A');
    const v = ks.validateClientKey(k.key);
    assert.equal(v.valid, true);
    assert.equal(v.client.requestsCount, 1);
    assert.ok(v.client.lastUsedAt);
    assert.equal(ks.validateClientKey('cvhub_wrong').valid, false);
    ks.toggleClientKey(k.id, false);
    assert.equal(ks.validateClientKey(k.key).valid, false);
  });

  test('TC-KEY-U03 toggle/delete id lạ -> null/false', () => {
    assert.equal(ks.toggleClientKey('nope', true), null);
    assert.equal(ks.deleteClientKey('nope'), false);
  });
});

// ---------------- VERIFIER ----------------
test.describe('Verifier (src/verifier.js)', () => {
  let mock;
  let verifier;
  let sb;
  test.before(async () => {
    sb = makeSandbox();
    verifier = sb.require('verifier');
    mock = await startMock((req, res) => {
      const routes = {
        '/ok': [200, 'text/html', '<html><title>Nguyen Van An</title><body>React developer portfolio ' + 'x '.repeat(300) + '</body></html>'],
        '/gone': [404, 'text/html', 'nope'],
        '/blocked': [403, 'text/html', 'forbidden'],
        '/file.pdf': [200, 'application/pdf', '%PDF-1.4 synthetic'],
        '/other': [200, 'text/html', '<html><title>Cooking blog</title><body>' + 'recipes pasta tomato '.repeat(60) + '</body></html>'],
        '/parked': [200, 'text/html', '<html><title>Domain is for sale</title><body>buy this domain</body></html>']
      };
      const [code, type, body] = routes[req.url] || [500, 'text/plain', 'err'];
      res.writeHead(code, { 'Content-Type': type });
      res.end(body);
    });
  });
  test.after(async () => {
    await mock.close();
    sb.cleanup();
  });

  test('TC-VER-001 LinkedIn/Facebook -> login_required, không gửi request', async () => {
    const before = mock.requests.length;
    const r = await verifier.verifyCandidate({ url: 'https://www.linkedin.com/in/abc' }, { keyword: 'React' });
    assert.equal(r.status, 'login_required');
    assert.equal(mock.requests.length, before);
  });

  test('TC-VER-002 URL không hợp lệ -> dead', async () => {
    assert.equal((await verifier.verifyCandidate({ url: 'not-a-url' })).status, 'dead');
  });

  test('TC-VER-003 phân loại: ok / dead(404) / unverified(403) / ok_file(PDF) / mismatch / dead(parked)', async () => {
    const ctx = { keyword: 'React' };
    const s = async (p) => (await verifier.verifyCandidate({ url: `${mock.url}${p}` }, ctx)).status;
    assert.equal(await s('/ok'), 'ok');
    assert.equal(await s('/gone'), 'dead');
    assert.equal(await s('/blocked'), 'unverified');
    assert.equal(await s('/file.pdf'), 'ok_file');
    assert.equal(await s('/other'), 'mismatch');
    assert.equal(await s('/parked'), 'dead');
  });

  test('TC-VER-004 verifyCandidates tách kept/dropped và dừng khi đủ needed', async () => {
    const list = ['/ok', '/gone', '/blocked'].map((p) => ({ url: `${mock.url}${p}` }));
    const { kept, dropped } = await verifier.verifyCandidates(list, { keyword: 'React' });
    assert.equal(kept.length, 2);
    assert.equal(dropped.length, 1);
    assert.equal(dropped[0].link_check.status, 'dead');
    const limited = await verifier.verifyCandidates(list, { keyword: 'React' }, 1);
    assert.equal(limited.kept.length, 1);
  });
});
