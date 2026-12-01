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
const historySynced = new Map();
const staleProfile = (p) => !p?.name || !p?.avatar || Date.now() - (p.ts || 0) > 86400000;
async function fillProfiles(ownId, uids, limit) {
  const ids = [...new Set(uids)].filter((id) => /^\d{1,32}$/.test(id));
  const profiles = await messages.getProfiles(ownId, ids);
  await Promise.all(ids.filter((id) => staleProfile(profiles[id])).slice(0, limit).map(async (id) => {
    try {
      const info = await withTimeout(getAdapter().getUserInfo(ownId, id), 5000, 'getUserInfo');
      // zca-js gui id dang "<uid>_0" -> key tra ve co the co hau to.
      const p = info?.changed_profiles?.[id] || info?.changed_profiles?.[`${id}_0`];
      if (p) await messages.setProfiles(ownId, { [id]: { name: p.displayName || p.zaloName, avatar: p.avatar } });
    } catch { /* Tra cuu loi khong chan lich su. */ }
  }));
  return messages.getProfiles(ownId, ids);
}
router.get('/accounts/:ownId/threads', requireModule('message'), h(async (req, res) => {
  const ownId = req.params.ownId;
  const threads = await messages.listThreads(ownId);
  // Du ten+avatar -> lam moi sau 24h; thieu (vd nguoi khong dat avatar) -> thu lai toi da 10 phut/lan.
  await Promise.all(threads.filter((t) => Date.now() - (t.infoTs || 0) > (t.name && t.avatar ? 86400000 : 600000)).slice(0, 15).map(async (t) => {
    try {
      if (t.type === 'user') {
        const profiles = await fillProfiles(ownId, [t.threadId], 1);
        if (profiles[t.threadId]) await messages.setThreadInfo(ownId, t.type, t.threadId, profiles[t.threadId]);
      } else {
        const info = await withTimeout(getAdapter().getGroupInfo(ownId, t.threadId), 5000, 'getGroupInfo');
        const p = info?.gridInfoMap?.[t.threadId];
        if (p) await messages.setThreadInfo(ownId, t.type, t.threadId, { name: p.name, avatar: p.fullAvt || p.avt });
      }
    } catch { /* Thu lai o lan tai sau. */ }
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
  const data = await messages.getMessages(ownId, type, threadId, req.query);
  const profiles = type === 'group' ? await fillProfiles(ownId, data.map((m) => m.fromId), 10) : {};
  res.json({ success: true, data, profiles });
}));
router.post('/accounts/:ownId/threads/:type/:threadId/read', requireModule('message'), validThread, h(async (req, res) => {
  const { ownId, type, threadId } = req.params;
  // sendSeenEvent can cliMsgId/idTo/st/at/cmd; store cu khong giu du cac truong nay.
  await messages.markRead(ownId, type, threadId);
  res.json({ success: true });
}));

// Dong bo chi luu lich su, khong phat su kien moi hay tang unread.
router.post('/accounts/:ownId/threads/:type/:threadId/sync', requireModule('message'), validThread, h(async (req, res) => {
  const { ownId, type, threadId } = req.params;
  if (type !== 'group') return res.status(400).json({ success: false });
  const k = `${ownId}_${threadId}`;
  const count = (await messages.getMessages(ownId, type, threadId, { limit: 20 })).length;
  if (!historySynced.has(k) || count < 20) {
    if (!historySynced.get(k)?.pending) {
      const pending = (async () => {
        const r = await withTimeout(getAdapter().getGroupChatHistory(ownId, threadId, 50), 5000, 'getGroupChatHistory');
        for (const raw of r.groupMsgs || []) {
          const data = raw.data || raw;
          await messages.recordIncoming(ownId, { type: 1, threadId, isSelf: raw.isSelf ?? String(data.uidFrom) === ownId, data }, { history: true });
        }
      })();
      historySynced.set(k, { pending });
      try { await pending; historySynced.set(k, {}); }
      catch { historySynced.delete(k); }
      if (historySynced.size > 2000) historySynced.delete(historySynced.keys().next().value);
    } else await historySynced.get(k).pending.catch(() => {});
  }
  res.json({ success: true });
}));
router.post('/accounts/:ownId/threads/:type/:threadId/typing', requireModule('message'), validThread, h(async (req, res) => {
  const { ownId, type, threadId } = req.params;
  try { await withTimeout(getAdapter().sendTypingEvent(ownId, threadId, type), 5000, 'sendTypingEvent'); } catch { /* Khong chan composer. */ }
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
