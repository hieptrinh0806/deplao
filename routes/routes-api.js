// routes/routes-api.js — REST /api/*. Bao ve bang X-API-KEY + rate limit.
import express from 'express';
import multer from 'multer';
import { requireApiKey, apiRateLimiter } from './middleware-auth.js';
import { config } from '../lib/config.js';
import { TMP_DIR } from '../lib/config.js';
import { getAdapter, AdapterError } from '../api/zalo/adapter.js';
import { cleanupTemp } from '../lib/helpers.js';
import * as svc from '../core/zaloService.js';
import { setWebhook, getWebhooks, publicWebhooks } from '../core/webhooksStore.js';

const router = express.Router();

// Multer: luu file tam ten ngau nhien, gioi han kich thuoc/so luong/mimetype.
const IMAGE_MIME = /^image\/(jp|jpe|jpeg|png|gif|webp)/i;
const upload = multer({
  storage: multer.diskStorage({
    destination: TMP_DIR,
    filename: (req, file, cb) => cb(null, `${Date.now()}-${Math.random().toString(36).slice(2)}`),
  }),
  limits: { fileSize: config.maxUploadBytes, files: 10 },
});

// Health public (cho Docker healthcheck) — dat TRUOC requireApiKey.
router.get('/health', (req, res) => res.json({ success: true, status: 'ok', ts: Date.now() }));

router.use(requireApiKey, apiRateLimiter);

const OWNID_RE = /^\d{1,32}$/;
router.param('ownId', (req, res, next, val) => {
  if (!OWNID_RE.test(String(val))) return res.status(400).json({ success: false, error: 'ownId không hợp lệ' });
  next();
});

// Bao handler: bat AdapterError -> tra code sach, khong lo stack.
function h(fn) {
  return async (req, res) => {
    try { await fn(req, res); }
    catch (err) {
      const code = err instanceof AdapterError ? err.code : 'INTERNAL';
      const status = err instanceof AdapterError ? 400 : 500;
      res.status(status).json({ success: false, error: err.message, code });
    }
  };
}

router.get('/accounts', (req, res) => {
  res.json({ success: true, accounts: getAdapter().listAccounts() });
});

router.post('/:ownId/sendMessage', h(async (req, res) => {
  const { threadId, type, message, quoteMsgId } = req.body || {};
  res.json(await svc.sendMessage({ ownId: req.params.ownId, threadId, type, message, quoteMsgId }));
}));

router.post('/:ownId/sendImage', upload.single('file'), h(async (req, res) => {
  const paths = []; const urls = [];
  if (req.file) { if (!IMAGE_MIME.test(req.file.mimetype)) { await cleanupTemp([req.file.path]); throw new AdapterError('UNKNOWN', 'Tệp tải lên không phải ảnh'); } paths.push(req.file.path); }
  if (req.body.imageUrl) urls.push(req.body.imageUrl);
  try {
    res.json(await svc.sendImages({ ownId: req.params.ownId, threadId: req.body.threadId, type: req.body.type, imagePaths: paths, imageUrls: urls, caption: req.body.caption }));
  } finally { if (req.file) await cleanupTemp([req.file.path]); }
}));

router.post('/:ownId/sendImages', upload.array('files', 10), h(async (req, res) => {
  const paths = (req.files || []).map((f) => f.path);
  const urls = [].concat(req.body.imageUrls || []);
  try {
    res.json(await svc.sendImages({ ownId: req.params.ownId, threadId: req.body.threadId, type: req.body.type, imagePaths: paths, imageUrls: urls, caption: req.body.caption }));
  } finally { await cleanupTemp(paths); }
}));

router.post('/:ownId/sendFile', upload.single('file'), h(async (req, res) => {
  try {
    res.json(await svc.sendFile({ ownId: req.params.ownId, threadId: req.body.threadId, type: req.body.type, filePath: req.file?.path, fileUrl: req.body.fileUrl, name: req.file?.originalname }));
  } finally { if (req.file) await cleanupTemp([req.file.path]); }
}));

router.post('/:ownId/sendVideo', h(async (req, res) => {
  const { threadId, type, videoUrl, thumbnailUrl } = req.body || {};
  res.json(await svc.sendVideo({ ownId: req.params.ownId, threadId, type, videoUrl, thumbnailUrl }));
}));

router.get('/:ownId/findUser', h(async (req, res) => {
  res.json(await svc.findUser({ ownId: req.params.ownId, phone: req.query.phone }));
}));

router.get('/:ownId/user/:userId', h(async (req, res) => {
  res.json(await svc.getUserInfo({ ownId: req.params.ownId, userId: req.params.userId }));
}));

router.post('/:ownId/friendRequest', h(async (req, res) => {
  res.json(await svc.sendFriendRequest({ ownId: req.params.ownId, userId: req.body.userId, message: req.body.message }));
}));

router.post('/:ownId/group', h(async (req, res) => {
  res.json(await svc.createGroup({ ownId: req.params.ownId, name: req.body.name, members: req.body.members || [] }));
}));

router.get('/:ownId/group/:groupId', h(async (req, res) => {
  res.json(await svc.getGroupInfo({ ownId: req.params.ownId, groupId: req.params.groupId }));
}));

router.post('/:ownId/group/:groupId/members', h(async (req, res) => {
  res.json(await svc.addUserToGroup({ ownId: req.params.ownId, groupId: req.params.groupId, memberIds: req.body.memberIds || [] }));
}));

router.get('/:ownId/group/:groupId/members', h(async (req, res) => {
  res.json(await svc.getGroupMembersInfo({ ownId: req.params.ownId, groupId: req.params.groupId }));
}));

router.get('/:ownId/friends', h(async (req, res) => {
  res.json(await svc.getAllFriends({ ownId: req.params.ownId }));
}));

router.get('/:ownId/groups', h(async (req, res) => {
  res.json(await svc.getAllGroups({ ownId: req.params.ownId }));
}));

router.post('/:ownId/usersByPhones', h(async (req, res) => {
  res.json(await svc.getMultiUsersByPhones({ ownId: req.params.ownId, phones: req.body.phones || [] }));
}));

router.post('/updateWebhookByAccount', h(async (req, res) => {
  const { ownId, url, settings, pullMode } = req.body || {};
  if (!OWNID_RE.test(String(ownId))) throw new AdapterError('UNKNOWN', 'ownId không hợp lệ');
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, webhooks: await setWebhook(ownId, { url, settings, pullMode }) });
}));

router.get('/webhooks/:ownId', h(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, webhooks: publicWebhooks(await getWebhooks(req.params.ownId)) });
}));

export default router;
