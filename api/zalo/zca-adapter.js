// api/zalo/zca-adapter.js — Implement adapter bang zca-js. FILE DUY NHAT import 'zca-js'.
// Chua: QR-over-callback, luu cred an toan, circuit-breaker, map loi -> AdapterError.
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { Zalo, ThreadType, LoginQRCallbackEventType } from 'zca-js';
import QRCode from 'qrcode';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { AdapterError } from './adapter.js';
import { COOKIES_DIR } from '../../lib/config.js';
import { log } from '../../lib/logStore.js';
import { getProxyFor } from '../../lib/proxyService.js';

// ownId -> { info, api, breaker, listenerBound, onEvent, proxy }
const accounts = new Map();

const BREAKER = { threshold: 5, windowMs: 5 * 60 * 1000 };
const OWNID_RE = /^\d{1,32}$/;

// ---- Path guard: chi cho phep cred_<digits>.json trong COOKIES_DIR ----
function credPath(ownId) {
  if (!OWNID_RE.test(String(ownId))) throw new AdapterError('UNKNOWN', 'ownId không hợp lệ');
  const p = path.resolve(COOKIES_DIR, `cred_${ownId}.json`);
  if (path.dirname(p) !== path.resolve(COOKIES_DIR)) throw new AdapterError('UNKNOWN', 'path escape');
  return p;
}

async function saveCredentials(ownId, cred) {
  const p = credPath(ownId);
  const tmp = `${p}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(cred), { mode: 0o600 });
  await fs.rename(tmp, p);
  log(ownId, `Đã lưu cred_${ownId} (đã ẩn dữ liệu nhạy cảm)`, 'info');
}

function mapThread(type) {
  return type === 'group' ? ThreadType.Group : ThreadType.User;
}

// Chuan hoa loi tu zca-js -> AdapterError (core khong thay chi tiet thu vien).
function toAdapterError(err, fallbackCode = 'UNKNOWN') {
  if (err instanceof AdapterError) return err;
  const msg = err?.message || String(err);
  if (/rate|too many|429/i.test(msg)) return new AdapterError('RATE_LIMITED', msg, true);
  if (/not found|khong tim|404/i.test(msg)) return new AdapterError('TARGET_NOT_FOUND', msg);
  if (/network|timeout|ECONN|socket/i.test(msg)) return new AdapterError('NETWORK', msg, true);
  return new AdapterError(fallbackCode, msg);
}

function publicInfo(entry) {
  const { ownId, displayName, phone, ownerUserId, proxy, state } = entry.info;
  return { ownId, displayName, phone, ownerUserId, proxy, state };
}

function emit(entry, type, payload = {}) {
  try { entry.onEvent?.({ type, ownId: entry.info.ownId, payload }); } catch { /* ignore */ }
}

// ---- Circuit-breaker: dem lan rot trong cua so; vuot nguong -> suspended ----
function recordFailure(entry) {
  const now = Date.now();
  entry.breaker.failures = entry.breaker.failures.filter((t) => now - t < BREAKER.windowMs);
  entry.breaker.failures.push(now);
  if (entry.breaker.failures.length >= BREAKER.threshold) {
    entry.breaker.open = true;
    entry.info.state = 'suspended';
    log(entry.info.ownId, `Circuit-breaker MỞ: ngừng tự kết nối lại (≥${BREAKER.threshold} lần rớt/5 phút)`, 'error');
    emit(entry, 'suspended', { reason: 'circuit_open' });
    return true;
  }
  return false;
}

function scheduleReconnect(entry) {
  if (entry.breaker.open) return;
  const n = entry.breaker.failures.length;
  const delay = Math.min(30000 * 2 ** (n - 1), 5 * 60 * 1000);
  log(entry.info.ownId, `Sẽ kết nối lại sau ${Math.round(delay / 1000)}s`, 'info');
  entry.reconnectTimer = setTimeout(() => { doReconnect(entry).catch(() => {}); }, delay);
}

async function doReconnect(entry) {
  const cred = JSON.parse(await fs.readFile(credPath(entry.info.ownId), 'utf8'));
  await startWithCookie(entry, cred);
}

// Gan listener cho api va noi vao circuit-breaker + su kien.
function bindListener(entry) {
  const api = entry.api;
  if (!api?.listener || entry.listenerBound) return;
  entry.listenerBound = true;
  api.listener.on('connected', () => {
    entry.info.state = 'connected';
    entry.breaker.failures = [];
    emit(entry, 'connected', { ownId: entry.info.ownId });
    log(entry.info.ownId, 'Zalo đã kết nối', 'info');
  });
  api.listener.on('closed', () => {
    if (entry.info.state === 'suspended') return;
    entry.info.state = 'disconnected';
    emit(entry, 'disconnected', { ownId: entry.info.ownId, reason: 'closed' });
    log(entry.info.ownId, 'Zalo đã ngắt kết nối', 'error');
    if (!recordFailure(entry)) scheduleReconnect(entry);
  });
  api.listener.on('error', (e) => {
    log(entry.info.ownId, `Lỗi listener: ${e?.message || e}`, 'error');
    if (entry.info.state !== 'suspended' && !recordFailure(entry)) scheduleReconnect(entry);
  });
  api.listener.on('message', (msg) => {
    emit(entry, 'message_received', { raw: msg });
  });
  try { api.listener.start(); } catch (e) { log(entry.info.ownId, `Lỗi khởi động listener: ${e.message}`, 'error'); }
}

// Dung han entry cu khi dang nhap lai cung ownId (tranh 2 phien tu kick nhau vo han).
// state='suspended' de handler 'closed' cua entry cu KHONG schedule reconnect.
function retireEntry(ownId) {
  const old = accounts.get(String(ownId));
  if (!old) return;
  clearTimeout(old.reconnectTimer);
  old.info.state = 'suspended';
  try { old.api?.listener?.stop?.(); } catch { /* ignore */ }
  log(ownId, 'Phát hiện đăng nhập lại cùng tài khoản — đã dừng phiên cũ', 'info');
}

function buildZalo(proxy) {
  const opts = { selfListen: true };
  if (proxy) opts.agent = new HttpsProxyAgent(proxy);
  return new Zalo(opts);
}

// Lay ten + SDT cua chinh tai khoan sau khi login. Loi -> bo qua, giu ten cu (khong chan login).
async function loadProfile(entry) {
  try {
    const p = (await entry.api.fetchAccountInfo())?.profile;
    if (p) {
      entry.info.displayName = p.displayName || p.zaloName || entry.info.displayName;
      entry.info.phone = p.phoneNumber || entry.info.phone;
    }
  } catch (e) { log(entry.info.ownId, `Không lấy được thông tin tài khoản: ${e?.message || e}`, 'error'); }
}

// Login bang cookie (dung khi restore hoac reconnect).
async function startWithCookie(entry, cred) {
  entry.info.state = 'connecting';
  const zalo = buildZalo(entry.proxy);
  // zca-js 2.x: login() la ham public cho cookie-login; loginCookie(ctx, cred) la noi bo.
  const api = await zalo.login({
    cookie: cred.cookie, imei: cred.imei, userAgent: cred.userAgent,
  });
  entry.api = api;
  entry.listenerBound = false;
  bindListener(entry);
  entry.info.state = 'connected';
  await loadProfile(entry);
  return publicInfo(entry);
}

async function getEntry(ownId) {
  const e = accounts.get(String(ownId));
  if (!e) throw new AdapterError('ACCOUNT_NOT_FOUND', `Không tìm thấy tài khoản ${ownId}`);
  if (!e.api) throw new AdapterError('NOT_LOGGED_IN', `Tài khoản ${ownId} chưa đăng nhập`);
  return e;
}

export function createZcaAdapter() {
  return {
    async loginZaloAccount({ proxy = null, credentials = null, onEvent, ownerUserId }) {
      // Login bang QR neu khong co credentials, nguoc lai login bang cookie.
      if (credentials) {
        const ownId = String(credentials.ownId || credentials.imei || Date.now()).slice(0, 32);
        retireEntry(ownId);
        const entry = {
          info: { ownId, displayName: '', phone: '', ownerUserId, proxy, state: 'connecting' },
          api: null, onEvent, proxy, breaker: { failures: [], open: false }, listenerBound: false,
        };
        accounts.set(ownId, entry);
        try {
          await startWithCookie(entry, credentials);
          emit(entry, 'connected', { ownId });
          return publicInfo(entry);
        } catch (err) { throw toAdapterError(err); }
      }

      // ---- QR flow ----
      const entry = {
        info: { ownId: '', displayName: '', phone: '', ownerUserId, proxy, state: 'qr_pending' },
        api: null, onEvent, proxy, breaker: { failures: [], open: false }, listenerBound: false,
      };
      const zalo = buildZalo(proxy);
      try {
        const api = await zalo.loginQR({}, async (ev) => {
          const t = ev?.type;
          if (t === LoginQRCallbackEventType.QRCodeGenerated) {
            // ev.data.image la base64 PNG cua ma QR. Chuan hoa thanh dataURL.
            const img = ev.data?.image;
            const qrDataUrl = img
              ? (img.startsWith('data:') ? img : `data:image/png;base64,${img}`)
              : await QRCode.toDataURL(ev.data?.code || '');
            entry.info.state = 'qr_pending';
            emit(entry, 'qr_generated', { qrDataUrl });
          } else if (t === LoginQRCallbackEventType.QRCodeExpired) {
            emit(entry, 'qr_expired', {});
          } else if (t === LoginQRCallbackEventType.QRCodeScanned) {
            entry.info.state = 'qr_scanned';
            emit(entry, 'qr_scanned', { display: ev.data?.display_name });
          } else if (t === LoginQRCallbackEventType.QRCodeDeclined) {
            emit(entry, 'qr_expired', { declined: true });
          } else if (t === LoginQRCallbackEventType.GotLoginInfo) {
            // Nhan cookie/imei/userAgent -> se luu sau khi co ownId.
            entry._cred = { cookie: ev.data.cookie, imei: ev.data.imei, userAgent: ev.data.userAgent, ownerUserId };
          }
        });

        // Login xong: api san sang. Xac dinh ownId tu api context.
        entry.api = api;
        const ownId = String(api?.getOwnId?.() || entry._cred?.imei || Date.now()).replace(/\D/g, '').slice(0, 32) || String(Date.now()).slice(-10);
        entry.info.ownId = ownId;
        retireEntry(ownId); // quet QR bang tai khoan da ket noi san -> thay phien cu
        accounts.set(ownId, entry);
        if (entry._cred) {
          await saveCredentials(ownId, { ...entry._cred, ownerUserId });
          delete entry._cred;
        }
        entry.listenerBound = false;
        bindListener(entry);
        entry.info.state = 'connected';
        await loadProfile(entry);
        emit(entry, 'connected', { ownId });
        return publicInfo(entry);
      } catch (err) {
        const mapped = toAdapterError(err, 'QR_EXPIRED');
        emit(entry, 'error', { message: mapped.message });
        throw mapped;
      }
    },

    async logoutZaloAccount(ownId) {
      const e = accounts.get(String(ownId));
      if (!e) return;
      clearTimeout(e.reconnectTimer);
      try { e.api?.listener?.stop?.(); } catch { /* ignore */ }
      e.info.state = 'disconnected';
      accounts.delete(String(ownId));
    },

    async deleteCredentials(ownId) {
      const p = credPath(ownId);
      await fs.rm(p, { force: true });
    },

    listAccounts() { return [...accounts.values()].map(publicInfo); },
    getAccount(ownId) { const e = accounts.get(String(ownId)); return e ? publicInfo(e) : null; },

    async reconnect(ownId) {
      const e = accounts.get(String(ownId));
      if (!e) throw new AdapterError('ACCOUNT_NOT_FOUND', `Không tìm thấy tài khoản ${ownId}`);
      clearTimeout(e.reconnectTimer);
      e.breaker = { failures: [], open: false }; // reset breaker thu cong
      try {
        const cred = JSON.parse(await fs.readFile(credPath(ownId), 'utf8'));
        await startWithCookie(e, cred);
        emit(e, 'connected', { ownId });
      } catch (err) { throw toAdapterError(err); }
    },

    // ---- Messaging ----
    async sendText(ownId, thread, message) {
      const e = await getEntry(ownId);
      try {
        // zca-js: sendMessage(message, threadId, type). threadId la userId/groupId noi bo Zalo.
        const content = { msg: String(message.text) };
        const r = await e.api.sendMessage(content, String(thread.id), mapThread(thread.type));
        return { msgId: r?.message?.msgId || r?.msgId || '', timestamp: Date.now() };
      } catch (err) {
        log(ownId, `sendText lỗi: ${err?.message || err} (threadId=${thread.id}, type=${thread.type})`, 'error');
        throw toAdapterError(err);
      }
    },
    async sendImages(ownId, thread, images) {
      const e = await getEntry(ownId);
      try {
        const attachments = images.map((i) => i.path);
        const r = await e.api.sendMessage({ msg: images[0]?.caption || '', attachments }, thread.id, mapThread(thread.type));
        return { msgId: r?.msgId || '', timestamp: Date.now() };
      } catch (err) { throw toAdapterError(err); }
    },
    async sendFile(ownId, thread, file) {
      const e = await getEntry(ownId);
      try {
        const r = await e.api.sendMessage({ msg: '', attachments: [file.path] }, thread.id, mapThread(thread.type));
        return { msgId: r?.msgId || '', timestamp: Date.now() };
      } catch (err) { throw toAdapterError(err); }
    },
    async sendVideo(ownId, thread, video) {
      const e = await getEntry(ownId);
      try {
        const r = await e.api.sendVideo({ videoUrl: video.url, thumbnailUrl: video.thumbnailUrl, duration: video.durationMs }, thread.id, mapThread(thread.type));
        return { msgId: r?.msgId || '', timestamp: Date.now() };
      } catch (err) { throw toAdapterError(err); }
    },

    // ---- Contacts / groups ----
    async findUserByPhone(ownId, phone) {
      const e = await getEntry(ownId);
      try {
        const r = await e.api.findUser(String(phone));
        if (!r) return null;
        // Chuan hoa: zca-js tra ve uid la userId noi bo (chinh la threadId de gui tin).
        return {
          userId: r.uid || r.userId || '',
          displayName: r.display_name || r.zalo_name || r.displayName || '',
          avatar: r.avatar || '',
          phone: String(phone),
          isFriend: !!r.isFr,
        };
      } catch (err) { throw toAdapterError(err); }
    },
    async getGroupChatHistory(ownId, groupId, count = 50) {
      const e = await getEntry(ownId);
      try { return await e.api.getGroupChatHistory(groupId, count); }
      catch (err) { throw toAdapterError(err); }
    },
    async sendTypingEvent(ownId, threadId, type) {
      const e = await getEntry(ownId);
      try { return await e.api.sendTypingEvent(threadId, mapThread(type)); }
      catch (err) { throw toAdapterError(err); }
    },
    async getUserInfo(ownId, userId) {
      const e = await getEntry(ownId);
      try { return await e.api.getUserInfo(userId); }
      catch (err) { throw toAdapterError(err); }
    },
    async sendFriendRequest(ownId, userId, message = '') {
      const e = await getEntry(ownId);
      try { await e.api.sendFriendRequest(message, userId); }
      catch (err) { throw toAdapterError(err); }
    },
    async getAllFriends(ownId) {
      const e = await getEntry(ownId);
      try { return (await e.api.getAllFriends()) || []; }
      catch (err) { throw toAdapterError(err); }
    },
    async getAllGroups(ownId) {
      const e = await getEntry(ownId);
      try { return (await e.api.getAllGroups()) || []; }
      catch (err) { throw toAdapterError(err); }
    },
    async createGroup(ownId, { name, memberIds }) {
      const e = await getEntry(ownId);
      try { return await e.api.createGroup({ name, members: memberIds }); }
      catch (err) { throw toAdapterError(err); }
    },
    async getGroupInfo(ownId, groupId) {
      const e = await getEntry(ownId);
      try { return await e.api.getGroupInfo(groupId); }
      catch (err) { throw toAdapterError(err); }
    },
    async addUsersToGroup(ownId, groupId, memberIds) {
      const e = await getEntry(ownId);
      try { await e.api.addUserToGroup(memberIds, groupId); }
      catch (err) { throw toAdapterError(err); }
    },
    async getGroupMembers(ownId, groupId) {
      const e = await getEntry(ownId);
      try { return (await e.api.getGroupMembersInfo(groupId)) || []; }
      catch (err) { throw toAdapterError(err); }
    },
  };
}

// Restore session tu cac file cred_*.json luc boot. Loi 1 account khong lam sap boot.
export async function restoreSessions(adapter, onEventFactory) {
  let files = [];
  try { files = fsSync.readdirSync(COOKIES_DIR); } catch { return; }
  for (const f of files) {
    const m = f.match(/^cred_(\d{1,32})\.json$/);
    if (!m) continue;
    const ownId = m[1];
    try {
      const cred = JSON.parse(fsSync.readFileSync(path.join(COOKIES_DIR, f), 'utf8'));
      // Giu nguyen proxy da gan cho account nay (chong doi IP sau restart).
      const proxy = await getProxyFor(ownId);
      await adapter.loginZaloAccount({
        proxy,
        credentials: { ...cred, ownId },
        onEvent: onEventFactory(cred.ownerUserId),
        ownerUserId: cred.ownerUserId,
      });
      log(ownId, `Khôi phục phiên từ ${f}${proxy ? ' (qua proxy đã gán)' : ''}`, 'info');
    } catch (err) {
      log(ownId, `Khôi phục phiên thất bại: ${err.message}`, 'error');
    }
  }
}
