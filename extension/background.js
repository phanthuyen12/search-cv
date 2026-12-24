/**
 * Background Service Worker — Controls multi-page Google X-Ray scanning,
 * auto-pauses on CAPTCHA for user verification, and ingests results into CV Search API Hub.
 */

const DEFAULT_STATE = {
  status: 'idle', // idle | running | paused_captcha
  tabId: null,
  query: '("PHP Developer" OR "Backend Developer") "Laravel" filetype:pdf "Vietnam"',
  targetLimit: 50,
  delaySec: 5,
  apiUrl: 'http://localhost:3099',
  apiKey: '',
  workerMode: false,
  activeJobId: null,
  currentPage: 0,
  pushedCount: 0,
  collected: [],
  logs: []
};

let stopRequested = false;

// Clicking extension icon opens or focuses the full-page Admin Dashboard tab
chrome.action.onClicked.addListener(async () => {
  const dashUrl = chrome.runtime.getURL('dashboard.html');
  const existing = await chrome.tabs.query({ url: dashUrl });
  if (existing.length > 0) {
    await chrome.tabs.update(existing[0].id, { active: true });
    if (existing[0].windowId) {
      await chrome.windows.update(existing[0].windowId, { focused: true });
    }
  } else {
    await chrome.tabs.create({ url: dashUrl });
  }
});

async function getState() {
  const data = await chrome.storage.local.get('scannerState');
  return { ...DEFAULT_STATE, ...(data.scannerState || {}) };
}

async function setState(patch) {
  const cur = await getState();
  const next = { ...cur, ...patch };
  await chrome.storage.local.set({ scannerState: next });
  return next;
}

async function addLog(message) {
  const cur = await getState();
  const time = new Date().toLocaleTimeString('vi-VN', { hour12: false });
  const logs = [...(cur.logs || []), `[${time}] ${message}`].slice(-80);
  await setState({ logs });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function closeScanTab(tabId) {
  if (!tabId) return;
  try {
    await chrome.tabs.remove(tabId);
  } catch (_) {}
}

function waitForTabLoad(tabId, timeoutMs = 20000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      resolve();
    };
    const onUpdated = (id, info) => {
      if (id === tabId && info.status === 'complete') finish();
    };
    chrome.tabs.onUpdated.addListener(onUpdated);
    setTimeout(finish, timeoutMs);
  });
}

async function ingestBatch(apiUrl, apiKey, items) {
  const cleanBase = String(apiUrl || '').trim().replace(/\/+$/, '');
  if (!cleanBase || items.length === 0) return { ok: false, inserted: 0 };

  const headers = { 'Content-Type': 'application/json' };
  if (apiKey && apiKey.trim()) headers['x-api-key'] = apiKey.trim();
  else headers['x-hub-internal'] = '1';

  const res = await fetch(`${cleanBase}/api/cv/ingest`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ items })
  });
  const data = await res.json();
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

async function fetchPdfLastModified(url) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(url, { method: 'HEAD', signal: controller.signal });
    clearTimeout(timer);
    const lm = res.headers.get('last-modified');
    if (!lm) return null;
    const d = new Date(lm);
    if (Number.isNaN(d.getTime())) return null;
    return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
  } catch (_) {
    return null;
  }
}

async function enrichMissingDates(items) {
  return Promise.all(
    items.map(async (item) => {
      if (item.posted_at || item.platform !== 'pdf') return item;
      const lm = await fetchPdfLastModified(item.url);
      return lm ? { ...item, posted_at: lm } : item;
    })
  );
}

async function extractFromTab(tabId) {
  try {
    return await chrome.tabs.sendMessage(tabId, { type: 'EXTRACT_PAGE' });
  } catch (_) {
    // Inject content script if tab was loaded before extension reload
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    await sleep(300);
    return await chrome.tabs.sendMessage(tabId, { type: 'EXTRACT_PAGE' });
  }
}

async function reportJobProgress(apiUrl, apiKey, jobId, patch) {
  if (!apiUrl || !jobId) return null;
  const cleanBase = String(apiUrl).trim().replace(/\/+$/, '');
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey && apiKey.trim()) headers['x-api-key'] = apiKey.trim();
  else headers['x-hub-internal'] = '1';
  try {
    const res = await fetch(`${cleanBase}/api/jobs/${jobId}/progress`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify(patch)
    });
    return await res.json();
  } catch (_) {
    return null;
  }
}

async function pollForServerJob() {
  const st = await getState();
  if (!st.workerMode || st.status !== 'idle' || !st.apiUrl) return;

  const cleanBase = String(st.apiUrl).trim().replace(/\/+$/, '');
  const headers = { 'Content-Type': 'application/json' };
  if (st.apiKey && st.apiKey.trim()) headers['x-api-key'] = st.apiKey.trim();
  else headers['x-hub-internal'] = '1';

  try {
    const res = await fetch(`${cleanBase}/api/jobs/claim`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ worker_id: 'ubuntu-chrome-worker' })
    });
    const data = await res.json();
    if (!data?.ok || !data?.job) return;

    const job = data.job;
    const tbsParam = job.timeRange ? `&tbs=${encodeURIComponent(job.timeRange)}` : '';
    const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(job.query)}&hl=en&gl=vn${tbsParam}`;
    const tab = await chrome.tabs.create({ url: searchUrl, active: false });

    await setState({
      status: 'running',
      activeJobId: job.id,
      tabId: tab.id,
      query: job.query,
      targetLimit: job.targetLimit || 30,
      delaySec: job.delaySec || 5,
      currentPage: 0,
      pushedCount: 0,
      collected: [],
      logs: []
    });

    await addLog(`[Worker] Nhận Job #${job.id.slice(0, 8)}: ${job.query}`);
    await waitForTabLoad(tab.id);
    await sleep(1400);
    runScanLoop();
  } catch (_) {}
}

chrome.alarms.create('workerPoll', { periodInMinutes: 0.1 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'workerPoll') pollForServerJob();
});
setInterval(pollForServerJob, 5000);

async function runScanLoop() {
  stopRequested = false;

  while (!stopRequested) {
    const st = await getState();
    if (st.status !== 'running') break;
    if (st.collected.length >= st.targetLimit) {
      await addLog(`Hoàn tất: đã gom đủ ${st.collected.length}/${st.targetLimit} CV.`);
      await closeScanTab(st.tabId);
      await setState({ status: 'idle', tabId: null, activeJobId: null });
      break;
    }

    const pageNum = st.currentPage + 1;
    await addLog(`Đang đọc trang ${pageNum}...`);

    let extracted;
    try {
      extracted = await extractFromTab(st.tabId);
      // If page 1 returns 0 items (no CAPTCHA), submit Google's own search form once
      // (mimics pressing Enter in the Google search box, which triggers Google's gws-wiz params)
      if (!extracted?.captcha && pageNum === 1 && (extracted?.items || []).length === 0) {
        await addLog('Trang 1 chưa hiện kết quả, tự động bấm Enter lại trong ô tìm kiếm Google...');
        try {
          await chrome.tabs.sendMessage(st.tabId, { type: 'SUBMIT_SEARCH_BOX', query: st.query });
        } catch (_) {
          await chrome.tabs.reload(st.tabId);
        }
        await waitForTabLoad(st.tabId);
        await sleep(1600);
        extracted = await extractFromTab(st.tabId);
      }
    } catch (err) {
      await addLog(`Lỗi đọc tab (${err.message}). Đã dừng.`);
      await closeScanTab(st.tabId);
      await setState({ status: 'idle', tabId: null, activeJobId: null });
      break;
    }

    if (extracted?.captcha) {
      await addLog('Phát hiện trang xác minh Google (CAPTCHA) — đã tạm dừng để bạn tự xác nhận.');
      await setState({ status: 'paused_captcha' });
      if (st.activeJobId) {
        await reportJobProgress(st.apiUrl, st.apiKey, st.activeJobId, {
          status: 'paused_captcha',
          log: 'Tạm dừng: Google yêu cầu xác minh (CAPTCHA) trên trình duyệt'
        });
      }
      try {
        await chrome.tabs.update(st.tabId, { active: true });
      } catch (_) {}
      break;
    }

    const existingUrls = new Set(st.collected.map((c) => c.url.split('?')[0].replace(/\/+$/, '').toLowerCase()));
    const freshItems = [];
    for (const item of extracted?.items || []) {
      if (st.collected.length + freshItems.length >= st.targetLimit) break;
      const norm = item.url.split('?')[0].replace(/\/+$/, '').toLowerCase();
      if (!existingUrls.has(norm)) {
        existingUrls.add(norm);
        freshItems.push(item);
      }
    }

    const itemsWithDates = await enrichMissingDates(freshItems);
    let pushedDelta = 0;
    let enrichedItems = itemsWithDates;
    if (itemsWithDates.length > 0 && st.apiUrl) {
      try {
        const res = await ingestBatch(st.apiUrl, st.apiKey, itemsWithDates);
        pushedDelta = (res.inserted || 0) + (res.updated || 0);
        if (Array.isArray(res.processed) && res.processed.length === itemsWithDates.length) {
          enrichedItems = itemsWithDates.map((orig, i) => {
            const p = res.processed[i] || {};
            const emails = [...new Set([...(orig.contacts?.emails || []), ...(p.contacts?.emails || [])])];
            const phones = [...new Set([...(orig.contacts?.phones || []), ...(p.contacts?.phones || [])])];
            return {
              ...orig,
              candidate_name: p.candidate_name || orig.candidate_name,
              seniority: p.seniority || 'unknown',
              experience_years: p.experience_years ?? null,
              skills: p.skills || [],
              active_score: p.active_score ?? null,
              posted_at: orig.posted_at || p.posted_at || null,
              contacts: { emails, phones }
            };
          });
        }
      } catch (err) {
        await addLog(`Cảnh báo: không đẩy được về API (${err.message}) — vẫn lưu cục bộ để xuất CSV.`);
      }
    }

    const updatedCollected = [...st.collected, ...enrichedItems];
    await setState({
      currentPage: pageNum,
      collected: updatedCollected,
      pushedCount: st.pushedCount + pushedDelta
    });

    const junkNote = extracted?.filteredJunk ? ` · Lọc rác: ${extracted.filteredJunk}` : '';
    const pageLog = `Trang ${pageNum}: +${enrichedItems.length} CV sạch (Tổng ${updatedCollected.length}/${st.targetLimit})${junkNote} · Đẩy API: ${pushedDelta}`;
    await addLog(pageLog);

    if (st.activeJobId) {
      const prog = await reportJobProgress(st.apiUrl, st.apiKey, st.activeJobId, {
        status: updatedCollected.length >= st.targetLimit || !extracted?.nextUrl ? 'done' : 'running',
        currentPage: pageNum,
        addedResults: enrichedItems,
        log: pageLog
      });
      if (prog?.status === 'stopped') {
        await addLog('Job đã bị dừng từ API.');
        await closeScanTab(st.tabId);
        await setState({ status: 'idle', tabId: null, activeJobId: null });
        break;
      }
    }

    if (updatedCollected.length >= st.targetLimit) {
      await addLog(`Hoàn tất: đã gom đủ ${updatedCollected.length}/${st.targetLimit} CV.`);
      await closeScanTab(st.tabId);
      await setState({ status: 'idle', tabId: null, activeJobId: null });
      break;
    }

    if (!extracted?.nextUrl) {
      await addLog('Đã hết trang kết quả Google.');
      await closeScanTab(st.tabId);
      await setState({ status: 'idle', tabId: null, activeJobId: null });
      break;
    }

    // Human-like random pacing between pages
    const waitMs = (Math.max(st.delaySec || 5, 3) + Math.random() * 2) * 1000;
    await addLog(`Chờ ${(waitMs / 1000).toFixed(1)}s trước khi sang trang ${pageNum + 1}...`);
    await sleep(waitMs);

    if (stopRequested) break;
    const latest = await getState();
    if (latest.status !== 'running') break;

    try {
      await chrome.tabs.update(latest.tabId, { url: extracted.nextUrl });
      await waitForTabLoad(latest.tabId);
      await sleep(1200);
    } catch (err) {
      await addLog(`Không thể chuyển trang (${err.message}). Đã dừng.`);
      await closeScanTab(latest.tabId);
      await setState({ status: 'idle', tabId: null, activeJobId: null });
      break;
    }
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    if (msg.type === 'START_SCAN') {
      const { query, timeRange = '', targetLimit, delaySec, apiUrl, apiKey } = msg.payload;
      const tbsParam = timeRange ? `&tbs=${encodeURIComponent(timeRange)}` : '';
      const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(query)}&hl=en&gl=vn${tbsParam}`;
      // Open Google scan tab in background so user stays on the full-page Admin Dashboard
      const tab = await chrome.tabs.create({ url: searchUrl, active: false });

      await setState({
        status: 'running',
        tabId: tab.id,
        query,
        targetLimit: Math.max(parseInt(targetLimit, 10) || 50, 1),
        delaySec: Math.max(parseInt(delaySec, 10) || 5, 3),
        apiUrl: String(apiUrl || '').trim(),
        apiKey: String(apiKey || '').trim(),
        currentPage: 0,
        pushedCount: 0,
        collected: [],
        logs: []
      });

      await addLog(`Bắt đầu quét Google: ${query}`);
      await waitForTabLoad(tab.id);
      await sleep(1400);
      runScanLoop();
      sendResponse({ ok: true });
    } else if (msg.type === 'RESUME_SCAN') {
      const st = await getState();
      if (st.tabId) {
        await setState({ status: 'running' });
        await addLog('Tiếp tục quét sau khi xác minh...');
        await sleep(800);
        runScanLoop();
      }
      sendResponse({ ok: true });
    } else if (msg.type === 'STOP_SCAN') {
      stopRequested = true;
      const st = await getState();
      await closeScanTab(st.tabId);
      if (st.activeJobId) {
        await reportJobProgress(st.apiUrl, st.apiKey, st.activeJobId, {
          status: 'stopped',
          log: 'Đã dừng từ Extension'
        });
      }
      await setState({ status: 'idle', tabId: null, activeJobId: null });
      await addLog('Đã dừng theo yêu cầu và đóng tab quét.');
      sendResponse({ ok: true });
    } else if (msg.type === 'CLEAR_LOGS') {
      await setState({ logs: [] });
      sendResponse({ ok: true });
    } else if (msg.type === 'CLEAR_COLLECTED') {
      await setState({ collected: [], pushedCount: 0, currentPage: 0 });
      sendResponse({ ok: true });
    } else if (msg.type === 'DELETE_ITEM') {
      const st = await getState();
      const next = (st.collected || []).filter((c) => c.url !== msg.url);
      await setState({ collected: next });
      sendResponse({ ok: true });
    } else if (msg.type === 'SAVE_SETTINGS') {
      await setState({
        apiUrl: msg.payload.apiUrl,
        apiKey: msg.payload.apiKey,
        workerMode: Boolean(msg.payload.workerMode)
      });
      if (msg.payload.workerMode) pollForServerJob();
      sendResponse({ ok: true });
    } else if (msg.type === 'SYNC_ALL') {
      const st = await getState();
      if (!st.apiUrl || (st.collected || []).length === 0) {
        sendResponse({ ok: false, error: 'Chưa có URL Server hoặc chưa có CV nào để đồng bộ.' });
        return;
      }
      try {
        const res = await ingestBatch(st.apiUrl, st.apiKey, st.collected);
        const totalPushed = (res.inserted || 0) + (res.updated || 0);
        await setState({ pushedCount: totalPushed });
        await addLog(`Đã đồng bộ toàn bộ ${totalPushed} CV lên Server (${st.apiUrl}).`);
        sendResponse({ ok: true, ...res });
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
    }
  })();
  return true;
});
