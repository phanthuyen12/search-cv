const HEADERS = { 'Content-Type': 'application/json' };

// Session expired or not logged in -> back to the login page
function redirectToLogin() {
  window.location.href = `/login.html?next=${encodeURIComponent(window.location.pathname + window.location.hash)}`;
}
let lastSearchResults = [];
let activePlatformFilter = 'all';
let lastSavedResults = [];
let activeDetailItem = null;
let activeSearchAbort = null;
let nextSearchCursor = null; // where "Tìm thêm" continues (strategy:page), null when nothing is left
let lastSearchParams = null; // params of the search "Tìm thêm" continues
let lastFilterReasons = null; // { reason: count } from the last finished search, for the empty-result hint

// Server filter reasons (server.js REJECT_LABELS) -> label and what to change in the form
const FILTER_HINTS = {
  no_contact: ['thiếu Email/SĐT', 'Bỏ chọn <b>Có Email/SĐT</b> (đoạn mô tả kết quả hiếm khi có sẵn liên hệ)'],
  no_pdf: ['không có file PDF', 'Bỏ chọn <b>Có file PDF</b>'],
  not_cv: ['file không phải CV', 'Bỏ chọn <b>Có file PDF</b> để tìm cả LinkedIn / Facebook / GitHub'],
  level: ['sai cấp bậc', 'Chọn <b>Tất cả cấp bậc</b>'],
  low_score: ['dưới điểm tối thiểu', 'Giảm điểm tối thiểu'],
  no_keyword: ['không khớp từ khoá', 'Thử từ khoá ngắn / phổ biến hơn'],
  hr: ['bài HR tuyển dụng', 'Chuyển sang chế độ <b>Mở rộng</b>'],
  hired: ['đã có việc', ''],
  wrong_source: ['sai nguồn', 'Chọn thêm nguồn khác'],
  organization: ['trang công ty/tổ chức', ''],
  not_person: ['không phải ứng viên (bài viết/quảng cáo/tài liệu)', 'Thêm từ khoá kỹ năng hoặc chức danh cụ thể hơn'],
  dead: ['link chết', ''],
  restricted: ['Drive khoá quyền', ''],
  mismatch: ['sai nội dung', '']
};

function emptySearchMessage() {
  const entries = Object.entries(lastFilterReasons || {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  if (!entries.length) return 'Không có ứng viên phù hợp. Thử bỏ chọn <b>Chỉ người mới</b> hoặc đổi bộ lọc.';
  const list = entries.map(([k, n]) => `${esc((FILTER_HINTS[k] || [k])[0])}: ${n}`).join(' · ');
  const tip = (FILTER_HINTS[entries[0][0]] || [])[1];
  return `Không có ứng viên phù hợp. Đã loại — ${list}.${tip ? `<br>Gợi ý: ${tip}.` : ''}`;
}

const PLATFORM_LABELS = {
  linkedin: 'LinkedIn Post',
  linkedin_profile: 'LinkedIn',
  facebook: 'Facebook',
  github: 'GitHub',
  pdf: 'PDF CV',
  gdrive: 'Google Drive',
  portfolio: 'Portfolio',
  personal_web: 'Web cá nhân'
};

function esc(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Only http(s) links may become an href: stored "javascript:" / "data:" URLs would run on click. */
function safeUrl(url) {
  const u = String(url || '').trim();
  return /^https?:\/\//i.test(u) ? u : '#';
}

function toast(message) {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 2400);
}

window.copyText = async (text) => {
  try {
    await navigator.clipboard.writeText(text);
    toast(`Đã copy: ${text}`);
  } catch (_) {
    toast('Không thể copy tự động');
  }
};

async function api(url, opts = {}) {
  const res = await fetch(url, { ...opts, headers: { ...HEADERS, ...(opts.headers || {}) } });
  if (res.status === 401) {
    redirectToLogin();
    throw new Error('Phiên đăng nhập đã hết hạn');
  }
  const data = await res.json();
  if (!res.ok || data.ok === false) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

const LINK_CHECK_LABELS = {
  ok: { text: '✓ Link đúng nội dung', cls: 'ok' },
  ok_file: { text: '✓ File PDF thật', cls: 'ok' },
  login_required: { text: 'Cần đăng nhập để xem', cls: 'muted' },
  unverified: { text: '? Chưa kiểm tra được', cls: 'muted' }
};

function renderLinkCheck(check) {
  if (!check) return '';
  const l = LINK_CHECK_LABELS[check.status] || { text: check.status, cls: 'muted' };
  return `<span class="link-check ${l.cls}" title="${esc(check.note || '')}">${esc(l.text)}</span>`;
}

function renderSkillTags(skills = []) {
  if (!skills || skills.length === 0) return '';
  return `<div class="tags">${skills
    .slice(0, 7)
    .map((s) => `<span class="tag">${esc(s)}</span>`)
    .join('')}</div>`;
}

function renderScoreBadge(r) {
  const b = r.score_breakdown;
  const tip = b
    ? `Intent: ${b.intent}/45 | Khớp: ${b.relevance}/25 | Mới: ${b.freshness}/15 | Liên hệ: ${b.contact}/15`
    : '';
  const cls = r.active_score >= 70 ? 'score-high' : r.active_score >= 45 ? 'score-mid' : 'score-low';
  return `<span class="score-badge ${cls}" title="${esc(tip)}">${r.active_score}</span>`;
}

function renderPlatformPill(platform) {
  const label = PLATFORM_LABELS[platform] || platform || 'Web';
  return `<span class="plat-pill">${esc(label)}</span>`;
}

function renderContactsCell(contacts) {
  const emails = contacts?.emails || [];
  const phones = contacts?.phones || [];
  if (emails.length === 0 && phones.length === 0) {
    return '<span class="sub-meta">—</span>';
  }
  const items = [
    ...emails.map((e) => `<div class="contact-chip" onclick="copyText('${esc(e)}')" title="Bấm để copy">${esc(e)}</div>`),
    ...phones.map((p) => `<div class="contact-chip" onclick="copyText('${esc(p)}')" title="Bấm để copy">${esc(p)}</div>`)
  ];
  return items.join('');
}

// Tabs
document.querySelectorAll('.nav-btn[data-tab]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-btn[data-tab]').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-pane').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
    if (btn.dataset.tab === 'ckeys') loadClientKeys();
    if (btn.dataset.tab === 'saved') loadSaved();
    if (btn.dataset.tab === 'jobs') loadJobs();
  });
});

async function loadHealth() {
  const stEl = document.getElementById('st-online');
  try {
    const h = await api('/api/health');
    stEl.textContent = `Online v${h.version || '2'}`;
    stEl.classList.remove('offline');
    document.getElementById('st-engine').textContent = h.engine || 'xray-v2';
    document.getElementById('st-ckeys').textContent = h.client_keys_count;
    document.getElementById('st-cache').textContent = `${h.cache?.hit_rate ?? 0}% (${h.cache?.entries ?? 0})`;
  } catch (_) {
    stEl.textContent = 'Offline';
    stEl.classList.add('offline');
  }
}

function collectSearchParams() {
  return new URLSearchParams({
    q: document.getElementById('s-q').value.trim(),
    skills: document.getElementById('s-skills').value.trim(),
    location: document.getElementById('s-loc').value.trim(),
    exclude: document.getElementById('s-exclude').value.trim(),
    level: document.getElementById('s-level').value,
    freshness: document.getElementById('s-fresh').value,
    platforms: document.getElementById('s-plat').value,
    mode: document.getElementById('s-mode').value,
    sort: document.getElementById('s-sort').value,
    limit: document.getElementById('s-limit')?.value || '20',
    max_pages: document.getElementById('s-pages')?.value || '3',
    only_new: document.getElementById('s-onlynew').checked,
    has_contact: document.getElementById('s-contact').checked,
    has_pdf: document.getElementById('s-haspdf').checked,
    save: document.getElementById('s-save').checked
  });
}

function renderFacetChips(facets) {
  const container = document.getElementById('facet-chips');
  const plats = Object.entries(facets?.platforms || {});
  if (plats.length === 0) {
    container.innerHTML = '';
    return;
  }

  const chips = [
    `<button class="facet-chip ${activePlatformFilter === 'all' ? 'active' : ''}" onclick="filterByPlatform('all')">Tất cả (${lastSearchResults.length})</button>`,
    ...plats.map(
      ([p, count]) =>
        `<button class="facet-chip ${activePlatformFilter === p ? 'active' : ''}" onclick="filterByPlatform('${esc(p)}')">${PLATFORM_LABELS[p] || esc(p)} (${count})</button>`
    )
  ];
  container.innerHTML = chips.join('');
}

window.filterByPlatform = (plat) => {
  activePlatformFilter = plat;
  renderSearchTable();
  document.querySelectorAll('#facet-chips .facet-chip').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('onclick')?.includes(`'${plat}'`));
  });
};

function renderSearchTable() {
  const tbody = document.getElementById('search-tbody');
  const rows = lastSearchResults
    .map((r, originalIdx) => ({ r, originalIdx }))
    .filter(({ r }) => activePlatformFilter === 'all' || r.platform === activePlatformFilter);

  if (rows.length === 0) {
    tbody.innerHTML = `
      <tr><td colspan="5" class="empty">
        ${emptySearchMessage()}
      </td></tr>`;
    return;
  }

  tbody.innerHTML = rows
    .map(
      ({ r, originalIdx }) => `
    <tr>
      <td>${renderScoreBadge(r)}</td>
      <td>
        ${renderPlatformPill(r.platform)}
        <div class="sub-meta">${esc(r.seniority && r.seniority !== 'unknown' ? r.seniority : '—')}${r.experience_years !== null && r.experience_years !== undefined ? ` · ${r.experience_years} năm` : ''}</div>
      </td>
      <td>
        ${r.candidate_name ? `<div class="cand-name">${esc(r.candidate_name)}</div>` : ''}
        <a class="cand-link" href="${esc(safeUrl(r.url))}" target="_blank">${esc(r.title)}</a>
        ${renderLinkCheck(r.link_check)}
        <div class="snippet">${esc(r.snippet)}</div>
        ${renderSkillTags(r.skills)}
      </td>
      <td>${renderContactsCell(r.contacts)}</td>
      <td>
        <div class="row-gap" style="gap:6px;">
          <button class="btn btn-ghost" onclick="openDetail('search', ${originalIdx})">Chi tiết</button>
          <a class="btn btn-ghost" href="${esc(safeUrl(r.url))}" target="_blank" title="Mở link gốc">↗</a>
        </div>
      </td>
    </tr>
  `
    )
    .join('');
}

// Clear Cache
document.getElementById('btn-clear-cache').addEventListener('click', async () => {
  try {
    const res = await api('/api/admin/cache/clear', { method: 'POST' });
    toast(`Đã xóa ${res.cleared} mục trong Cache`);
    loadHealth();
  } catch (err) {
    toast(`Lỗi: ${err.message}`);
  }
});

// Preview X-Ray Query
document.getElementById('btn-preview-query').addEventListener('click', async () => {
  const box = document.getElementById('query-preview-box');
  if (box.style.display === 'block') {
    box.style.display = 'none';
    return;
  }
  try {
    const qs = collectSearchParams();
    const data = await api(`/api/cv/preview-query?${qs.toString()}`);
    box.textContent = Object.entries(data.queries)
      .map(([p, q]) => `[${p}] ${q}`)
      .join('\n');
    box.style.display = 'block';
  } catch (err) {
    toast(`Lỗi: ${err.message}`);
  }
});

function appendLiveLog(message) {
  const wrap = document.getElementById('live-log-wrap');
  const body = document.getElementById('live-log-body');
  wrap.style.display = 'block';
  const time = new Date().toLocaleTimeString('vi-VN', { hour12: false });
  const line = document.createElement('div');
  line.className = 'log-line';
  line.innerHTML = `<span class="log-time">[${time}]</span>${esc(message)}`;
  body.appendChild(line);
  body.scrollTop = body.scrollHeight;
}

document.getElementById('btn-toggle-log').addEventListener('click', () => {
  const body = document.getElementById('live-log-body');
  const btn = document.getElementById('btn-toggle-log');
  const hidden = body.style.display === 'none';
  body.style.display = hidden ? 'block' : 'none';
  btn.textContent = hidden ? 'Ẩn log' : 'Hiện log';
});

function updateSearchStats(data, running = false) {
  const strip = document.getElementById('stats-strip');
  const meta = document.getElementById('search-meta');
  strip.style.display = 'flex';
  const statusLabel = running ? 'Đang quét' : data.cached ? 'Cache' : 'Hoàn tất';
  meta.innerHTML = `
    <span>Kết quả: <b>${data.total}/${data.requested_limit}</b></span>
    <span>Thời gian: <b>${data.took_ms}ms</b> (${statusLabel})</span>
    <span>Vòng lặp: <b>${data.rounds_run}</b></span>
    <span>Có liên hệ: <b>${data.facets?.with_contact ?? 0}</b></span>
    <span>Có PDF: <b>${data.facets?.with_pdf ?? 0}</b></span>
    <span>Trùng đã lưu: <b>${data.skipped_duplicates ?? 0}</b></span>
    <span>Đã lọc bỏ: <b>${data.filtered_out}</b></span>
  `;
  renderFacetChips(data.facets);
}

function normUrl(url) {
  return String(url || '').trim().split('?')[0].replace(/\/+$/, '').toLowerCase();
}

function updateLoadMore() {
  const wrap = document.getElementById('load-more-wrap');
  const hint = document.getElementById('load-more-hint');
  wrap.style.display = nextSearchCursor && !activeSearchAbort ? 'block' : 'none';
  if (nextSearchCursor) {
    const [, page] = nextSearchCursor.split(':');
    hint.textContent = `Tiếp tục quét từ trang ${page} (${lastSearchParams?.get('max_pages') || 3} trang mỗi lần)`;
  }
}

// Run Search (Live SSE Streaming + Instant Stop)
// append=true: "Tìm thêm" — same query, continue from nextSearchCursor, add to the current list
async function runSearch(append = false) {
  if (append === true && !nextSearchCursor) return;
  append = append === true;
  if (activeSearchAbort) {
    activeSearchAbort.abort();
    activeSearchAbort = null;
  }

  const btn = document.getElementById('btn-run-search');
  const stopBtn = document.getElementById('btn-stop-search');
  const tbody = document.getElementById('search-tbody');
  const logBody = document.getElementById('live-log-body');
  const logStatus = document.getElementById('live-log-status');

  const controller = new AbortController();
  activeSearchAbort = controller;

  const loadMoreBtn = document.getElementById('btn-load-more');
  const qs = append ? new URLSearchParams(lastSearchParams) : collectSearchParams();
  if (append) qs.set('cursor', nextSearchCursor);
  else lastSearchParams = new URLSearchParams(qs);
  const shownUrls = new Set(append ? lastSearchResults.map((r) => normUrl(r.url)) : []);
  const startCount = append ? lastSearchResults.length : 0;
  const resumeCursor = append ? nextSearchCursor : null; // restored if this run is stopped
  nextSearchCursor = null;
  updateLoadMore();
  loadMoreBtn.disabled = true;

  if (!append) {
    lastSearchResults = [];
    activePlatformFilter = 'all';
    lastFilterReasons = null;
  }
  logBody.innerHTML = '';
  logBody.style.display = 'block';
  document.getElementById('btn-toggle-log').textContent = 'Ẩn log';
  logStatus.textContent = 'Đang quét trực tiếp...';

  btn.disabled = true;
  btn.textContent = 'Đang quét...';
  stopBtn.style.display = 'inline-flex';

  if (!append) {
    tbody.innerHTML = `
    <tr><td colspan="5">
      <div class="loader-wrap">
        <div class="spinner"></div>
        <div>Đang quét X-Ray v2 — kết quả và log sẽ hiển thị liên tục theo từng trang...</div>
      </div>
    </td></tr>`;
  }

  // Drop results already on screen (another strategy can return the same URL again)
  const fresh = (list) =>
    (list || []).filter((r) => {
      const u = normUrl(r.url);
      if (shownUrls.has(u)) return false;
      shownUrls.add(u);
      return true;
    });

  try {
    const res = await fetch(`/api/cv/search-stream?${qs.toString()}`, {
      signal: controller.signal
    });
    if (res.status === 401) {
      redirectToLogin();
      throw new Error('Phiên đăng nhập đã hết hạn');
    }

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `HTTP ${res.status}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const chunks = buffer.split('\n\n');
      buffer = chunks.pop() || '';

      for (const chunk of chunks) {
        const lines = chunk.split('\n');
        let evName = 'message';
        let dataStr = '';
        for (const l of lines) {
          if (l.startsWith('event:')) evName = l.slice(6).trim();
          else if (l.startsWith('data:')) dataStr += l.slice(5).trim();
        }
        if (!dataStr) continue;
        const payload = JSON.parse(dataStr);

        if (evName === 'log') {
          appendLiveLog(payload.message);
        } else if (evName === 'batch') {
          const added = fresh(payload.added);
          if (added.length > 0) {
            lastSearchResults.push(...added);
            renderSearchTable();
          }
          updateSearchStats({ ...payload, total: lastSearchResults.length }, true);
        } else if (evName === 'done') {
          lastFilterReasons = payload.filter_reasons || null;
          if (Array.isArray(payload.results)) {
            // Final, sorted list of this run; earlier runs ("Tìm thêm") stay above it
            const kept = lastSearchResults.slice(0, startCount);
            const keptUrls = new Set(kept.map((r) => normUrl(r.url)));
            lastSearchResults = [...kept, ...payload.results.filter((r) => !keptUrls.has(normUrl(r.url)))];
            renderSearchTable();
          }
          nextSearchCursor = payload.next_cursor || null;
          const gained = lastSearchResults.length - startCount;
          updateSearchStats({ ...payload, total: lastSearchResults.length }, false);
          logStatus.textContent = `Hoàn tất (+${gained} CV · tổng ${lastSearchResults.length} · ${payload.pages_scanned ?? '?'} trang · ${payload.took_ms}ms)`;
          appendLiveLog(
            `Hoàn tất: +${gained} ứng viên (${payload.pages_scanned ?? '?'} trang) trong ${payload.took_ms}ms.` +
              (nextSearchCursor ? ' Bấm "Tìm thêm" để quét tiếp.' : ' Đã quét hết các chiến lược tìm kiếm.')
          );
          loadHealth();
        } else if (evName === 'error') {
          throw new Error(payload.error || 'Stream error');
        }
      }
    }

    if (lastSearchResults.length === 0) {
      renderSearchTable();
    }
  } catch (err) {
    if (err.name === 'AbortError') {
      if (!nextSearchCursor && resumeCursor) nextSearchCursor = resumeCursor;
      logStatus.textContent = `Đã dừng (${lastSearchResults.length} CV)`;
      appendLiveLog(`Đã dừng theo yêu cầu — giữ lại ${lastSearchResults.length} ứng viên đã tìm được.`);
      if (lastSearchResults.length === 0) renderSearchTable();
      toast(`Đã dừng tìm kiếm (${lastSearchResults.length} CV)`);
    } else {
      logStatus.textContent = 'Lỗi tìm kiếm';
      appendLiveLog(`Lỗi: ${err.message}`);
      if (lastSearchResults.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5" class="empty">Lỗi: ${esc(err.message)}</td></tr>`;
      }
      toast(`Lỗi: ${err.message}`);
    }
  } finally {
    if (activeSearchAbort === controller) activeSearchAbort = null;
    btn.disabled = false;
    btn.textContent = 'Tìm ứng viên';
    stopBtn.style.display = 'none';
    loadMoreBtn.disabled = false;
    updateLoadMore();
    loadHealth();
  }
}

document.getElementById('btn-stop-search').addEventListener('click', () => {
  if (activeSearchAbort) {
    activeSearchAbort.abort();
  }
});

document.getElementById('btn-run-search').addEventListener('click', () => runSearch(false));
document.getElementById('btn-load-more').addEventListener('click', () => runSearch(true));
['s-q', 's-skills', 's-loc', 's-exclude', 's-limit', 's-pages'].forEach((id) => {
  document.getElementById(id)?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') runSearch(false);
  });
});

// CLIENT API KEYS
async function loadClientKeys() {
  const tbody = document.getElementById('ckeys-tbody');
  try {
    const data = await api('/api/admin/client-keys');
    if (data.keys.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty">Chưa có Client API Key nào — bên thứ 3 chưa gọi được API (chỉ Hub đã đăng nhập mới dùng được).</td></tr>';
      return;
    }
    tbody.innerHTML = data.keys
      .map(
        (k) => `
      <tr>
        <td><b>${esc(k.name)}</b></td>
        <td class="mono">
          <span class="contact-chip" onclick="copyText('${esc(k.key)}')" title="Bấm để copy">${esc(k.key)}</span>
        </td>
        <td>${k.requestsCount || 0}</td>
        <td>${k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : '—'}</td>
        <td><span class="pill ${k.active ? 'pill-ok' : 'pill-err'}">${k.active ? 'Active' : 'Revoked'}</span></td>
        <td>
          <div class="row-gap" style="gap:6px;">
            <button class="btn btn-ghost" onclick="toggleCKey('${k.id}', ${!k.active})">${k.active ? 'Khóa' : 'Mở'}</button>
            <button class="btn btn-danger" onclick="delCKey('${k.id}')">Xóa</button>
          </div>
        </td>
      </tr>
    `
      )
      .join('');
    loadHealth();
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="6" class="empty">${esc(err.message)}</td></tr>`;
  }
}

document.getElementById('btn-create-ckey').addEventListener('click', async () => {
  const name = document.getElementById('ck-name').value.trim() || 'External App';
  await api('/api/admin/client-keys', { method: 'POST', body: JSON.stringify({ name }) });
  document.getElementById('ck-name').value = '';
  toast('Đã tạo Client API Key mới');
  loadClientKeys();
});

window.toggleCKey = async (id, active) => {
  await api(`/api/admin/client-keys/${id}`, { method: 'PATCH', body: JSON.stringify({ active }) });
  loadClientKeys();
};

window.delCKey = async (id) => {
  if (!confirm('Xóa Client API Key này?')) return;
  await api(`/api/admin/client-keys/${id}`, { method: 'DELETE' });
  toast('Đã xóa Client API Key');
  loadClientKeys();
};

// SAVED CVS
function collectSavedParams() {
  return new URLSearchParams({
    q: document.getElementById('sv-q').value.trim(),
    level: document.getElementById('sv-level').value,
    status: document.getElementById('sv-status').value,
    has_contact: document.getElementById('sv-contact').checked,
    has_pdf: document.getElementById('sv-haspdf').checked
  });
}

async function loadSaved() {
  const tbody = document.getElementById('saved-tbody');
  try {
    const qs = collectSavedParams();
    const data = await api(`/api/cv/saved?${qs.toString()}`);
    if (data.results.length === 0) {
      lastSavedResults = [];
      tbody.innerHTML = '<tr><td colspan="6" class="empty">Không có ứng viên nào khớp bộ lọc.</td></tr>';
      return;
    }
    lastSavedResults = data.results;
    tbody.innerHTML = data.results
      .map(
        (r, idx) => `
      <tr>
        <td>${renderScoreBadge(r)}</td>
        <td>
          ${renderPlatformPill(r.platform)}
          <div class="sub-meta">${esc(r.seniority && r.seniority !== 'unknown' ? r.seniority : '—')}${r.experience_years !== null && r.experience_years !== undefined ? ` · ${r.experience_years}y` : ''}</div>
        </td>
        <td>
          ${r.candidate_name ? `<div class="cand-name">${esc(r.candidate_name)}</div>` : ''}
          <a class="cand-link" href="${esc(safeUrl(r.url))}" target="_blank">${esc(r.title)}</a>
          ${renderSkillTags(r.skills)}
        </td>
        <td>${renderContactsCell(r.contacts)}</td>
        <td>
          <select class="inp inp-sm" style="width:120px;" onchange="updatePipeline('${r.id}', this.value)">
            ${['new', 'contacted', 'interview', 'hired', 'rejected']
              .map((st) => `<option value="${st}" ${(r.pipeline_status || 'new') === st ? 'selected' : ''}>${st}</option>`)
              .join('')}
          </select>
        </td>
        <td>
          <div class="row-gap" style="gap:6px;">
            <button class="btn btn-ghost" onclick="openDetail('saved', ${idx})">Chi tiết</button>
            <button class="btn btn-danger" onclick="delSaved('${r.id}')">Xóa</button>
          </div>
        </td>
      </tr>
    `
      )
      .join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="6" class="empty">${esc(err.message)}</td></tr>`;
  }
}

document.getElementById('btn-load-saved').addEventListener('click', loadSaved);
document.getElementById('sv-q').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') loadSaved();
});

document.getElementById('btn-export-csv').addEventListener('click', async () => {
  const qs = collectSavedParams();
  const res = await fetch(`/api/cv/saved/export?${qs.toString()}`);
  if (res.status === 401) return redirectToLogin();
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `candidates_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
  toast('Đã xuất file CSV');
});

window.updatePipeline = async (id, pipeline_status) => {
  await api(`/api/cv/saved/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ pipeline_status })
  });
  toast(`Đã chuyển trạng thái → ${pipeline_status}`);
};

window.delSaved = async (id) => {
  await api(`/api/cv/saved/${id}`, { method: 'DELETE' });
  toast('Đã xóa ứng viên');
  loadSaved();
};

// SLIDE-OVER DETAIL DRAWER
function renderScoreBars(b = {}) {
  const items = [
    { label: 'Intent', val: b.intent ?? 0, max: 45 },
    { label: 'Độ khớp', val: b.relevance ?? 0, max: 25 },
    { label: 'Độ mới', val: b.freshness ?? 0, max: 15 },
    { label: 'Liên hệ', val: b.contact ?? 0, max: 15 }
  ];
  return `
    <div class="score-bars">
      ${items
        .map(
          (i) => `
        <div class="bar-row">
          <span>${i.label}</span>
          <div class="bar-track"><div class="bar-fill" style="width:${Math.round((i.val / i.max) * 100)}%"></div></div>
          <span style="text-align:right;">${i.val}/${i.max}</span>
        </div>
      `
        )
        .join('')}
    </div>
  `;
}

function renderDetailContent(item, deepData = null) {
  const mergedEmails = [...new Set([...(item.contacts?.emails || []), ...(deepData?.extracted?.contacts?.emails || [])])];
  const mergedPhones = [...new Set([...(item.contacts?.phones || []), ...(deepData?.extracted?.contacts?.phones || [])])];
  const mergedSkills = [...new Set([...(item.skills || []), ...(deepData?.extracted?.skills || [])])];

  return `
    <div class="detail-grid">
      <div class="detail-card">
        <div class="detail-label">Phân tích điểm (${item.active_score}/100)</div>
        ${renderScoreBars(item.score_breakdown)}
      </div>
      <div class="detail-card">
        <div class="detail-label">Hồ sơ &amp; Nguồn</div>
        <div style="margin-bottom:6px;">${renderPlatformPill(item.platform)}</div>
        <div class="sub-meta" style="color:var(--text);">Cấp bậc: <b>${esc(item.seniority || 'Chưa rõ')}</b></div>
        <div class="sub-meta" style="color:var(--text);">Kinh nghiệm: <b>${item.experience_years !== null && item.experience_years !== undefined ? `${item.experience_years} năm` : 'Chưa rõ'}</b></div>
        ${item.posted_at ? `<div class="sub-meta">Đăng lúc: ${esc(item.posted_at)}</div>` : ''}
      </div>
      <div class="detail-card">
        <div class="detail-label">Liên hệ trích xuất</div>
        ${renderContactsCell({ emails: mergedEmails, phones: mergedPhones })}
      </div>
      <div class="detail-card">
        <div class="detail-label">Kỹ năng phát hiện</div>
        ${renderSkillTags(mergedSkills) || '<div class="sub-meta">Chưa trích xuất được</div>'}
      </div>
    </div>

    <div class="detail-card">
      <div class="detail-label">URL nguồn</div>
      <a class="cand-link mono" href="${esc(safeUrl(item.url))}" target="_blank" style="word-break:break-all;font-size:12px;">${esc(item.url)}</a>
      ${item.link_check ? `<div class="sub-meta" style="margin-top:6px;">${renderLinkCheck(item.link_check)} ${esc(item.link_check.note || '')}</div>` : ''}
    </div>

    <div class="detail-card">
      <div class="detail-label">Tóm tắt (Snippet)</div>
      <div class="code-box" style="white-space:pre-wrap;">${esc(item.snippet || '(Không có mô tả)')}</div>
    </div>

    ${
      item.platform === 'pdf' || /\.pdf(\?|$)/i.test(String(item.url || ''))
        ? `<div class="detail-card">
            <div class="row-gap" style="justify-content:space-between;margin-bottom:8px;">
              <div class="detail-label" style="margin:0;">Xem trước File CV PDF</div>
              <a class="btn btn-ghost" href="${esc(safeUrl(item.url))}" target="_blank" style="padding:3px 8px;font-size:11.5px;">Mở toàn màn hình ↗</a>
            </div>
            <iframe src="${esc(safeUrl(item.url))}" style="width:100%;height:520px;border:1px solid var(--border);border-radius:6px;background:#fff;" loading="lazy"></iframe>
          </div>`
        : ''
    }

    ${
      deepData
        ? `<div class="detail-card">
            <div class="detail-label">Nội dung đọc sâu từ trang gốc (${deepData.took_ms}ms)</div>
            ${deepData.note ? `<div class="sub-meta" style="color:var(--text);margin-bottom:8px;">${esc(deepData.note)}</div>` : ''}
            ${
              deepData.content_preview
                ? `<div class="code-box" style="white-space:pre-wrap;max-height:260px;overflow-y:auto;">${esc(deepData.content_preview)}</div>`
                : ''
            }
          </div>`
        : ''
    }
  `;
}

function closeDrawer() {
  document.getElementById('detail-drawer').classList.remove('open');
}

window.openDetail = (source, idx) => {
  const list = source === 'saved' ? lastSavedResults : source === 'job' ? lastJobResults : lastSearchResults;
  const item = list[idx];
  if (!item) return;
  activeDetailItem = item;
  document.getElementById('dm-title').textContent = item.candidate_name || item.title || 'Chi tiết ứng viên';
  document.getElementById('dm-sub').textContent = item.title || '';
  document.getElementById('dm-open-link').href = safeUrl(item.url);
  document.getElementById('dm-body').innerHTML = renderDetailContent(item, null);
  document.getElementById('detail-drawer').classList.add('open');
};

document.getElementById('dm-close').addEventListener('click', closeDrawer);
document.getElementById('detail-drawer').addEventListener('click', (e) => {
  if (e.target.id === 'detail-drawer') closeDrawer();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeDrawer();
});

document.getElementById('dm-fetch-btn').addEventListener('click', async () => {
  if (!activeDetailItem?.url) return;
  const btn = document.getElementById('dm-fetch-btn');
  btn.disabled = true;
  btn.textContent = 'Đang đọc...';
  try {
    const data = await api(`/api/cv/detail?url=${encodeURIComponent(activeDetailItem.url)}`);
    document.getElementById('dm-body').innerHTML = renderDetailContent(activeDetailItem, data);
    toast('Đã đọc xong nội dung trang gốc');
  } catch (err) {
    toast(`Lỗi: ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Đọc sâu từ trang gốc';
  }
});

loadHealth();

// ==================== CHROME WORKER JOBS TAB ====================
let jobsPollTimer = null;
let viewingJobId = null;
let lastJobResults = [];

async function loadJobs() {
  const tbody = document.getElementById('jobs-tbody');
  if (!tbody) return;
  try {
    const data = await api('/api/jobs?limit=30');
    const jobs = data.jobs || [];
    if (jobs.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty">Chưa có lệnh quét nào. Điền tiêu chí ở trên rồi bấm <b>Gửi lệnh quét</b>.</td></tr>';
      return;
    }
    tbody.innerHTML = jobs
      .map(
        (j) => `
      <tr>
        <td><span class="pill ${j.status === 'done' || j.status === 'running' ? 'pill-ok' : 'pill-err'}">${esc(j.status)}</span></td>
        <td>
          <div class="mono" style="font-size:11.5px;word-break:break-word;">${esc(j.query)}</div>
          <div class="sub-meta">Trang: ${j.currentPage || 0}${j.logs?.length ? ` · ${esc(j.logs[j.logs.length - 1])}` : ''}</div>
        </td>
        <td><b>${j.totalFound || 0}</b> / ${j.targetLimit}</td>
        <td class="sub-meta">${j.updatedAt ? new Date(j.updatedAt).toLocaleString('vi-VN') : '—'}</td>
        <td>
          <div class="row-gap" style="gap:6px;">
            <button class="btn btn-ghost" onclick="viewJobDetail('${esc(j.id)}')">Xem CV</button>
            ${j.status === 'queued' || j.status === 'running' || j.status === 'paused_captcha' ? `<button class="btn btn-danger" onclick="stopWorkerJob('${esc(j.id)}')">Dừng</button>` : ''}
          </div>
        </td>
      </tr>
    `
      )
      .join('');

    if (viewingJobId) viewJobDetail(viewingJobId, true);
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="5" class="empty">Lỗi: ${esc(err.message)}</td></tr>`;
  }
}

window.viewJobDetail = async (id, silent = false) => {
  viewingJobId = id;
  try {
    const data = await api(`/api/jobs/${id}`);
    const j = data.job;
    document.getElementById('job-detail-card').style.display = 'block';
    document.getElementById('jd-title').textContent = `Job #${j.id.slice(0, 8)} · ${j.status} · ${j.totalFound}/${j.targetLimit} CV`;
    document.getElementById('jd-logs').textContent = (j.logs || []).join('\n');
    const tb = document.getElementById('jd-results-tbody');
    lastJobResults = j.results || [];
    if (lastJobResults.length === 0) {
      tb.innerHTML = '<tr><td colspan="5" class="empty">Chưa có CV nào được trả về cho job này.</td></tr>';
    } else {
      tb.innerHTML = lastJobResults
        .map(
          (c, idx) => `
        <tr>
          <td><span class="plat-pill">${esc(c.platform || 'pdf')}</span></td>
          <td>
            ${c.candidate_name ? `<div class="cand-name">${esc(c.candidate_name)}</div>` : ''}
            <a class="cand-link" href="${safeUrl(c.url)}" target="_blank">${esc(c.title || c.url)}</a>
            <div class="snippet">${esc(c.snippet)}</div>
            ${renderSkillTags(c.skills)}
          </td>
          <td>${renderContactsCell(c.contacts)}</td>
          <td class="sub-meta">${esc(c.posted_at || '—')}</td>
          <td>
            <div class="row-gap" style="gap:6px;">
              <button class="btn btn-ghost" onclick="openDetail('job', ${idx})">Chi tiết</button>
              <a class="btn btn-ghost" href="${safeUrl(c.url)}" target="_blank" title="Mở link gốc">↗</a>
            </div>
          </td>
        </tr>
      `
        )
        .join('');
    }
  } catch (err) {
    if (!silent) toast(`Lỗi tải chi tiết job: ${err.message}`);
  }
};

window.stopWorkerJob = async (id) => {
  await api(`/api/jobs/${id}/stop`, { method: 'POST' });
  toast('Đã gửi lệnh dừng job');
  loadJobs();
};

document.querySelectorAll('#jb-presets .facet-chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.getElementById('jb-role').value = btn.dataset.role || '';
    document.getElementById('jb-skill').value = btn.dataset.skill || '';
    toast(`Đã chọn mẫu: ${btn.textContent}`);
  });
});

document.getElementById('btn-create-job')?.addEventListener('click', async () => {
  const role = document.getElementById('jb-role').value.trim();
  if (!role) return toast('Vui lòng nhập Vị trí / Ngành nghề');
  try {
    const res = await api('/api/jobs', {
      method: 'POST',
      body: JSON.stringify({
        role,
        skills: document.getElementById('jb-skill').value.trim(),
        location: document.getElementById('jb-loc').value.trim(),
        type: document.getElementById('jb-type').value,
        timeRange: document.getElementById('jb-time').value,
        level: document.getElementById('jb-level').value,
        limit: parseInt(document.getElementById('jb-limit').value || '20', 10)
      })
    });
    toast('Đã gửi lệnh cho Chrome Worker!');
    viewingJobId = res.job.id;
    loadJobs();
  } catch (err) {
    toast(`Lỗi: ${err.message}`);
  }
});

document.getElementById('btn-refresh-jobs')?.addEventListener('click', loadJobs);
document.getElementById('btn-close-job-detail')?.addEventListener('click', () => {
  viewingJobId = null;
  document.getElementById('job-detail-card').style.display = 'none';
});

setInterval(() => {
  const jobsPane = document.getElementById('tab-jobs');
  if (jobsPane && jobsPane.classList.contains('active')) loadJobs();
}, 4000);

document.getElementById('btn-logout')?.addEventListener('click', async () => {
  await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
  window.location.href = '/login.html';
});
