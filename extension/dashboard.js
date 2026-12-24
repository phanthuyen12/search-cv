let currentState = null;

const LEVEL_QUERY_MAP = {
  intern: '("Intern" OR "Thực tập")',
  fresher: '("Fresher" OR "Graduate")',
  junior: '"Junior"',
  middle: '("Middle" OR "Mid-level")',
  senior: '"Senior"',
  lead: '("Lead" OR "Manager")'
};

const PLATFORM_LABELS = {
  pdf: 'File PDF',
  gdrive: 'Google Drive',
  linkedin_profile: 'LinkedIn',
  linkedin: 'LinkedIn',
  github: 'GitHub',
  facebook: 'Facebook',
  web: 'Web'
};

function esc(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function toast(msg) {
  const c = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  c.appendChild(el);
  setTimeout(() => el.remove(), 2500);
}

function buildQueryFromCriteria() {
  const roles = document
    .getElementById('f-role')
    .value.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const skills = document
    .getElementById('f-skill')
    .value.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const loc = document.getElementById('f-loc').value.trim();
  const type = document.getElementById('f-type').value;
  const level = document.getElementById('f-level').value;
  const excludes = document
    .getElementById('f-exclude')
    .value.split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const parts = [];
  if (type === 'gdrive') parts.push('site:drive.google.com/file/d/ ("CV" OR "Resume")');
  else if (type === 'linkedin') parts.push('site:linkedin.com/in/');
  else if (type === 'github') parts.push('site:github.com');

  if (roles.length === 1) parts.push(`"${roles[0]}"`);
  else if (roles.length > 1) parts.push(`(${roles.map((r) => `"${r}"`).join(' OR ')})`);

  if (level && LEVEL_QUERY_MAP[level]) parts.push(LEVEL_QUERY_MAP[level]);
  skills.forEach((s) => parts.push(`"${s}"`));
  if (type === 'pdf') {
    parts.push('("CV" OR "Resume" OR "Curriculum Vitae")');
    parts.push('filetype:pdf');
    parts.push('-"khóa luận" -"luận văn" -"company profile" -"credentials" -"hồ sơ năng lực"');
  }
  if (loc) parts.push(`"${loc}"`);
  excludes.forEach((ex) => parts.push(`-"${ex.replace(/"/g, '')}"`));

  return parts.join(' ').trim();
}

function syncQueryPreview() {
  if (!document.getElementById('chk-custom-q').checked) {
    document.getElementById('q-input').value = buildQueryFromCriteria();
  }
}

function csvCell(val) {
  const s = String(val ?? '').replace(/\r?\n/g, ' ');
  return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function formatTime(isoStr) {
  if (!isoStr) return '—';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return String(isoStr);
  return d.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  });
}

function renderContacts(contacts) {
  const emails = contacts?.emails || [];
  const phones = contacts?.phones || [];
  if (emails.length === 0 && phones.length === 0) return '<span style="color:var(--text-dim);">—</span>';
  return [
    ...emails.map((e) => `<div><button class="chip" data-copy="${esc(e)}" title="Bấm để copy" style="margin-bottom:3px;font-family:monospace;">${esc(e)}</button></div>`),
    ...phones.map((p) => `<div><button class="chip" data-copy="${esc(p)}" title="Bấm để copy" style="margin-bottom:3px;font-family:monospace;">${esc(p)}</button></div>`)
  ].join('');
}

function renderSkills(skills = []) {
  if (!skills || skills.length === 0) return '';
  return `<div class="presets" style="margin-top:6px;margin-bottom:0;">${skills
    .slice(0, 6)
    .map((s) => `<span class="plat-pill" style="font-weight:500;color:var(--text-muted);">${esc(s)}</span>`)
    .join('')}</div>`;
}

function exportCSV(list) {
  if (!list || list.length === 0) {
    toast('Chưa có hồ sơ nào để xuất Excel');
    return;
  }
  const headers = [
    'STT',
    'Ten ung vien',
    'Loai ho so',
    'Cap bac',
    'Kinh nghiem (nam)',
    'Ky nang',
    'Email',
    'SDT',
    'Thoi gian dang',
    'Thoi gian quet',
    'Tieu de',
    'Link CV',
    'Mo ta'
  ];
  const rows = list.map((c, idx) =>
    [
      idx + 1,
      c.candidate_name || '',
      PLATFORM_LABELS[c.platform] || c.platform || '',
      c.seniority && c.seniority !== 'unknown' ? c.seniority : '',
      c.experience_years ?? '',
      (c.skills || []).join('; '),
      (c.contacts?.emails || []).join('; '),
      (c.contacts?.phones || []).join('; '),
      c.posted_at || '',
      formatTime(c.scanned_at),
      c.title || '',
      c.url || '',
      c.snippet || ''
    ]
      .map(csvCell)
      .join(',')
  );
  const csv = '\uFEFF' + [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `danh_sach_cv_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
  toast(`Đã xuất ${list.length} hồ sơ ra file Excel CSV`);
}

function renderTableRows(list, includeDelete = false) {
  if (!list || list.length === 0) {
    return '<tr><td colspan="6" class="empty">Chưa có hồ sơ nào phù hợp.</td></tr>';
  }
  return list
    .map(
      (c, idx) => `
    <tr>
      <td style="color:var(--text-dim);">${idx + 1}</td>
      <td>
        <span class="plat-pill">${esc(PLATFORM_LABELS[c.platform] || c.platform || 'Web')}</span>
        ${
          c.seniority && c.seniority !== 'unknown'
            ? `<div style="font-size:11px;color:var(--text-dim);margin-top:4px;text-transform:capitalize;">${esc(c.seniority)}${c.experience_years !== null && c.experience_years !== undefined ? ` · ${c.experience_years}y` : ''}</div>`
            : ''
        }
      </td>
      <td>
        ${c.candidate_name ? `<div style="font-weight:700;margin-bottom:2px;">${esc(c.candidate_name)}</div>` : ''}
        <a class="cand-link" href="${esc(c.url)}" target="_blank">${esc(c.title || c.url)}</a>
        <div class="snippet">${esc(c.snippet)}</div>
        ${renderSkills(c.skills)}
      </td>
      <td>${renderContacts(c.contacts)}</td>
      <td style="font-size:11.5px;color:var(--text-muted);white-space:nowrap;">
        ${c.posted_at ? `<div>Đăng: <b>${esc(c.posted_at)}</b></div>` : ''}
        <div style="color:var(--text-dim);">Quét: ${esc(formatTime(c.scanned_at))}</div>
      </td>
      <td>
        <div class="row-gap" style="gap:6px;">
          <a class="btn btn-ghost" href="${esc(c.url)}" target="_blank">Xem CV ↗</a>
          <button class="btn btn-ghost" data-copy="${esc(c.url)}">Copy</button>
          ${includeDelete ? `<button class="btn btn-danger" data-del="${esc(c.url)}">Xóa</button>` : ''}
        </div>
      </td>
    </tr>
  `
    )
    .join('');
}

function renderCollectedTab() {
  const list = currentState?.collected || [];
  const q = (document.getElementById('f-q').value || '').trim().toLowerCase();
  const plat = document.getElementById('f-plat').value;
  const onlyContact = document.getElementById('f-has-contact')?.checked;

  const filtered = list.filter((c) => {
    if (plat && c.platform !== plat) return false;
    if (onlyContact && (c.contacts?.emails || []).length === 0 && (c.contacts?.phones || []).length === 0) {
      return false;
    }
    if (q) {
      const hay = `${c.candidate_name || ''} ${c.title} ${c.snippet} ${c.url} ${(c.skills || []).join(' ')} ${(c.contacts?.emails || []).join(' ')} ${(c.contacts?.phones || []).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  document.getElementById('collected-tbody').innerHTML = renderTableRows(filtered, true);
}

function renderState(st) {
  if (!st) return;
  currentState = st;

  const collected = st.collected || [];
  const target = st.targetLimit || 50;
  const pdfCount = collected.filter((c) => c.platform === 'pdf' || c.platform === 'gdrive').length;
  const contactCount = collected.filter(
    (c) => (c.contacts?.emails || []).length > 0 || (c.contacts?.phones || []).length > 0
  ).length;

  const badge = document.getElementById('status-badge');
  const btnStart = document.getElementById('btn-start');
  const btnResume = document.getElementById('btn-resume');
  const btnStop = document.getElementById('btn-stop');
  const captchaAlert = document.getElementById('captcha-alert');

  badge.className = 'badge';
  if (st.status === 'running') {
    badge.textContent = 'Đang tìm';
    badge.classList.add('running');
    btnStart.style.display = 'none';
    btnResume.style.display = 'none';
    btnStop.style.display = 'inline-flex';
    captchaAlert.style.display = 'none';
  } else if (st.status === 'paused_captcha') {
    badge.textContent = 'Tạm dừng';
    badge.classList.add('paused');
    btnStart.style.display = 'none';
    btnResume.style.display = 'inline-flex';
    btnStop.style.display = 'inline-flex';
    captchaAlert.style.display = 'flex';
  } else {
    badge.textContent = 'Sẵn sàng';
    btnStart.style.display = 'inline-flex';
    btnResume.style.display = 'none';
    btnStop.style.display = 'none';
    captchaAlert.style.display = 'none';
  }

  document.getElementById('sb-page').textContent = st.currentPage || 0;
  document.getElementById('sb-pushed').textContent = st.pushedCount || 0;
  document.getElementById('nav-count').textContent = collected.length;

  document.getElementById('kpi-collected').textContent = collected.length;
  document.getElementById('kpi-target').textContent = target;
  document.getElementById('kpi-pdf').textContent = pdfCount;
  document.getElementById('kpi-contact').textContent = contactCount;
  document.getElementById('kpi-pushed').textContent = st.pushedCount || 0;

  const pct = Math.min(100, Math.round((collected.length / Math.max(target, 1)) * 100));
  document.getElementById('progress-fill').style.width = `${pct}%`;

  const base = (st.apiUrl || 'http://localhost:3099').replace(/\/+$/, '');
  document.getElementById('link-hub').href = base;
  document.getElementById('link-swagger').href = `${base}/api-docs`;

  const logList = document.getElementById('log-list');
  logList.innerHTML = (st.logs || []).length
    ? st.logs.map((l) => `<div>${esc(l)}</div>`).join('')
    : '<div style="color:var(--text-dim);">Chưa có hoạt động nào.</div>';
  logList.scrollTop = logList.scrollHeight;

  document.getElementById('live-tbody').innerHTML = renderTableRows([...collected].reverse(), false);
  renderCollectedTab();
}

// Navigation Tabs
document.querySelectorAll('.nav-btn[data-tab]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-btn[data-tab]').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-pane').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
  });
});

// Quick Industry Presets (populates friendly fields automatically)
document.querySelectorAll('.chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.getElementById('f-role').value = btn.dataset.role || '';
    document.getElementById('f-skill').value = btn.dataset.skill || '';
    document.getElementById('f-loc').value = btn.dataset.loc || 'Vietnam';
    document.getElementById('f-type').value = btn.dataset.type || 'pdf';
    document.getElementById('chk-custom-q').checked = false;
    syncQueryPreview();
    toast(`Đã chọn mẫu: ${btn.textContent}`);
  });
});

// Auto-update hidden query whenever friendly criteria change
['f-role', 'f-skill', 'f-loc', 'f-type', 'f-level', 'f-exclude'].forEach((id) => {
  document.getElementById(id).addEventListener('input', syncQueryPreview);
  document.getElementById(id).addEventListener('change', syncQueryPreview);
});

// Toggle Advanced Raw Query box
document.getElementById('btn-toggle-adv').addEventListener('click', () => {
  const box = document.getElementById('adv-box');
  const isHidden = box.style.display === 'none';
  box.style.display = isHidden ? 'block' : 'none';
  document.getElementById('btn-toggle-adv').textContent = isHidden
    ? 'Ẩn câu truy vấn'
    : 'Nâng cao: Xem câu truy vấn';
  if (isHidden) syncQueryPreview();
});

// Scan Controls
document.getElementById('btn-start').addEventListener('click', () => {
  syncQueryPreview();
  const query = document.getElementById('q-input').value.trim();
  if (!query) return toast('Vui lòng nhập Vị trí / Ngành nghề tuyển dụng');

  chrome.runtime.sendMessage({
    type: 'START_SCAN',
    payload: {
      query,
      timeRange: document.getElementById('f-time').value,
      targetLimit: document.getElementById('limit-input').value,
      delaySec: document.getElementById('delay-input').value,
      apiUrl: document.getElementById('api-url').value,
      apiKey: document.getElementById('api-key').value
    }
  });
});

const handleResume = () => chrome.runtime.sendMessage({ type: 'RESUME_SCAN' });
document.getElementById('btn-resume').addEventListener('click', handleResume);
document.getElementById('btn-resume-banner').addEventListener('click', handleResume);

document.getElementById('btn-stop').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'STOP_SCAN' });
});

document.getElementById('btn-clear-logs').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'CLEAR_LOGS' });
});

// Collected CV Actions
document.getElementById('f-q').addEventListener('input', renderCollectedTab);
document.getElementById('f-plat').addEventListener('change', renderCollectedTab);
document.getElementById('f-has-contact').addEventListener('change', renderCollectedTab);

const handleSyncAll = () => {
  chrome.runtime.sendMessage({ type: 'SYNC_ALL' }, (res) => {
    if (res?.ok) toast(`Đã đồng bộ lên Server (Thêm: ${res.inserted}, Cập nhật: ${res.updated})`);
    else toast(`Lỗi đồng bộ: ${res?.error || 'Không kết nối được Server'}`);
  });
};
document.getElementById('btn-sync-top').addEventListener('click', handleSyncAll);
document.getElementById('btn-sync-all').addEventListener('click', handleSyncAll);

document.getElementById('btn-csv-top').addEventListener('click', () => exportCSV(currentState?.collected || []));
document.getElementById('btn-csv-tab').addEventListener('click', () => exportCSV(currentState?.collected || []));

document.getElementById('btn-clear-all').addEventListener('click', () => {
  if (!confirm('Xóa toàn bộ danh sách CV đã tìm trên trình duyệt?')) return;
  chrome.runtime.sendMessage({ type: 'CLEAR_COLLECTED' });
  toast('Đã xóa danh sách');
});

document.addEventListener('click', async (e) => {
  const copyUrl = e.target.getAttribute?.('data-copy');
  if (copyUrl) {
    await navigator.clipboard.writeText(copyUrl);
    toast('Đã copy đường dẫn CV');
  }
  const delUrl = e.target.getAttribute?.('data-del');
  if (delUrl) {
    chrome.runtime.sendMessage({ type: 'DELETE_ITEM', url: delUrl });
  }
});

// Server Settings
document.getElementById('btn-save-settings').addEventListener('click', () => {
  chrome.runtime.sendMessage(
    {
      type: 'SAVE_SETTINGS',
      payload: {
        apiUrl: document.getElementById('api-url').value.trim(),
        apiKey: document.getElementById('api-key').value.trim(),
        workerMode: document.getElementById('chk-worker-mode').checked
      }
    },
    () => toast('Đã lưu cài đặt máy chủ')
  );
});

document.getElementById('btn-test-server').addEventListener('click', async () => {
  const out = document.getElementById('server-test-result');
  const base = document.getElementById('api-url').value.trim().replace(/\/+$/, '');
  out.textContent = 'Đang kiểm tra kết nối...';
  try {
    const res = await fetch(`${base}/api/health`);
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(`HTTP ${res.status}`);
    out.textContent = `Kết nối thành công: ${data.service} v${data.version}`;
  } catch (err) {
    out.textContent = `Không kết nối được tới ${base}: ${err.message}`;
  }
});

chrome.storage.onChanged.addListener((changes) => {
  if (changes.scannerState?.newValue) {
    renderState(changes.scannerState.newValue);
  }
});

async function init() {
  const { scannerState } = await chrome.storage.local.get('scannerState');
  if (scannerState) {
    if (scannerState.targetLimit) document.getElementById('limit-input').value = scannerState.targetLimit;
    if (scannerState.delaySec) document.getElementById('delay-input').value = scannerState.delaySec;
    if (scannerState.apiUrl) document.getElementById('api-url').value = scannerState.apiUrl;
    if (scannerState.apiKey) document.getElementById('api-key').value = scannerState.apiKey;
    document.getElementById('chk-worker-mode').checked = Boolean(scannerState.workerMode);
    renderState(scannerState);
  }
  syncQueryPreview();
}

init();
