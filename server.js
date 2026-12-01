// server.js — Bootstrap Express + session + WebSocket. Nap lai session Zalo luc boot.
import http from 'node:http';
import express from 'express';
import session from 'express-session';
import helmet from 'helmet';
import { assertEnv, config } from './lib/config.js';
import { log } from './lib/logStore.js';
import { setAdapter, getAdapter } from './api/zalo/adapter.js';
import { createMockAdapter } from './api/zalo/mock-adapter.js';
import { createZcaAdapter, restoreSessions } from './api/zalo/zca-adapter.js';
import { attach as attachWs, sendToUser } from './ws/wsHub.js';
import { dispatchEvent } from './core/webhooksStore.js';
import { recordIncoming } from './core/messageStore.js';
import { startTaskPuller } from './core/taskPuller.js';
import authRoutes from './routes/routes-auth.js';
import usersRoutes from './routes/routes-users.js';
import uiRoutes from './routes/routes-ui.js';
import featureRoutes from './routes/routes-features.js';
import apiRoutes from './routes/routes-api.js';

assertEnv(); // fail-fast neu thieu SESSION_SECRET

const app = express();
app.disable('x-powered-by');
if (config.trustProxy) app.set('trust proxy', 1);

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      imgSrc: ["'self'", 'data:', 'https://*.zadn.vn', 'https://*.zdn.vn', 'https://*.zalo.me'],            // QR la data: URL
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      connectSrc: ["'self'", 'ws:', 'wss:'],  // WebSocket
    },
  },
}));

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: false, limit: '2mb' }));

app.use(session({
  name: 'connect.sid',
  secret: config.sessionSecret,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: 'auto', maxAge: 8 * 60 * 60 * 1000 },
}));

// Static UI (login.html, admin.html, css) — dat TRUOC uiRoutes de trang tinh
// luon tai duoc, khong bi requireAuth cua uiRoutes chan (gay redirect loop).
// File khong ton tai -> next() xuong duoi. Cac API-route trong uiRoutes van co requireAuth.
app.use(express.static('public', { index: false }));

// Mount router theo thu tu: auth -> users -> api -> features -> ui
app.use('/auth', authRoutes);
app.use('/api/auth', authRoutes); // /api/auth/me
app.use('/users', usersRoutes);
app.use('/api', apiRoutes);
app.use('/', featureRoutes); // tinh nang Zalo cho session (ban be/nhom/tin nhan)
app.use('/', uiRoutes);

// 404
app.use((req, res) => {
  // ['json','html']: fetch gui Accept: */* -> JSON; trinh duyet dieu huong -> HTML.
  if (req.accepts(['json', 'html']) === 'html') return res.status(404).sendFile('login.html', { root: 'public' });
  res.status(404).json({ success: false, error: 'Không tìm thấy trang' });
});

// Error handler — log server-side, KHONG tra stack ra client.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  log('system', `Lỗi không xử lý: ${err.message}`, 'error');
  if (res.headersSent) return;
  res.status(500).json({ success: false, error: config.isProd ? 'Lỗi máy chủ' : err.message });
});

// ---- Chon adapter ----
if (process.env.ZALO_ADAPTER === 'mock') {
  setAdapter(createMockAdapter());
  log('system', 'Đang dùng adapter MOCK', 'info');
} else {
  setAdapter(createZcaAdapter());
  log('system', 'Đang dùng adapter zca-js', 'info');
}

// onEvent factory: noi su kien adapter -> WS (dung owner) + webhook connect/disconnect.
function onEventFactory(ownerUserId) {
  return (ev) => {
    if (ev.type === 'message_received') {
      recordIncoming(ev.ownId, ev.payload?.raw).then((payload) => {
        if (payload && ownerUserId) sendToUser(ownerUserId, 'zalo_event', { type: ev.type, ownId: ev.ownId, payload });
      }).catch((err) => log(ev.ownId, `Lỗi lưu tin nhắn: ${err.message}`, 'error'));
      return;
    }
    if (ownerUserId) sendToUser(ownerUserId, 'zalo_event', { type: ev.type, ownId: ev.ownId, payload: ev.payload });
    if (ev.type === 'connected') dispatchEvent(ev.ownId, 'zalo.connected', ev.payload).catch(() => {});
    if (ev.type === 'disconnected') dispatchEvent(ev.ownId, 'zalo.disconnected', ev.payload).catch(() => {});
  };
}

const server = http.createServer(app);
attachWs(server);

server.listen(config.port, () => {
  log('system', `Zalo Tool 360 đang chạy trên cổng ${config.port} (env=${config.nodeEnv})`, 'info');
  // Nap lai session Zalo tu cookie (khong lam sap boot neu loi).
  if (process.env.ZALO_ADAPTER !== 'mock') {
    restoreSessions(getAdapter(), onEventFactory).catch((e) => log('system', `Lỗi khôi phục phiên: ${e.message}`, 'error'));
  }
  startTaskPuller();
});

process.on('unhandledRejection', (e) => log('system', `unhandledRejection: ${e?.message || e}`, 'error'));
