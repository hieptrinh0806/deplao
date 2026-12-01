// routes/routes-users.js — Admin CRUD user + duyet pending. Toan router yeu cau admin.
import express from 'express';
import bcrypt from 'bcryptjs';
import { requireAdmin } from './middleware-auth.js';
import { loadUsers, saveUsers, sanitize, createUser, normalizeEmail, ENV_ADMIN_ID } from './users-store.js';
import { clearTokensForUser } from './reset-store.js';
import { config } from '../lib/config.js';
import { log } from '../lib/logStore.js';

const router = express.Router();
router.use(requireAdmin);

// GET /users — danh sach (an passwordHash).
router.get('/', async (req, res) => {
  const users = await loadUsers();
  res.json({ success: true, users: users.map(sanitize) });
});

// POST /users — admin tao thang user moi (approved ngay, khong qua buoc dang ky/duyet).
router.post('/', async (req, res) => {
  const { username, password, email, role, modules } = req.body || {};
  try {
    const user = await createUser({
      username,
      password,
      email,
      role: role === 'admin' ? 'admin' : 'user',
      status: 'approved',
      modules: Array.isArray(modules) ? modules : null,
    });
    log('system', `Admin ${req.session.user.username} tạo người dùng ${user.username}`, 'info');
    res.json({ success: true, user });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// PATCH /users/:id — sua role/modules/status (duyet).
router.patch('/:id', async (req, res) => {
  const { id } = req.params;
  if (id === ENV_ADMIN_ID) return res.status(400).json({ success: false, error: 'Không thể sửa tài khoản env-admin' });
  const { role, modules, status, email } = req.body || {};
  const users = await loadUsers();
  const u = users.find((x) => x.id === id);
  if (!u) return res.status(404).json({ success: false, error: 'Không tìm thấy người dùng' });
  // Khong tu ha quyen chinh minh (tranh mat quyen admin ngoai y muon).
  if (role && role !== u.role && u.id === req.session.user.id) {
    return res.status(400).json({ success: false, error: 'Không thể tự đổi quyền của chính mình' });
  }
  if (email !== undefined) {
    const mail = normalizeEmail(email);
    if (email && !mail) return res.status(400).json({ success: false, error: 'Địa chỉ email không hợp lệ' });
    if (mail && users.some((x) => x.id !== id && normalizeEmail(x.email) === mail)) {
      return res.status(400).json({ success: false, error: 'Email này đã được dùng cho tài khoản khác' });
    }
    u.email = mail;
  }
  if (role === 'admin' || role === 'user') u.role = role;
  if (modules === null || Array.isArray(modules)) u.modules = modules;
  if (status === 'approved' || status === 'pending') u.status = status;
  await saveUsers(users);
  // Khoa user -> huy moi link dat lai mat khau dang cho cua ho.
  if (status === 'pending') await clearTokensForUser(id);
  log('system', `Admin ${req.session.user.username} cập nhật người dùng ${u.username}`, 'info');
  res.json({ success: true, user: sanitize(u) });
});

// POST /users/:id/reset-password
router.post('/:id/reset-password', async (req, res) => {
  const { id } = req.params;
  if (id === ENV_ADMIN_ID) return res.status(400).json({ success: false, error: 'Không thể đổi mật khẩu tài khoản env-admin' });
  const { password } = req.body || {};
  if (!password || String(password).length < 6) return res.status(400).json({ success: false, error: 'Mật khẩu tối thiểu 6 ký tự' });
  const users = await loadUsers();
  const u = users.find((x) => x.id === id);
  if (!u) return res.status(404).json({ success: false, error: 'Không tìm thấy người dùng' });
  u.passwordHash = await bcrypt.hash(String(password), config.bcryptRounds);
  await saveUsers(users);
  await clearTokensForUser(id); // mat khau da doi -> link dat lai cu vo hieu
  log('system', `Admin ${req.session.user.username} đặt lại mật khẩu cho ${u.username}`, 'info');
  res.json({ success: true });
});

// DELETE /users/:id
router.delete('/:id', async (req, res) => {
  const { id } = req.params;
  if (id === ENV_ADMIN_ID) return res.status(400).json({ success: false, error: 'Không thể xóa tài khoản env-admin' });
  if (id === req.session.user.id) return res.status(400).json({ success: false, error: 'Không thể tự xóa chính mình' });
  const users = await loadUsers();
  const idx = users.findIndex((x) => x.id === id);
  if (idx === -1) return res.status(404).json({ success: false, error: 'Không tìm thấy người dùng' });
  const [removed] = users.splice(idx, 1);
  await saveUsers(users);
  await clearTokensForUser(id);
  log('system', `Admin ${req.session.user.username} xóa người dùng ${removed.username}`, 'info');
  res.json({ success: true });
});

export default router;
