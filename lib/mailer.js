// lib/mailer.js — Gui email qua SMTP (nodemailer). FILE DUY NHAT import 'nodemailer'.
// Thieu cau hinh SMTP -> mailEnabled()=false, cac route goi den se bao loi ro rang
// thay vi crash. Khong log dia chi email day du (PII) va tuyet doi khong log SMTP_PASS.
import nodemailer from 'nodemailer';
import { config, mailEnabled } from './config.js';
import { log } from './logStore.js';

let transporter;

function getTransporter() {
  if (transporter) return transporter;
  const { host, port, secure, user, pass } = config.smtp;
  transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: user ? { user, pass } : undefined,
    // Han che treo request khi SMTP khong phan hoi.
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
  });
  return transporter;
}

// Che dia chi email khi ghi log: nguyen***@domain.com
export function maskEmail(email) {
  const s = String(email || '');
  const at = s.indexOf('@');
  if (at < 1) return '***';
  const name = s.slice(0, at);
  const keep = name.slice(0, Math.min(3, name.length));
  return `${keep}***${s.slice(at)}`;
}

// Kiem tra ket noi SMTP (dung cho nut "Gui thu kiem tra" cua admin).
export async function verifySmtp() {
  if (!mailEnabled()) throw new Error('Chưa cấu hình SMTP_HOST / APP_URL trên máy chủ');
  await getTransporter().verify();
  return true;
}

export async function sendMail({ to, subject, text, html }) {
  if (!mailEnabled()) throw new Error('Chưa cấu hình SMTP trên máy chủ');
  const info = await getTransporter().sendMail({
    from: config.smtp.from || config.smtp.user,
    to, subject, text, html,
  });
  log('system', `Đã gửi email "${subject}" tới ${maskEmail(to)}`, 'info');
  return info;
}

// ---- Mau email: dat lai mat khau ----
export function resetPasswordMail({ username, link, ttlMin }) {
  const subject = 'Đặt lại mật khẩu — Zalo Tool 360';
  const text = [
    `Xin chào ${username},`,
    '',
    'Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản của bạn.',
    `Mở liên kết sau để đặt mật khẩu mới (có hiệu lực trong ${ttlMin} phút):`,
    '',
    link,
    '',
    'Nếu bạn không yêu cầu việc này, hãy bỏ qua email — mật khẩu hiện tại vẫn giữ nguyên.',
    '',
    'Zalo Tool 360',
  ].join('\n');

  const html = `<div style="font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;max-width:520px;margin:0 auto;color:#1c1e21">
  <h2 style="color:#0068ff;margin:0 0 16px">Đặt lại mật khẩu</h2>
  <p>Xin chào <b>${escapeHtml(username)}</b>,</p>
  <p>Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản của bạn. Bấm nút bên dưới để đặt mật khẩu mới:</p>
  <p style="margin:24px 0">
    <a href="${escapeHtml(link)}" style="background:#0068ff;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;display:inline-block;font-weight:600">Đặt mật khẩu mới</a>
  </p>
  <p style="color:#65676b;font-size:13px">Liên kết có hiệu lực trong <b>${ttlMin} phút</b> và chỉ dùng được một lần.</p>
  <p style="color:#65676b;font-size:13px">Nếu nút không bấm được, sao chép liên kết này vào trình duyệt:<br />
    <span style="word-break:break-all;color:#0068ff">${escapeHtml(link)}</span></p>
  <hr style="border:none;border-top:1px solid #dfe3e8;margin:22px 0" />
  <p style="color:#65676b;font-size:12px">Nếu bạn không yêu cầu việc này, hãy bỏ qua email — mật khẩu hiện tại vẫn giữ nguyên.</p>
</div>`;

  return { subject, text, html };
}

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
