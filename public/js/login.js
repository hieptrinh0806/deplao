// login.js — tach khoi login.html de tuan thu CSP script-src 'self'.
const msg = document.getElementById('msg');

function show(text, ok = false) {
  msg.textContent = text;
  msg.className = `msg ${ok ? 'ok' : 'error'}`;
}

async function post(url, data) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(data),
  });
  const ct = r.headers.get('content-type') || '';
  if (!ct.includes('application/json')) throw new Error(`Máy chủ trả về phản hồi không hợp lệ (HTTP ${r.status})`);
  return r.json();
}

// Vo hieu nut trong luc goi API de tranh bam trung.
async function submit(form, fn) {
  const btn = form.querySelector('button');
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = 'Đang xử lý...';
  try { await fn(); }
  catch (err) { show(err.message); }
  finally { btn.disabled = false; btn.textContent = old; }
}

document.getElementById('loginForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  submit(e.target, async () => {
    const r = await post('/auth/login', { username: f.get('username').trim(), password: f.get('password') });
    if (r.success) location.href = '/admin.html';
    else show(r.error || 'Đăng nhập thất bại');
  });
});

document.getElementById('registerForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  submit(e.target, async () => {
    const r = await post('/auth/register', {
      username: f.get('username').trim(),
      email: (f.get('email') || '').trim(),
      password: f.get('password'),
    });
    if (r.success) { show(r.message || 'Đăng ký thành công, vui lòng chờ quản trị viên duyệt.', true); e.target.reset(); }
    else show(r.error || 'Đăng ký thất bại');
  });
});

// ---- Quen mat khau ----
// Chi hien khi may chu da cau hinh SMTP + APP_URL; khong thi giau di de khong
// dan nguoi dung vao duong cut.
document.getElementById('forgotLink').addEventListener('click', (e) => {
  e.preventDefault();
  const box = document.getElementById('forgotBox');
  box.open = true;
  box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  document.getElementById('fgEmail').focus();
});

document.getElementById('forgotForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  submit(e.target, async () => {
    const r = await post('/auth/forgot-password', { email: f.get('email').trim() });
    if (r.success) { show(r.message, true); e.target.reset(); }
    else show(r.error || 'Không gửi được yêu cầu');
  });
});

(async function initCapabilities() {
  try {
    const r = await fetch('/auth/capabilities', { headers: { accept: 'application/json' } }).then((x) => x.json());
    if (r.passwordReset) {
      document.getElementById('forgotWrap').hidden = false;
      document.getElementById('forgotBox').hidden = false;
      // Co gui email -> email tro thanh duong khoi phuc, nen khuyen khich nhap.
      document.getElementById('emailReq').textContent = '(nên nhập để tự đặt lại mật khẩu)';
    }
  } catch { /* khong chan dang nhap neu goi that bai */ }
}());
