// routes/routes-auth.js — /login /logout /register + /api/auth/me + quen mat khau.
import express from 'express';
import { loginRateLimiter, requireAuth } from './middleware-auth.js';
import {
  findByUsername, findById, findByEmail, verifyPassword, createUser,
  sanitize, setPassword, setEmail, ENV_ADMIN_ID,
} from './users-store.js';
import { issueResetToken, verifyResetToken, consumeResetToken, clearTokensForUser } from './reset-store.js';
import { sendMail, resetPasswordMail, maskEmail } from '../lib/mailer.js';
import { config, mailEnabled } from '../lib/config.js';
import { log } from '../lib/logStore.js';

const router = express.Router();

// POST /auth/login
router.post('/login', loginRateLimiter, async (req, res) => {
  const { username, password } = req.body || {};
  try {
    const user = await findByUsername(String(username || ''));
    const ok = user && (await verifyPassword(user, String(password || '')));
    if (!ok) {
      log('system', `Đăng nhập thất bại: user=${username} ip=${req.ip}`, 'error');
      return res.status(401).json({ success: false, error: 'Sai tài khoản hoặc mật khẩu' });
    }
    if (user.status !== 'approved') {
      return res.status(403).json({ success: false, error: 'Tài khoản đang chờ admin duyệt', code: 'PENDING' });
    }
    // Chống session fixation: tạo session mới sau khi xác thực.
    req.session.regenerate((err) => {
      if (err) return res.status(500).json({ success: false, error: 'Lỗi phiên đăng nhập' });
      req.session.user = sanitize(user);
      log('system', `Đăng nhập thành công: ${user.username} (${user.role})`, 'info');
      res.json({ success: true, user: sanitize(user) });
    });
  } catch (err) {
    log('system', `Lỗi đăng nhập: ${err.message}`, 'error');
    res.status(500).json({ success: false, error: 'Lỗi máy chủ' });
  }
});

// POST /auth/logout
router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('connect.sid');
    res.json({ success: true });
  });
});

// POST /auth/register -> tao user pending. Email la tuy chon nhung can cho quen mat khau.
router.post('/register', loginRateLimiter, async (req, res) => {
  const { username, password, email } = req.body || {};
  try {
    const user = await createUser({ username, password, email, role: 'user', status: 'pending' });
    log('system', `Đăng ký mới (chờ duyệt): ${user.username}`, 'info');
    res.json({ success: true, message: 'Đăng ký thành công. Vui lòng chờ admin duyệt.', user });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// GET /auth/capabilities — UI hoi xem may chu co bat quen-mat-khau khong (co SMTP + APP_URL).
router.get('/capabilities', (req, res) => {
  res.json({ success: true, passwordReset: mailEnabled() });
});

// ---------------------------------------------------------------- quen mat khau
// POST /auth/forgot-password { email } -> gui link dat lai qua email.
// LUON tra ve thong bao giong nhau du email co ton tai hay khong (chong do email
// nao dang ky trong he thong). Loi that chi ghi vao log server.
router.post('/forgot-password', loginRateLimiter, async (req, res) => {
  const generic = {
    success: true,
    message: 'Nếu email tồn tại trong hệ thống, chúng tôi đã gửi liên kết đặt lại mật khẩu. Vui lòng kiểm tra hộp thư (cả mục Spam).',
  };
  if (!mailEnabled()) {
    return res.status(503).json({
      success: false,
      code: 'MAIL_DISABLED',
      error: 'Máy chủ chưa cấu hình gửi email. Vui lòng liên hệ quản trị viên để được đặt lại mật khẩu.',
    });
  }
  try {
    const user = await findByEmail(req.body?.email);
    // Chi gui cho tai khoan da duyet — tai khoan pending chua dung duoc he thong.
    if (!user || user.status !== 'approved') {
      log('system', `Yêu cầu đặt lại mật khẩu cho email không dùng được: ${maskEmail(req.body?.email)}`, 'info');
      return res.json(generic);
    }
    const token = await issueResetToken(user.id);
    const link = `${config.appUrl}/reset-password.html?token=${encodeURIComponent(token)}`;
    const mail = resetPasswordMail({ username: user.username, link, ttlMin: config.resetTokenTtlMin });
    await sendMail({ to: user.email, ...mail });
    log('system', `Đã gửi link đặt lại mật khẩu cho ${user.username}`, 'info');
    res.json(generic);
  } catch (err) {
    // Loi SMTP -> bao that de nguoi dung biet ma lien he admin, nhung khong lo email.
    log('system', `Lỗi gửi email đặt lại mật khẩu: ${err.message}`, 'error');
    res.status(500).json({ success: false, error: 'Không gửi được email. Vui lòng liên hệ quản trị viên.' });
  }
});

// GET /auth/reset-password?token=... -> kiem tra token con hieu luc (UI dung de hien form).
router.get('/reset-password', async (req, res) => {
  const userId = await verifyResetToken(String(req.query.token || ''));
  if (!userId) {
    return res.status(400).json({ success: false, error: 'Liên kết không hợp lệ hoặc đã hết hạn', code: 'BAD_TOKEN' });
  }
  const user = await findById(userId);
  res.json({ success: true, username: user?.username || '' });
});

// POST /auth/reset-password { token, newPassword } -> doi mat khau, huy token.
router.post('/reset-password', loginRateLimiter, async (req, res) => {
  const { token, newPassword } = req.body || {};
  if (!newPassword || String(newPassword).length < 6) {
    return res.status(400).json({ success: false, error: 'Mật khẩu mới tối thiểu 6 ký tự' });
  }
  try {
    const userId = await verifyResetToken(String(token || ''));
    if (!userId) {
      return res.status(400).json({ success: false, error: 'Liên kết không hợp lệ hoặc đã hết hạn', code: 'BAD_TOKEN' });
    }
    const user = await findById(userId);
    if (!user || user.status !== 'approved') {
      await consumeResetToken(String(token));
      return res.status(400).json({ success: false, error: 'Tài khoản không dùng được. Liên hệ quản trị viên.' });
    }
    await setPassword(userId, String(newPassword));
    await consumeResetToken(String(token)); // token dung 1 lan
    log('system', `Người dùng ${user.username} đặt lại mật khẩu qua email`, 'info');
    res.json({ success: true, message: 'Đã đặt lại mật khẩu. Bạn có thể đăng nhập bằng mật khẩu mới.' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/auth/me — kiem tra session hien tai (dung cho UI + co the cho auth_request neu can).
// Qua requireAuth: user bi khoa/xoa mat quyen NGAY, khong doi het han session.
router.get('/me', requireAuth, (req, res) => {
  res.json({ success: true, user: req.session.user });
});

// POST /api/auth/change-password — nguoi dung tu doi mat khau CUA CHINH MINH.
// Bat buoc nhap mat khau cu (chong chiem session doi mat khau).
// env-admin: mat khau nam trong .env, khong luu store -> khong doi qua UI duoc.
router.post('/change-password', requireAuth, async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!newPassword || String(newPassword).length < 6) {
    return res.status(400).json({ success: false, error: 'Mật khẩu mới tối thiểu 6 ký tự' });
  }
  try {
    const me = await findById(req.session.user.id);
    if (!me) return res.status(404).json({ success: false, error: 'Không tìm thấy người dùng' });
    if (me.id === ENV_ADMIN_ID) {
      return res.status(400).json({ success: false, error: 'Tài khoản quản trị gốc đổi mật khẩu trong file .env trên máy chủ' });
    }
    if (!(await verifyPassword(me, String(currentPassword || '')))) {
      return res.status(400).json({ success: false, error: 'Mật khẩu hiện tại không đúng' });
    }
    await setPassword(me.id, String(newPassword));
    await clearTokensForUser(me.id); // huy moi link dat lai dang cho
    log('system', `Người dùng ${me.username} tự đổi mật khẩu`, 'info');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/auth/email — nguoi dung tu cap nhat email CUA CHINH MINH (de nhan link
// dat lai mat khau). Bat buoc nhap mat khau de xac nhan: email la duong khoi phuc
// tai khoan, doi duoc email = chiem duoc tai khoan.
router.post('/email', requireAuth, async (req, res) => {
  const { email, password } = req.body || {};
  try {
    const me = await findById(req.session.user.id);
    if (!me) return res.status(404).json({ success: false, error: 'Không tìm thấy người dùng' });
    if (me.id === ENV_ADMIN_ID) {
      return res.status(400).json({ success: false, error: 'Tài khoản quản trị gốc không lưu email trong hệ thống' });
    }
    if (!(await verifyPassword(me, String(password || '')))) {
      return res.status(400).json({ success: false, error: 'Mật khẩu không đúng' });
    }
    const updated = await setEmail(me.id, email);
    req.session.user = updated;
    log('system', `Người dùng ${me.username} cập nhật email`, 'info');
    res.json({ success: true, user: updated });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

export default router;
