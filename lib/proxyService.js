// lib/proxyService.js — Pool proxy + gan CO DINH account->proxy (chong trung IP).
// Moi proxy phuc vu toi da config.maxAccountsPerProxy account (mac dinh 3).
// Gan luu ben trong zalo_data/proxy_assignments.json de giu nguyen sau restart.
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { DATA_DIR, config } from './config.js';
import { readJson, writeJsonAtomic } from './jsonStore.js';
import { isPrivateAddress } from './urlGuard.js';

const PROXIES_FILE = path.join(DATA_DIR, 'proxies.json');
const ASSIGNMENTS_FILE = path.join(DATA_DIR, 'proxy_assignments.json');

// Giu cho tam khi dang QR-login (chua biet ownId). TTL de khong ro slot neu QR bi bo do.
const RESERVATION_TTL_MS = 10 * 60 * 1000;
const reservations = new Map(); // token -> { url, ts }

// Chi cho scheme http/https, chan host noi bo (tru khi ALLOW_PRIVATE_PROXY=1).
export function validateProxyUrl(raw) {
  let u;
  try { u = new URL(String(raw)); } catch { throw new Error('Proxy URL không hợp lệ'); }
  const scheme = u.protocol.replace(':', '');
  if (!['http', 'https'].includes(scheme)) throw new Error('Proxy chỉ hỗ trợ http/https');
  if (!config.allowPrivateProxy && net.isIP(u.hostname) && isPrivateAddress(u.hostname)) {
    throw new Error('Proxy trỏ về IP nội bộ - bị chặn');
  }
  return u.toString();
}

export async function loadProxies() {
  const list = await readJson(PROXIES_FILE, []);
  return Array.isArray(list) ? list : [];
}

async function loadAssignments() {
  const m = await readJson(ASSIGNMENTS_FILE, {});
  return m && typeof m === 'object' && !Array.isArray(m) ? m : {};
}

async function saveAssignments(m) {
  await writeJsonAtomic(ASSIGNMENTS_FILE, m);
}

export async function addProxy(raw) {
  const clean = validateProxyUrl(raw);
  const list = await loadProxies();
  if (!list.includes(clean)) list.push(clean);
  await writeJsonAtomic(PROXIES_FILE, list);
  return clean;
}

// Xoa proxy khoi pool + go moi assignment tro vao no (account se ket noi khong proxy o lan sau).
export async function removeProxy(raw) {
  const list = (await loadProxies()).filter((p) => p !== raw);
  await writeJsonAtomic(PROXIES_FILE, list);
  const asg = await loadAssignments();
  let changed = false;
  for (const [ownId, url] of Object.entries(asg)) {
    if (url === raw) { delete asg[ownId]; changed = true; }
  }
  if (changed) await saveAssignments(asg);
}

function pruneReservations() {
  const now = Date.now();
  for (const [k, v] of reservations) {
    if (now - v.ts > RESERVATION_TTL_MS) reservations.delete(k);
  }
}

function reservedCount(url) {
  pruneReservations();
  let n = 0;
  for (const v of reservations.values()) if (v.url === url) n += 1;
  return n;
}

// Tinh trang su dung tung proxy: account da gan + cho dang giu (QR dang cho quet).
export async function proxyUsage() {
  const [list, asg] = await Promise.all([loadProxies(), loadAssignments()]);
  return list.map((url) => {
    const accounts = Object.entries(asg).filter(([, u]) => u === url).map(([ownId]) => ownId);
    return { url, accounts, used: accounts.length + reservedCount(url), capacity: config.maxAccountsPerProxy };
  });
}

// Proxy da gan cho account (dung khi reconnect/restore de giu nguyen IP).
export async function getProxyFor(ownId) {
  const asg = await loadAssignments();
  return asg[String(ownId)] || null;
}

// Giu 1 cho tren proxy con trong (chon proxy it tai nhat).
// preferredUrl: admin chi dinh proxy cu the — phai nam trong pool va con cho.
// Tra ve null neu pool rong (cho phep dang nhap khong proxy, vd moi truong dev).
// Nem loi neu tat ca proxy da day — KHONG cho vuot gioi han.
export async function reserveProxy(preferredUrl = null) {
  const usage = await proxyUsage();
  let pick;
  if (preferredUrl) {
    const clean = validateProxyUrl(preferredUrl);
    pick = usage.find((u) => u.url === clean);
    if (!pick) throw new Error('Proxy không nằm trong danh sách đã khai báo');
    if (pick.used >= pick.capacity) throw new Error(`Proxy này đã đạt giới hạn ${config.maxAccountsPerProxy} tài khoản`);
  } else {
    if (!usage.length) return null;
    pick = usage.filter((u) => u.used < u.capacity).sort((a, b) => a.used - b.used)[0];
    if (!pick) throw new Error(`Tất cả proxy đã đạt giới hạn ${config.maxAccountsPerProxy} tài khoản/proxy. Vui lòng thêm proxy mới.`);
  }
  const token = crypto.randomUUID();
  reservations.set(token, { url: pick.url, ts: Date.now() });
  return {
    url: pick.url,
    // Login xong, da biet ownId -> chuyen giu-cho thanh gan co dinh.
    async commit(ownId) {
      reservations.delete(token);
      const asg = await loadAssignments();
      asg[String(ownId)] = pick.url;
      await saveAssignments(asg);
    },
    // Login that bai / QR het han -> tra lai cho.
    release() { reservations.delete(token); },
  };
}

// Go gan khi xoa han account (logout thuong van giu de reconnect dung IP cu).
export async function releaseAssignment(ownId) {
  const asg = await loadAssignments();
  if (asg[String(ownId)] !== undefined) {
    delete asg[String(ownId)];
    await saveAssignments(asg);
  }
}
