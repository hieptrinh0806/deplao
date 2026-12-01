// routes/middleware-auth.js — Auth, phan quyen, owner-filter, API key.
import crypto from 'node:crypto';
import rateLimit from 'express-rate-limit';
import { config } from '../lib/config.js';
import { log } from '../lib/logStore.js';
import { findById, sanitize } from './users-store.js';

function denyUnauthenticated(req, res) {
  if (req.accepts(['json', 'html']) === 'html') return res.redirect('/login.html');
  return res.status(401).json({ success: false, error: 'Chưa đăng nhập', code: 'UNAUTHENTICATED' });
}

// Chua auth: HTML -> redirect login; API/JSON -> 401.
// Thu tu ['json','html']: fetch/curl gui Accept: */* se nhan JSON;
// chi trinh duyet dieu huong trang (Accept: text/html) moi bi redirect.
// NAP LAI user tu store moi request: admin doi role/modules/khoa user co hieu luc
// NGAY LAP TUC, khong phai doi user dang nhap lai.
export async function requireAuth(req, res, next) {
  if (!req.session || !req.session.user) return denyUnauthenticated(req, res);
  try {
    const fresh = await findById(req.session.user.id);
    if (!fresh || fresh.status !== 'approved') {
      req.session.destroy(() => {});
      return denyUnauthenticated(req, res);
    }
    req.session.user = sanitize(fresh);
    return next();
  } catch {
    return res.status(500).json({ success: false, error: 'Lỗi máy chủ', code: 'INTERNAL' });
  }
}

export function requireAdmin(req, res, next) {
  requireAuth(req, res, () => {
    if (req.session.user.role === 'admin') return next();
    return res.status(403).json({ success: false, error: 'Cần quyền admin', code: 'FORBIDDEN' });
  });
}

// So sanh API key bang timingSafeEqual (chong timing attack).
function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// REST ngoai: header X-API-KEY. Coi nhu admin ao, TACH BIET session.
export function requireApiKey(req, res, next) {
  const key = req.get('X-API-KEY') || '';
  if (!config.apiKey) {
    return res.status(503).json({ success: false, error: 'API key chưa được cấu hình trên máy chủ', code: 'NO_API_KEY' });
  }
  if (!key || !safeEqual(key, config.apiKey)) {
    log('system', `API key sai từ IP ${req.ip}`, 'error');
    return res.status(401).json({ success: false, error: 'API key không hợp lệ', code: 'BAD_API_KEY' });
  }
  req.isApiCaller = true;
  return next();
}

// Phan quyen module: null = thay het, [] = khong thay gi.
// Ten module dang dung: 'message' | 'friends' | 'groups'.
export function canSeeModule(user, moduleName) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (user.modules === null || user.modules === undefined) return true;
  return Array.isArray(user.modules) && user.modules.includes(moduleName);
}

// Middleware chan route theo module. Dat SAU requireAuth.
export function requireModule(moduleName) {
  return (req, res, next) => {
    if (canSeeModule(req.session?.user, moduleName)) return next();
    return res.status(403).json({ success: false, error: 'Bạn chưa được cấp quyền dùng tính năng này', code: 'MODULE_FORBIDDEN' });
  };
}

// Loc account theo chu so huu: admin thay het, user thuong chi thay account cua minh.
export function canAccessAccount(user, account) {
  if (!user || !account) return false;
  if (user.role === 'admin') return true;
  return account.ownerUserId === user.id;
}

// Rate limit login: 10 lan / 15 phut / IP. Log fail.
export const loginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    log('system', `Chặn rate limit đăng nhập từ IP ${req.ip}`, 'error');
    res.status(429).json({ success: false, error: 'Quá nhiều lần thử. Vui lòng đợi.', code: 'RATE_LIMITED' });
  },
});

// Rate limit API: 120 req / phut / IP.
export const apiRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => res.status(429).json({ success: false, error: 'Quá nhiều yêu cầu', code: 'RATE_LIMITED' }),
});
