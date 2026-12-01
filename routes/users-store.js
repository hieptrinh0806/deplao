// routes/users-store.js — Doc/ghi zalo_data/users.json + env super-admin.
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { v4 as uuidv4 } from 'uuid';
import { DATA_DIR, config } from '../lib/config.js';
import { readJson, writeJsonAtomic } from '../lib/jsonStore.js';

const USERS_FILE = path.join(DATA_DIR, 'users.json');
const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,32}$/;
// Kiem tra email o muc co ban (khong bat moi RFC): co @, co ten mien, khong khoang trang.
const EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

// Id ao co dinh cho env super-admin — KHONG nam trong users.json.
export const ENV_ADMIN_ID = '_env_admin';

export async function loadUsers() {
  const users = await readJson(USERS_FILE, []);
  return Array.isArray(users) ? users : [];
}

export async function saveUsers(users) {
  await writeJsonAtomic(USERS_FILE, users);
}

// Tra ve user env-admin (id ao) neu env co cau hinh. Password hash tinh 1 lan, giu trong RAM.
let envAdminCache;
export function getEnvAdmin() {
  if (envAdminCache !== undefined) return envAdminCache;
  if (config.adminUsername && config.adminPassword) {
    envAdminCache = {
      id: ENV_ADMIN_ID,
      username: config.adminUsername,
      passwordHash: bcrypt.hashSync(config.adminPassword, config.bcryptRounds),
      role: 'admin',
      modules: null, // thay tat ca
      status: 'approved',
      createdAt: null,
      isEnvAdmin: true,
    };
  } else {
    envAdminCache = null;
  }
  return envAdminCache;
}

export async function findByUsername(username) {
  const env = getEnvAdmin();
  if (env && env.username === username) return env;
  const users = await loadUsers();
  return users.find((u) => u.username === username) || null;
}

export async function findById(id) {
  if (id === ENV_ADMIN_ID) return getEnvAdmin();
  const users = await loadUsers();
  return users.find((u) => u.id === id) || null;
}

// Tao user moi (dang ky) -> status pending, can admin duyet.
export async function createUser({ username, password, email = '', role = 'user', status = 'pending', modules = null }) {
  if (!USERNAME_RE.test(String(username || ''))) throw new Error('Tên đăng nhập không hợp lệ (3-32 ký tự a-z0-9_.-)');
  if (!password || String(password).length < 6) throw new Error('Mật khẩu tối thiểu 6 ký tự');
  const mail = normalizeEmail(email);
  if (email && !mail) throw new Error('Địa chỉ email không hợp lệ');
  const users = await loadUsers();
  if (users.some((u) => u.username === username) || (getEnvAdmin() && getEnvAdmin().username === username)) {
    throw new Error('Tên đăng nhập đã tồn tại');
  }
  if (mail && users.some((u) => normalizeEmail(u.email) === mail)) {
    throw new Error('Email này đã được dùng cho tài khoản khác');
  }
  const user = {
    id: uuidv4(),
    username,
    email: mail,
    passwordHash: await bcrypt.hash(String(password), config.bcryptRounds),
    role: role === 'admin' ? 'admin' : 'user',
    modules: modules === undefined ? null : modules,
    status: status === 'approved' ? 'approved' : 'pending',
    createdAt: new Date().toISOString(),
  };
  users.push(user);
  await saveUsers(users);
  return sanitize(user);
}

// Chuan hoa email: trim + lowercase. Tra '' neu rong/khong hop le.
export function normalizeEmail(email) {
  const s = String(email || '').trim().toLowerCase();
  if (!s) return '';
  return EMAIL_RE.test(s) ? s : '';
}

// Tim user theo email (dung cho luong quen mat khau).
export async function findByEmail(email) {
  const mail = normalizeEmail(email);
  if (!mail) return null;
  const users = await loadUsers();
  return users.find((u) => normalizeEmail(u.email) === mail) || null;
}

// Cap nhat email cho user (tu sua trong ho so hoac admin sua).
export async function setEmail(id, email) {
  const mail = normalizeEmail(email);
  if (email && !mail) throw new Error('Địa chỉ email không hợp lệ');
  const users = await loadUsers();
  const u = users.find((x) => x.id === id);
  if (!u) throw new Error('Không tìm thấy người dùng');
  if (mail && users.some((x) => x.id !== id && normalizeEmail(x.email) === mail)) {
    throw new Error('Email này đã được dùng cho tài khoản khác');
  }
  u.email = mail;
  await saveUsers(users);
  return sanitize(u);
}

// Dat mat khau moi cho user trong store (dung cho tu-doi va admin-reset).
export async function setPassword(id, password) {
  if (!password || String(password).length < 6) throw new Error('Mật khẩu tối thiểu 6 ký tự');
  const users = await loadUsers();
  const u = users.find((x) => x.id === id);
  if (!u) throw new Error('Không tìm thấy người dùng');
  u.passwordHash = await bcrypt.hash(String(password), config.bcryptRounds);
  await saveUsers(users);
  return sanitize(u);
}

export async function verifyPassword(user, password) {
  if (!user || !user.passwordHash) return false;
  return bcrypt.compare(String(password), user.passwordHash);
}

// Loai bo passwordHash truoc khi tra ra ngoai.
export function sanitize(user) {
  if (!user) return null;
  const { passwordHash, isEnvAdmin, ...safe } = user;
  return safe;
}
