function esc(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function csvCell(val) {
  const s = String(val ?? '').replace(/\r?\n/g, ' ');
  return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function renderState(st) {
  if (!st) return;

  const badge = document.getElementById('status-badge');
  const btnStart = document.getElementById('btn-start');
  const btnResume = document.getElementById('btn-resume');
  const btnStop = document.getElementById('btn-stop');
  const captchaAlert = document.getElementById('captcha-alert');

  badge.className = 'badge';
  if (st.status === 'running') {
    badge.textContent = 'Đang quét';
    badge.classList.add('running');
    btnStart.style.display = 'none';
    btnResume.style.display = 'none';
    btnStop.style.display = 'block';
    captchaAlert.style.display = 'none';
  } else if (st.status === 'paused_captcha') {
    badge.textContent = 'Tạm dừng (CAPTCHA)';
    badge.classList.add('paused');
    btnStart.style.display = 'none';
    btnResume.style.display = 'block';
    btnStop.style.display = 'block';
    captchaAlert.style.display = 'block';
  } else {
    badge.textContent = 'Sẵn sàng';
    btnStart.style.display = 'block';
    btnResume.style.display = 'none';
    btnStop.style.display = 'none';
    captchaAlert.style.display = 'none';
  }

  document.getElementById('st-collected').textContent = (st.collected || []).length;
  document.getElementById('st-target').textContent = st.targetLimit || 50;
  document.getElementById('st-page').textContent = st.currentPage || 0;
  document.getElementById('st-pushed').textContent = st.pushedCount || 0;

  const logList = document.getElementById('log-list');
  logList.innerHTML = (st.logs || []).length
    ? st.logs.map((l) => `<div>${esc(l)}</div>`).join('')
    : '<div style="color:#a1a1aa;">Chưa có nhật ký.</div>';
  logList.scrollTop = logList.scrollHeight;
}

async function init() {
  const { scannerState } = await chrome.storage.local.get('scannerState');
  if (scannerState) {
    if (scannerState.query) document.getElementById('q-input').value = scannerState.query;
    if (scannerState.targetLimit) document.getElementById('limit-input').value = scannerState.targetLimit;
    if (scannerState.delaySec) document.getElementById('delay-input').value = scannerState.delaySec;
    if (scannerState.apiUrl) document.getElementById('api-url').value = scannerState.apiUrl;
    if (scannerState.apiKey) document.getElementById('api-key').value = scannerState.apiKey;
    renderState(scannerState);
  }
}

chrome.storage.onChanged.addListener((changes) => {
  if (changes.scannerState?.newValue) {
    renderState(changes.scannerState.newValue);
  }
});

document.querySelectorAll('.chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.getElementById('q-input').value = btn.dataset.q;
  });
});

document.getElementById('btn-start').addEventListener('click', () => {
  const query = document.getElementById('q-input').value.trim();
  if (!query) return;
  chrome.runtime.sendMessage({
    type: 'START_SCAN',
    payload: {
      query,
      targetLimit: document.getElementById('limit-input').value,
      delaySec: document.getElementById('delay-input').value,
      apiUrl: document.getElementById('api-url').value,
      apiKey: document.getElementById('api-key').value
    }
  });
});

document.getElementById('btn-resume').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'RESUME_SCAN' });
});

document.getElementById('btn-stop').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'STOP_SCAN' });
});

document.getElementById('btn-clear').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'CLEAR_LOGS' });
});

document.getElementById('btn-csv').addEventListener('click', async () => {
  const { scannerState } = await chrome.storage.local.get('scannerState');
  const list = scannerState?.collected || [];
  if (list.length === 0) return;

  const headers = ['Platform', 'Title', 'URL', 'Snippet'];
  const rows = list.map((c) => [c.platform, c.title, c.url, c.snippet].map(csvCell).join(','));
  const csv = '\uFEFF' + [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `google_xray_cv_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
});

init();
