// core/taskPuller.js — Dinh ky POST toi webhook pullMode, keo task & thuc thi.
// An toan: URL re-check urlGuard moi vong (chong DNS rebinding); action qua whitelist.
import { loadWebhooks } from './webhooksStore.js';
import { fetchPublic } from '../lib/urlGuard.js';
import { ALLOWED_ACTIONS } from './zaloService.js';
import { config } from '../lib/config.js';
import { log } from '../lib/logStore.js';

let timer = null;
const MAX_RESP_BYTES = 256 * 1024;

async function pullOne(ownId, hook) {
  // fetchPublic re-check urlGuard moi vong + moi buoc redirect (chong DNS rebinding/SSRF).
  let res;
  try {
    res = await fetchPublic(hook.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ownId, event: 'pull', ts: Date.now() }),
      signal: AbortSignal.timeout(10000),
    });
  } catch (err) { log(ownId, `Lỗi khi pull: ${err.message}`, 'error'); return; }

  if (!res.ok) return;
  const text = (await res.text()).slice(0, MAX_RESP_BYTES);
  let tasks;
  try { tasks = JSON.parse(text); } catch { return; }
  if (!Array.isArray(tasks)) return;

  for (const task of tasks) {
    const action = task?.action;
    const fn = Object.prototype.hasOwnProperty.call(ALLOWED_ACTIONS, action) ? ALLOWED_ACTIONS[action] : null;
    if (!fn) { log(ownId, `Pull: hành động không được phép: ${action}`, 'error'); continue; }
    try {
      // ownId dat SAU cung: task khong duoc ghi de tai khoan (chong dung tai khoan nguoi khac).
      await fn({ ...(task.params || {}), ownId });
      log(ownId, `Pull thực thi ${action} thành công`, 'info');
    } catch (err) {
      log(ownId, `Pull thực thi ${action} lỗi: ${err.message}`, 'error');
    }
  }
}

let running = false;
async function tick() {
  // Vong truoc chua xong (URL cham) -> bo qua, tranh keo + chay trung task.
  if (running) return;
  running = true;
  try {
    const all = await loadWebhooks();
    for (const [ownId, hooks] of Object.entries(all)) {
      for (const hook of hooks) {
        if (!hook.pullMode) continue;
        // jitter nho tranh thundering herd
        await new Promise((r) => setTimeout(r, Math.floor(Math.random() * 500)));
        await pullOne(ownId, hook);
      }
    }
  } catch (err) {
    log('system', `Lỗi vòng lặp taskPuller: ${err.message}`, 'error');
  } finally {
    running = false;
  }
}

export function startTaskPuller() {
  if (timer) return;
  const interval = Math.max(5000, config.taskPullIntervalMs);
  timer = setInterval(() => { tick().catch(() => {}); }, interval);
  timer.unref?.();
  log('system', `taskPuller đã bật (chu kỳ ${interval}ms)`, 'info');
}

export function stopTaskPuller() { if (timer) { clearInterval(timer); timer = null; } }
