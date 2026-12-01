// routes/routes-ui.js — Trang admin (session auth): account, proxy, webhook, log, QR login.
import express from 'express';
import { requireAuth, requireAdmin, requireModule, canAccessAccount } from './middleware-auth.js';
import { getAdapter, AdapterError } from '../api/zalo/adapter.js';
import { deleteAccount } from '../core/messageStore.js';
import { issueTicket, sendToUser } from '../ws/wsHub.js';
import { addProxy, removeProxy, proxyUsage, reserveProxy, releaseAssignment } from '../lib/proxyService.js';
import { getWebhooks, setWebhook, deleteWebhook, publicWebhooks, maskSecret, rotateWebhook } from '../core/webhooksStore.js';
import { getRecent, log } from '../lib/logStore.js';
import { sendMessage, findUser } from '../core/zaloService.js';

import { handleAdapterEvent } from '../core/eventRouter.js';
import { postWebhook } from '../lib/helpers.js';
import { config } from '../lib/config.js';

const router = express.Router();
router.use(requireAuth);
router.use('/webhooks', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

function h(fn) {
  return async (req, res) => {
    try { await fn(req, res); }
    catch (err) {
      const code = err instanceof AdapterError ? err.code : 'INTERNAL';
      res.status(err instanceof AdapterError ? 400 : 500).json({ success: false, error: err.message, code });
    }
  };
}

// Ticket WS (session da auth -> phat ticket 1 lan).
router.post('/ws-ticket', (req, res) => res.json({ success: true, ticket: issueTicket(req.session.user) }));

// Danh sach account, loc theo chu so huu.
router.get('/accounts', (req, res) => {
  const all = getAdapter().listAccounts();
  const visible = all.filter((a) => canAccessAccount(req.session.user, a));
  res.json({ success: true, accounts: visible });
});

// Bat dau QR login. Dung chung router su kien voi luong khoi phuc phien.
// Chong trung IP: tu dong giu cho tren proxy it tai nhat (toi da N account/proxy).
// Admin duoc chi dinh proxy cu the trong pool; user thuong luon auto-gan.
router.post('/accounts/login', h(async (req, res) => {
  const user = req.session.user;
  let reservation;
  try {
    reservation = await reserveProxy(user.role === 'admin' ? (req.body?.proxy || null) : null);
  } catch (err) {
    return res.status(409).json({ success: false, error: err.message, code: 'PROXY_FULL' });
  }
  if (!reservation) log('system', 'Chưa khai báo proxy nào — tài khoản mới sẽ đăng nhập KHÔNG qua proxy', 'error');

  const onEvent = (ev) => { void handleAdapterEvent(user.id, ev); };
  // Chay nen; QR se day qua WS. Tra ngay de UI mo cho.
  getAdapter().loginZaloAccount({ proxy: reservation?.url || null, credentials: null, onEvent, ownerUserId: user.id })
    .then((info) => reservation?.commit(info.ownId))
    .catch((err) => {
      reservation?.release();
      sendToUser(user.id, 'zalo_event', { type: 'error', payload: { message: err.message } });
    });
  res.json({ success: true, message: 'Đang tạo mã QR, vui lòng đợi trên WebSocket', proxy: reservation?.url || null });
}));

// Gửi tin nhắn thử qua phiên đăng nhập (không cần API key). Có lọc quyền sở hữu.
// recipientKind:'phone' -> tự tìm userId từ số điện thoại; 'id' -> dùng threadId trực tiếp.
router.post('/accounts/:ownId/send', requireModule('message'), h(async (req, res) => {
  const acc = getAdapter().getAccount(req.params.ownId);
  if (!acc || !canAccessAccount(req.session.user, acc)) return res.status(404).json({ success: false, error: 'Không tìm thấy tài khoản' });
  const { threadId, type, message, recipient, recipientKind } = req.body || {};

  let finalThreadId = threadId || recipient;
  // Người dùng nhập số điện thoại -> resolve sang userId (threadId thật của Zalo).
  // findUser tu dich loi "User không hợp lệ" (Zalo chan tim-theo-SDT) thanh thong bao ro rang.
  if (recipientKind === 'phone' && recipient) {
    const found = await findUser({ ownId: req.params.ownId, phone: recipient });
    const uid = found?.data?.userId;
    if (!uid) return res.status(404).json({ success: false, error: 'Không tìm thấy người dùng Zalo với số điện thoại này' });
    finalThreadId = uid;
  }

  const r = await sendMessage({ ownId: req.params.ownId, threadId: finalThreadId, type: type || 'user', message });
  res.json({ ...r, resolvedThreadId: finalThreadId });
}));

// Tìm userId (threadId) theo số điện thoại — dùng cho form gửi tin.
router.get('/accounts/:ownId/findUser', requireModule('message'), h(async (req, res) => {
  const acc = getAdapter().getAccount(req.params.ownId);
  if (!acc || !canAccessAccount(req.session.user, acc)) return res.status(404).json({ success: false, error: 'Không tìm thấy tài khoản' });
  const r = await findUser({ ownId: req.params.ownId, phone: req.query.phone });
  res.json(r);
}));

router.post('/accounts/:ownId/reconnect', h(async (req, res) => {
  const acc = getAdapter().getAccount(req.params.ownId);
  if (!acc || !canAccessAccount(req.session.user, acc)) return res.status(404).json({ success: false, error: 'Không tìm thấy tài khoản' });
  await getAdapter().reconnect(req.params.ownId);
  res.json({ success: true });
}));

router.post('/accounts/:ownId/logout', h(async (req, res) => {
  const acc = getAdapter().getAccount(req.params.ownId);
  if (!acc || !canAccessAccount(req.session.user, acc)) return res.status(404).json({ success: false, error: 'Không tìm thấy tài khoản' });
  await getAdapter().logoutZaloAccount(req.params.ownId);
  log(req.params.ownId, `${req.session.user.username} đăng xuất tài khoản Zalo (cookie vẫn giữ)`, 'info');
  res.json({ success: true });
}));

// Xoa han: dung phien + XOA COOKIE. Ghi log ro ai xoa — mat cookie nghia la
// phai quet QR lai, nen dau vet nay can thiet khi truy nguyen.
router.delete('/accounts/:ownId', h(async (req, res) => {
  const acc = getAdapter().getAccount(req.params.ownId);
  if (!acc || !canAccessAccount(req.session.user, acc)) return res.status(404).json({ success: false, error: 'Không tìm thấy tài khoản' });
  await getAdapter().logoutZaloAccount(req.params.ownId);
  await getAdapter().deleteCredentials(req.params.ownId);
  await deleteAccount(req.params.ownId);
  await releaseAssignment(req.params.ownId); // tra slot proxy cho account khac
  log(req.params.ownId, `${req.session.user.username} XÓA tài khoản Zalo (đã xóa cookie, cần quét QR lại)`, 'error');
  res.json({ success: true });
}));

// Webhook (owner cua account moi sua duoc).
router.get('/webhooks/:ownId', h(async (req, res) => {
  const acc = getAdapter().getAccount(req.params.ownId);
  if (!acc || !canAccessAccount(req.session.user, acc)) return res.status(404).json({ success: false, error: 'Không tìm thấy tài khoản' });
  res.json({ success: true, webhooks: publicWebhooks(await getWebhooks(req.params.ownId)) });
}));

router.post('/webhooks/:ownId', h(async (req, res) => {
  const acc = getAdapter().getAccount(req.params.ownId);
  if (!acc || !canAccessAccount(req.session.user, acc)) return res.status(404).json({ success: false, error: 'Không tìm thấy tài khoản' });
  res.json({ success: true, webhooks: await setWebhook(req.params.ownId, req.body || {}) });
}));

router.delete('/webhooks/:ownId', h(async (req, res) => {
  const acc = getAdapter().getAccount(req.params.ownId);
  if (!acc || !canAccessAccount(req.session.user, acc)) return res.status(404).json({ success: false, error: 'Không tìm thấy tài khoản' });
  await deleteWebhook(req.params.ownId, req.body?.url);
  res.json({ success: true });
}));

// Secret va gui thu chi danh cho chu tai khoan hoac admin.
for (const action of ['test', 'reveal', 'rotate']) router.post(`/webhooks/:ownId/${action}`, h(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const ownId = req.params.ownId;
  const acc = getAdapter().getAccount(ownId);
  if (!acc || !canAccessAccount(req.session.user, acc)) return res.status(404).json({ success: false, error: 'Không tìm thấy tài khoản' });
  const hook = (await getWebhooks(ownId)).find((w) => w.url === req.body?.url);
  if (!hook) return res.status(404).json({ success: false, error: 'URL chưa được lưu cho tài khoản này' });
  if (action === 'test') {
    try {
      return res.json(await postWebhook(hook.url, { event: 'webhook.test', ownId, data: { message: 'Tin thử từ Zalo Tool 360' }, ts: Date.now() }, { secret: hook.secret, throwOnError: true }));
    } catch (err) { return res.status(502).json({ success: false, error: `Gửi thử thất bại: ${err.message}` }); }
  }
  res.json({ success: true, secret: action === 'rotate' ? await rotateWebhook(ownId, hook.url) : hook.secret });
}));
router.get('/admin/api-info', requireAdmin, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ configured: !!config.apiKey, masked: maskSecret(config.apiKey), baseUrl: config.appUrl || `${req.protocol}://${req.get('host')}` });
});
router.post('/admin/api-key/reveal', requireAdmin, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, key: config.apiKey });
});

// Proxy — chi admin. Tra kem tinh trang su dung (accounts da gan, used/capacity).
router.get('/proxies', requireAdmin, h(async (req, res) => res.json({ success: true, proxies: await proxyUsage() })));
router.post('/proxies', requireAdmin, h(async (req, res) => res.json({ success: true, proxy: await addProxy(req.body?.proxy) })));
router.delete('/proxies', requireAdmin, h(async (req, res) => { await removeProxy(req.body?.proxy); res.json({ success: true }); }));

// Log — user thuong chi thay log account cua minh.
router.get('/logs', (req, res) => {
  const user = req.session.user;
  let scopes = null;
  if (user.role !== 'admin') {
    scopes = getAdapter().listAccounts().filter((a) => a.ownerUserId === user.id).map((a) => a.ownId);
  }
  res.json({ success: true, logs: getRecent(Number(req.query.n) || 200, scopes) });
});

export default router;
