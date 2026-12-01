// reset-password.js — Dat lai mat khau tu link email. Tach khoi HTML de tuan thu CSP.
const msg = document.getElementById('msg');
const token = new URLSearchParams(location.search).get('token') || '';

function show(text, ok = false) {
  msg.textContent = text;
  msg.className = `msg ${ok ? 'ok' : 'error'}`;
}

async function api(url, opt = {}) {
  const r = await fetch(url, {
    ...opt,
    headers: { accept: 'application/json', ...(opt.body ? { 'content-type': 'application/json' } : {}), ...(opt.headers || {}) },
  });
  const ct = r.headers.get('content-type') || '';
  if (!ct.includes('application/json')) throw new Error(`Máy chủ trả về phản hồi không hợp lệ (HTTP ${r.status})`);
  return r.json();
}

function showInvalid(text) {
  document.getElementById('checking').hidden = true;
  document.getElementById('resetForm').hidden = true;
  const box = document.getElementById('invalid');
  box.hidden = false;
  if (text) document.getElementById('invalidMsg').textContent = text;
}

// Buoc 1: kiem tra token con hieu luc truoc khi hien form.
async function check() {
  if (!token) { showInvalid('Liên kết thiếu mã xác thực.'); return; }
  try {
    const r = await api(`/auth/reset-password?token=${encodeURIComponent(token)}`);
    if (!r.success) { showInvalid(r.error); return; }
    document.getElementById('checking').hidden = true;
    document.getElementById('resetUser').textContent = r.username;
    document.getElementById('resetForm').hidden = false;
    document.getElementById('newPw').focus();
  } catch (err) {
    showInvalid(err.message);
  }
}

// Buoc 2: gui mat khau moi.
document.getElementById('resetForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const next = f.get('newPassword');
  if (next !== f.get('confirmPassword')) { show('Mật khẩu nhập lại không khớp.'); return; }

  const btn = e.target.querySelector('button');
  btn.disabled = true; btn.textContent = 'Đang xử lý...';
  try {
    const r = await api('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ token, newPassword: next }),
    });
    if (r.success) {
      document.getElementById('resetForm').hidden = true;
      show(`${r.message} Đang chuyển tới trang đăng nhập...`, true);
      setTimeout(() => { location.href = '/login.html'; }, 2500);
    } else show(r.error || 'Đặt lại mật khẩu thất bại');
  } catch (err) {
    show(err.message);
  } finally {
    btn.disabled = false; btn.textContent = 'Đặt mật khẩu mới';
  }
});

check();
