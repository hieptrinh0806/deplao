// core/zaloService.js — Business layer. CHI goi qua adapter, khong cham zca-js.
// Moi ham: validate input -> goi adapter (co timeout) -> chuan hoa ket qua.
import { getAdapter, withTimeout, AdapterError } from '../api/zalo/adapter.js';
import { downloadToTemp, normalizeImage, cleanupTemp } from '../lib/helpers.js';
import { recordOutgoing } from './messageStore.js';

const ID_RE = /^\d{5,20}$/;
const PHONE_RE = /^\d{8,15}$/;

// Zalo yeu cau SDT dang quoc te khong dau '+' (vd 84912345678). Chuan hoa so VN '0xxx' -> '84xxx'.
function normalizePhone(phone) {
  let p = String(phone || '').replace(/[\s.+-]/g, '');
  if (p.startsWith('0')) p = `84${p.slice(1)}`;
  return p;
}

function assertId(v, label) {
  if (!ID_RE.test(String(v || ''))) throw new AdapterError('UNKNOWN', `${label} không hợp lệ`);
}
function thread(threadId, type) {
  assertId(threadId, 'threadId');
  return { id: String(threadId), type: type === 'group' ? 'group' : 'user' };
}
function ok(data) { return { success: true, data }; }

export async function sendMessage({ ownId, threadId, type, message, quoteMsgId }) {
  if (!message || !String(message).trim()) throw new AdapterError('UNKNOWN', 'Nội dung tin nhắn trống');
  const r = await withTimeout(getAdapter().sendText(ownId, thread(threadId, type), { text: String(message), quoteMsgId }), 30000, 'sendText');
  try { await recordOutgoing(ownId, { threadId, type, text: String(message), msgId: r?.msgId }); }
  catch (err) { console.error('[messages]', err.message); }
  return ok(r);
}

// Gui anh: nhan mang path (upload) hoac url. Url -> tai ve + re-encode roi xoa temp.
export async function sendImages({ ownId, threadId, type, imagePaths = [], imageUrls = [], caption }) {
  const temps = [];
  try {
    const paths = [...imagePaths];
    for (const u of imageUrls) {
      const dl = await downloadToTemp(u);
      temps.push(dl);
      const norm = await normalizeImage(dl);
      temps.push(norm.path);
      paths.push(norm.path);
    }
    if (!paths.length) throw new AdapterError('UNKNOWN', 'Không có ảnh để gửi');
    const images = paths.map((p, i) => ({ path: p, caption: i === 0 ? caption : undefined }));
    const r = await withTimeout(getAdapter().sendImages(ownId, thread(threadId, type), images), 60000, 'sendImages');
    return ok(r);
  } finally {
    await cleanupTemp(temps);
  }
}

export async function sendFile({ ownId, threadId, type, filePath, fileUrl, name }) {
  const temps = [];
  try {
    let p = filePath;
    if (!p && fileUrl) { p = await downloadToTemp(fileUrl); temps.push(p); }
    if (!p) throw new AdapterError('UNKNOWN', 'Không có tệp để gửi');
    const r = await withTimeout(getAdapter().sendFile(ownId, thread(threadId, type), { path: p, name }), 60000, 'sendFile');
    return ok(r);
  } finally {
    await cleanupTemp(temps);
  }
}

export async function sendVideo({ ownId, threadId, type, videoUrl, thumbnailUrl, durationMs }) {
  if (!videoUrl) throw new AdapterError('UNKNOWN', 'Thiếu videoUrl');
  const r = await withTimeout(getAdapter().sendVideo(ownId, thread(threadId, type), { url: videoUrl, thumbnailUrl, durationMs }), 60000, 'sendVideo');
  return ok(r);
}

export async function findUser({ ownId, phone }) {
  const p = normalizePhone(phone);
  if (!PHONE_RE.test(p)) throw new AdapterError('UNKNOWN', 'Số điện thoại không hợp lệ');
  try {
    return ok(await withTimeout(getAdapter().findUserByPhone(ownId, p), 20000, 'findUser'));
  } catch (err) {
    // Zalo tra "User không hợp lệ" cho MOI so khi tinh nang tim-theo-SDT cua tai khoan
    // bi tam chan (login moi tu IP la / tra cuu qua nhieu). Dich sang thong bao ro rang.
    if (/User không hợp lệ/i.test(err?.message || '')) {
      throw new AdapterError('PHONE_SEARCH_BLOCKED',
        'Zalo đang tạm chặn tìm kiếm theo số điện thoại trên tài khoản này. Hãy dùng ID người dùng (lấy từ danh sách bạn bè), hoặc thử lại sau vài giờ.');
    }
    throw err;
  }
}

export async function getUserInfo({ ownId, userId }) {
  assertId(userId, 'userId');
  return ok(await withTimeout(getAdapter().getUserInfo(ownId, String(userId)), 20000, 'getUserInfo'));
}

export async function sendFriendRequest({ ownId, userId, message }) {
  assertId(userId, 'userId');
  await withTimeout(getAdapter().sendFriendRequest(ownId, String(userId), String(message || '')), 20000, 'sendFriendRequest');
  return ok({ sent: true });
}

export async function createGroup({ ownId, name, members = [] }) {
  if (!name || !String(name).trim()) throw new AdapterError('UNKNOWN', 'Thiếu tên nhóm');
  members.forEach((m) => assertId(m, 'member'));
  return ok(await withTimeout(getAdapter().createGroup(ownId, { name: String(name), memberIds: members.map(String) }), 30000, 'createGroup'));
}

export async function getGroupInfo({ ownId, groupId }) {
  assertId(groupId, 'groupId');
  return ok(await withTimeout(getAdapter().getGroupInfo(ownId, String(groupId)), 20000, 'getGroupInfo'));
}

export async function addUserToGroup({ ownId, groupId, memberIds = [] }) {
  assertId(groupId, 'groupId');
  memberIds.forEach((m) => assertId(m, 'member'));
  await withTimeout(getAdapter().addUsersToGroup(ownId, String(groupId), memberIds.map(String)), 30000, 'addUsersToGroup');
  return ok({ added: memberIds.length });
}

export async function getAllFriends({ ownId }) {
  return ok(await withTimeout(getAdapter().getAllFriends(ownId), 30000, 'getAllFriends'));
}

export async function getAllGroups({ ownId }) {
  return ok(await withTimeout(getAdapter().getAllGroups(ownId), 30000, 'getAllGroups'));
}

export async function getGroupMembersInfo({ ownId, groupId }) {
  assertId(groupId, 'groupId');
  return ok(await withTimeout(getAdapter().getGroupMembers(ownId, String(groupId)), 30000, 'getGroupMembers'));
}

// Tra nhieu SDT tuan tu + delay (chong rate-limit Zalo).
export async function getMultiUsersByPhones({ ownId, phones = [], delayMs = 800 }) {
  const results = [];
  for (const phone of phones) {
    const p = normalizePhone(phone);
    if (!PHONE_RE.test(p)) { results.push({ phone, error: 'invalid' }); continue; }
    try {
      const r = await withTimeout(getAdapter().findUserByPhone(ownId, p), 20000, 'findUser');
      results.push({ phone, user: r });
    } catch (err) {
      results.push({ phone, error: err.code || 'error' });
    }
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
  }
  return ok(results);
}

// Whitelist action cho taskPuller — map ten -> ham. KHONG dung bracket-access tu do.
export const ALLOWED_ACTIONS = {
  sendMessage, sendImages, sendFile, sendVideo, findUser, getUserInfo,
  sendFriendRequest, createGroup, getGroupInfo, addUserToGroup,
  getAllFriends, getAllGroups, getGroupMembersInfo, getMultiUsersByPhones,
};
