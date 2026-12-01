// routes/routes-features.js — Tinh nang Zalo cho NGUOI DUNG WEB (session auth).
// Khac routes-api (X-API-KEY, admin ao): o day moi route loc theo chu so huu account
// (canAccessAccount) va chan theo module duoc cap (requireModule).
// Module: 'message' (tin nhan) | 'friends' (ban be) | 'groups' (nhom).
import express from 'express';
import { requireAuth, requireModule, canAccessAccount } from './middleware-auth.js';
import { getAdapter, AdapterError, withTimeout } from '../api/zalo/adapter.js';
import * as messages from '../core/messageStore.js';
import * as svc from '../core/zaloService.js';

const router = express.Router();
router.use(requireAuth);

function h(fn) {
  return async (req, res) => {
    try { await fn(req, res); }
    catch (err) {
      const code = err instanceof AdapterError ? err.code : 'INTERNAL';
      res.status(err instanceof AdapterError ? 400 : 500).json({ success: false, error: err.message, code });
    }
  };
}

// Moi route :ownId deu phai qua kiem tra so huu — user thuong chi thao tac account cua minh.
router.param('ownId', (req, res, next, val) => {
  const acc = getAdapter().getAccount(val);
  if (!acc || !canAccessAccount(req.session.user, acc)) {
    return res.status(404).json({ success: false, error: 'Không tìm thấy tài khoản' });
  }
  next();
});

// Chuan hoa danh sach thanh vien tu textarea: kind='phone' -> tra cuu userId tung SDT
// (tuan tu + delay chong rate-limit); kind='id' -> dung truc tiep. Toi da 50 muc/lan.
async function resolveMembers(ownId, rawMembers, kind) {
  const items = [].concat(rawMembers || [])
    .flatMap((s) => String(s).split(/[\n,;]+/))
    .map((s) => s.trim()).filter(Boolean).slice(0, 50);
  if (!items.length) throw new AdapterError('UNKNOWN', 'Danh sách thành viên trống');
  if (kind !== 'phone') return { ids: items, notFound: [] };
  const r = await svc.getMultiUsersByPhones({ ownId, phones: items, delayMs: 500 });
  const ids = []; const notFound = [];
  for (const it of r.data) {
    if (it.user?.userId) ids.push(String(it.user.userId));
    else notFound.push(it.phone);
  }
  if (!ids.length) throw new AdapterError('TARGET_NOT_FOUND', `Không tìm thấy người dùng Zalo nào (${notFound.join(', ')})`);
  return { ids, notFound };
}

// ---------- Tin nhan ----------
// Lich su chi doc trong cac tai khoan da qua kiem tra so huu.
router.get('/accounts/:ownId/threads', requireModule('message'), h(async (req, res) => {
  const ownId = req.params.ownId;
  const threads = await messages.listThreads(ownId);
  await Promise.all(threads.filter((t) => t.type === 'group' && !t.name).slice(0, 10).map(async (t) => {
    try {
      const info = await withTimeout(getAdapter().getGroupInfo(ownId, t.threadId), 5000, 'getGroupInfo');
      const group = info?.gridInfoMap?.[t.threadId] || info;
      const name = group?.name || group?.groupName;
      if (name) await messages.setThreadName(ownId, t.type, t.threadId, name);
    } catch { /* Ten nhom co the bo sung o lan sau. */ }
  }));
  res.json({ success: true, data: await messages.listThreads(ownId) });
}));

function validThread(req, res, next) {
  const { type, threadId } = req.params;
  const { before, limit } = req.query;
  if (!['user', 'group'].includes(type) || !/^\d{1,32}$/.test(threadId) ||
      (before !== undefined && (!/^\d+$/.test(before) || !Number.isSafeInteger(Number(before)))) ||
      (limit !== undefined && (!/^\d+$/.test(limit) || Number(limit) < 1 || Number(limit) > 100))) {
    return res.status(400).json({ success: false, error: 'Tham số hội thoại không hợp lệ' });
  }
  next();
}
router.get('/accounts/:ownId/threads/:type/:threadId/messages', requireModule('message'), validThread, h(async (req, res) => {
  const { ownId, type, threadId } = req.params;
  res.json({ success: true, data: await messages.getMessages(ownId, type, threadId, req.query) });
}));
router.post('/accounts/:ownId/threads/:type/:threadId/read', requireModule('message'), validThread, h(async (req, res) => {
  const { ownId, type, threadId } = req.params;
  await messages.markRead(ownId, type, threadId);
  res.json({ success: true });
}));

// Gui anh theo URL (khong upload de tranh mo rong be mat tan cong; can upload -> dung REST /api).
router.post('/accounts/:ownId/sendImageUrl', requireModule('message'), h(async (req, res) => {
  const { threadId, type, imageUrl, caption } = req.body || {};
  if (!imageUrl) throw new AdapterError('UNKNOWN', 'Thiếu imageUrl');
  res.json(await svc.sendImages({ ownId: req.params.ownId, threadId, type, imageUrls: [imageUrl], caption }));
}));

// ---------- Ban be ----------
router.get('/accounts/:ownId/friends', requireModule('friends'), h(async (req, res) => {
  res.json(await svc.getAllFriends({ ownId: req.params.ownId }));
}));

// Ket ban: nhan userId hoac phone (tu resolve). message = loi chao.
router.post('/accounts/:ownId/friendRequest', requireModule('friends'), h(async (req, res) => {
  const { userId, phone, message } = req.body || {};
  let uid = userId;
  if (!uid && phone) {
    const found = await svc.findUser({ ownId: req.params.ownId, phone });
    uid = found?.data?.userId;
    if (!uid) return res.status(404).json({ success: false, error: 'Không tìm thấy người dùng Zalo với số điện thoại này' });
  }
  const r = await svc.sendFriendRequest({ ownId: req.params.ownId, userId: uid, message });
  res.json({ ...r, userId: uid });
}));

// Tra cuu hang loat SDT -> userId (dung cho form ket ban/tao nhom).
router.post('/accounts/:ownId/usersByPhones', requireModule('friends'), h(async (req, res) => {
  const phones = [].concat(req.body?.phones || []).slice(0, 50);
  res.json(await svc.getMultiUsersByPhones({ ownId: req.params.ownId, phones }));
}));

// ---------- Nhom ----------
router.get('/accounts/:ownId/groups', requireModule('groups'), h(async (req, res) => {
  res.json(await svc.getAllGroups({ ownId: req.params.ownId }));
}));

router.post('/accounts/:ownId/group', requireModule('groups'), h(async (req, res) => {
  const { name, members, memberKind } = req.body || {};
  const { ids, notFound } = await resolveMembers(req.params.ownId, members, memberKind || 'id');
  const r = await svc.createGroup({ ownId: req.params.ownId, name, members: ids });
  res.json({ ...r, memberCount: ids.length, notFound });
}));

router.get('/accounts/:ownId/group/:groupId', requireModule('groups'), h(async (req, res) => {
  res.json(await svc.getGroupInfo({ ownId: req.params.ownId, groupId: req.params.groupId }));
}));

router.get('/accounts/:ownId/group/:groupId/members', requireModule('groups'), h(async (req, res) => {
  res.json(await svc.getGroupMembersInfo({ ownId: req.params.ownId, groupId: req.params.groupId }));
}));

router.post('/accounts/:ownId/group/:groupId/members', requireModule('groups'), h(async (req, res) => {
  const { members, memberKind } = req.body || {};
  const { ids, notFound } = await resolveMembers(req.params.ownId, members, memberKind || 'id');
  const r = await svc.addUserToGroup({ ownId: req.params.ownId, groupId: req.params.groupId, memberIds: ids });
  res.json({ ...r, notFound });
}));

export default router;
