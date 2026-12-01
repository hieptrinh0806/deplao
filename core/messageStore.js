// core/messageStore.js — Luu lich su tin nhan theo tai khoan, ghi cham va gioi han dung luong.
import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR } from '../lib/config.js';
import { readJson, writeJsonAtomic } from '../lib/jsonStore.js';

const cache = new Map();
let localSequence = 0;
const ID_RE = /^\d{1,32}$/;
function file(ownId) {
  if (!ID_RE.test(String(ownId))) throw new Error('ID tài khoản không hợp lệ');
  return path.join(DATA_DIR, 'messages', `${ownId}.json`);
}
function key(type, threadId) {
  if (!['user', 'group'].includes(type) || !ID_RE.test(String(threadId))) throw new Error('Hội thoại không hợp lệ');
  return `${type}_${threadId}`;
}
async function load(ownId) {
  const p = file(ownId);
  if (!cache.has(p)) cache.set(p, { ready: readJson(p, { threads: {} }), timer: null, writing: Promise.resolve(), dirty: false });
  const entry = cache.get(p);
  if (!entry.data) entry.data = await entry.ready;
  if (entry.deleted) throw new Error('Tài khoản đang được xóa');
  return entry;
}
function summary(t) {
  const { messages, ...s } = t;
  return { ...s };
}
function flush(p, e) {
  clearTimeout(e.timer); e.timer = null;
  if (!e.dirty || e.deleted) return e.writing;
  e.dirty = false;
  const snapshot = JSON.parse(JSON.stringify(e.data));
  e.writing = e.writing.catch(() => {}).then(() => writeJsonAtomic(p, snapshot, { mode: 0o600 })).catch((err) => {
    e.dirty = true;
    console.error('[messages]', err.message);
  });
  return e.writing;
}
function changed(ownId, e) {
  if (e.deleted) return;
  e.dirty = true;
  clearTimeout(e.timer);
  e.timer = setTimeout(() => flush(file(ownId), e), 2000);
  e.timer.unref();
}

// Ghep tin local voi phan hoi listener, tranh luu hai lan khi gui thanh cong.
async function record(ownId, type, threadId, message, name = '', outgoing = false, history = false) {
  const k = key(type, threadId);
  const e = await load(ownId);
  let t = e.data.threads[k];
  if (!t) t = e.data.threads[k] = { threadId: String(threadId), type, name: '', avatar: '', lastTs: 0, lastText: '', unread: 0, messages: [] };
  if (t.messages.some((m) => m.msgId === message.msgId)) return null;
  const match = message.isSelf && t.messages.find((m) => m.isSelf && m.text === message.text && Math.abs(m.ts - message.ts) <= 10000 &&
    ((m.msgId.startsWith('local_') && !message.msgId.startsWith('local_')) || (outgoing && message.msgId.startsWith('local_') && !m.msgId.startsWith('local_'))));
  if (match) {
    if (match.msgId.startsWith('local_') && !message.msgId.startsWith('local_')) {
      match.msgId = message.msgId;
      changed(ownId, e);
    }
    return null;
  }
  if (name) t.name = name;
  t.messages.push(message);
  t.messages.sort((a, b) => a.ts - b.ts);
  t.messages = t.messages.slice(-300);
  const last = t.messages[t.messages.length - 1];
  t.lastTs = last.ts; t.lastText = last.text; t.lastIsSelf = last.isSelf; t.lastFromName = last.fromName; t.lastFromId = last.fromId;
  if (!message.isSelf && !history) t.unread++;
  const threads = Object.entries(e.data.threads).sort((a, b) => b[1].lastTs - a[1].lastTs);
  for (const [old] of threads.slice(500)) delete e.data.threads[old];
  changed(ownId, e);
  return { thread: summary(t), message: { ...message } };
}

// Nhan thay cho tin dinh kem khong co tieu de (dung cho preview danh sach).
const PLACEHOLDER = { 'chat.photo': '[Hình ảnh]', 'chat.video.msg': '[Video]', 'chat.sticker': '[Sticker]', 'share.file': '[Tệp]', 'chat.voice': '[Tin nhắn thoại]', 'chat.gif': '[GIF]' };
// content.params cua zca-js la chuoi JSON: tep co fileSize/fileExt, video co duration (ms).
function attachInfo(content) {
  const str = (v) => typeof v === 'string' ? v : '';
  let params = {};
  try { params = typeof content.params === 'string' ? JSON.parse(content.params) : (content.params || {}); } catch { /* params hong -> bo qua */ }
  const attach = { title: str(content.title), href: str(content.href), thumb: str(content.thumb) };
  const size = Number(params.fileSize);
  if (Number.isFinite(size) && size > 0) attach.size = size;
  if (typeof params.fileExt === 'string' && /^[a-z0-9]{1,10}$/i.test(params.fileExt)) attach.ext = params.fileExt.toLowerCase();
  const duration = Number(params.duration);
  if (Number.isFinite(duration) && duration > 0) attach.duration = duration;
  return attach;
}
export async function recordIncoming(ownId, rawMsg, { history = false } = {}) {
  const d = rawMsg?.data;
  if (!d || ![0, 1].includes(rawMsg.type) || !ID_RE.test(String(rawMsg.threadId)) || !d.msgId) return null;
  const ts = Number(d.ts);
  if (!Number.isFinite(ts) || ts <= 0) return null;
  const content = d.content;
  const str = (v) => typeof v === 'string' ? v : '';
  const message = { msgId: String(d.msgId), ts, fromId: String(d.uidFrom || ''), fromName: str(d.dName), isSelf: rawMsg.isSelf === true,
    msgType: str(d.msgType),
    text: typeof content === 'string' ? content : str(content?.title) || str(content?.description) || PLACEHOLDER[str(d.msgType)] || '[Đính kèm]' };
  if (content && typeof content === 'object') message.attach = attachInfo(content);
  return record(ownId, rawMsg.type === 1 ? 'group' : 'user', rawMsg.threadId, message,
    rawMsg.type === 0 && !message.isSelf ? message.fromName : '', false, history);
}
export async function recordOutgoing(ownId, { threadId, type, text, msgId }) {
  const ts = Date.now();
  return record(ownId, type === 'group' ? 'group' : 'user', threadId,
    { msgId: String(msgId || `local_${localSequence = Math.max(ts, localSequence + 1)}`), ts, fromId: String(ownId), fromName: '', isSelf: true, text: String(text) }, '', true);
}
export async function listThreads(ownId) {
  const e = await load(ownId);
  return Object.values(e.data.threads).map(summary).sort((a, b) => b.lastTs - a.lastTs);
}
export async function getMessages(ownId, type, threadId, { before, limit = 50 } = {}) {
  const k = key(type, threadId); const e = await load(ownId);
  return (e.data.threads[k]?.messages || []).filter((m) => before == null || m.ts < Number(before)).slice(-Math.max(1, Math.min(100, Number(limit) || 50))).map((m) => ({ ...m }));
}
export async function markRead(ownId, type, threadId) {
  const k = key(type, threadId); const e = await load(ownId);
  if (e.data.threads[k]) { e.data.threads[k].unread = 0; changed(ownId, e); }
}
export async function setThreadName(ownId, type, threadId, name) {
  const k = key(type, threadId); const e = await load(ownId);
  if (name && e.data.threads[k]) { e.data.threads[k].name = String(name); changed(ownId, e); }
}
// Profile duoc gioi han de tranh file tai khoan tang vo han.
export async function setThreadInfo(ownId, type, threadId, { name, avatar }) {
  const k = key(type, threadId); const e = await load(ownId);
  const t = e.data.threads[k];
  if (t) {
    if (name) t.name = String(name);
    if (avatar) t.avatar = String(avatar);
    t.infoTs = Date.now(); changed(ownId, e);
  }
}
export async function getProfiles(ownId, uids) {
  const e = await load(ownId);
  return Object.fromEntries([...new Set(uids.map(String))].filter((id) => e.data.profiles?.[id]).map((id) => [id, { ...e.data.profiles[id] }]));
}
export async function setProfiles(ownId, map) {
  const e = await load(ownId);
  e.data.profiles ||= {};
  for (const [id, p] of Object.entries(map)) {
    if (!ID_RE.test(id)) continue;
    e.data.profiles[id] = { name: String(p.name || ''), avatar: String(p.avatar || ''), ts: Date.now() };
  }
  e.data.profiles = Object.fromEntries(Object.entries(e.data.profiles).sort((a, b) => b[1].ts - a[1].ts).slice(0, 2000));
  changed(ownId, e);
}
export async function deleteAccount(ownId) {
  const p = file(ownId); const e = cache.get(p);
  if (e) { e.deleted = true; clearTimeout(e.timer); await e.ready; await e.writing; }
  await fs.rm(p, { force: true });
  cache.delete(p);
}

// Flush truoc khi thoat, gioi han thoi gian cho o dia cham.
let stopping = false;
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => {
  if (stopping) return;
  stopping = true;
  const timeout = setTimeout(() => process.exit(0), 3000);
  Promise.all([...cache].map(([p, e]) => flush(p, e))).finally(() => { clearTimeout(timeout); process.exit(0); });
});
