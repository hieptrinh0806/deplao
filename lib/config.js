// lib/config.js — Nap & kiem tra bien moi truong. Fail-fast neu thieu secret.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const COOKIES_DIR = path.join(ROOT_DIR, 'cookies');
export const DATA_DIR = path.join(ROOT_DIR, 'zalo_data');
export const TMP_DIR = process.env.TMP_UPLOAD_DIR || path.join(ROOT_DIR, 'tmp');

// Bien BAT BUOC — app khong khoi dong neu thieu.
const REQUIRED = ['SESSION_SECRET'];

export function assertEnv() {
  const missing = REQUIRED.filter((k) => !process.env[k] || !String(process.env[k]).trim());
  if (missing.length) {
    // Khong in gia tri, chi in ten bien.
    console.error(`[FATAL] Thiếu biến môi trường bắt buộc: ${missing.join(', ')}`);
    console.error('Xem env.example để biết cách cấu hình.');
    process.exit(1);
  }
  if (String(process.env.SESSION_SECRET).length < 16) {
    console.error('[FATAL] SESSION_SECRET quá ngắn (tối thiểu 16 ký tự). Sinh bằng: openssl rand -hex 32');
    process.exit(1);
  }
}

export const config = {
  port: parseInt(process.env.PORT || '3000', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  isProd: (process.env.NODE_ENV || 'development') === 'production',
  trustProxy: process.env.TRUST_PROXY === '1',
  sessionSecret: process.env.SESSION_SECRET,
  adminUsername: process.env.ADMIN_USERNAME || '',
  adminPassword: process.env.ADMIN_PASSWORD || '',
  apiKey: process.env.API_KEY || '',
  bcryptRounds: parseInt(process.env.BCRYPT_ROUNDS || '12', 10),
  maxUploadBytes: parseInt(process.env.MAX_UPLOAD_BYTES || String(25 * 1024 * 1024), 10),
  taskPullIntervalMs: parseInt(process.env.TASK_PULL_INTERVAL_MS || '15000', 10),
  allowHttpWebhook: process.env.ALLOW_HTTP_WEBHOOK === '1',
  allowPrivateProxy: process.env.ALLOW_PRIVATE_PROXY === '1',
  maxAccountsPerProxy: Math.max(1, parseInt(process.env.MAX_ACCOUNTS_PER_PROXY || '3', 10) || 3),

  // ---- SMTP (quen mat khau). Thieu SMTP_HOST -> tinh nang tu tat, khong lam sap app. ----
  smtp: {
    host: process.env.SMTP_HOST || '',
    port: parseInt(process.env.SMTP_PORT || '587', 10),
    // secure=true cho cong 465 (SMTPS); 587/25 dung STARTTLS -> secure=false.
    secure: process.env.SMTP_SECURE === '1' || parseInt(process.env.SMTP_PORT || '587', 10) === 465,
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.SMTP_FROM || process.env.SMTP_USER || '',
  },
  // URL goc de dung link dat lai mat khau trong email (VD https://tool.example.com).
  appUrl: (process.env.APP_URL || '').replace(/\/+$/, ''),
  // Thoi han link dat lai mat khau (phut).
  resetTokenTtlMin: Math.max(5, parseInt(process.env.RESET_TOKEN_TTL_MIN || '30', 10) || 30),
};

// Tinh nang quen mat khau chi bat khi da cau hinh SMTP_HOST + APP_URL.
export const mailEnabled = () => Boolean(config.smtp.host && config.appUrl);
