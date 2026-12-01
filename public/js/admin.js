// admin.js — Logic giao dien quan tri. Tach khoi HTML de tuan thu CSP script-src 'self'.
// Cau truc: dieu huong trang (sidebar) -> nap du lieu theo trang -> goi API.
// Phan quyen hien thi: khop voi canSeeModule/requireModule phia server; server van la
// noi chan that su, UI chi an bot cho gon.

let me = null;
let ws = null;
let logTimer = null;
let accountsCache = [];
let friendsCache = [];
let mailEnabled = false; // may chu co cau hinh SMTP khong (quyet dinh hien goi y email)

// Cac module tinh nang co the cap cho user (khop 'message'|'friends'|'groups' o server).
const MODULES = [
  { key: 'message', label: 'Tin nhắn' },
  { key: 'friends', label: 'Bạn bè' },
  { key: 'groups', label: 'Nhóm' },
];

// ---------------------------------------------------------------- tien ich
async function j(url, opt = {}) {
  // Luon gui Accept: application/json de server tra JSON thay vi redirect/trang HTML.
  const r = await fetch(url, { ...opt, headers: { accept: 'application/json', ...(opt.headers || {}) } });
  if (r.status === 401) { location.href = '/login.html'; return {}; }
  const ct = r.headers.get('content-type') || '';
  if (!ct.includes('application/json')) throw new Error(`Máy chủ trả về phản hồi không hợp lệ (HTTP ${r.status})`);
  return r.json();
}

const send = (method) => (url, body) =>
  j(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
const post = send('POST');
const patch = send('PATCH');
const del = send('DELETE');

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

// Thong bao goc man hinh (thay cho alert de khong chan thao tac).
function toast(message, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = message;
  document.getElementById('toast').appendChild(el);
  setTimeout(() => el.remove(), kind === 'error' ? 7000 : 4000);
}

// Vo hieu nut submit trong luc goi API (tranh double-click gui trung).
async function withBusy(form, fn) {
  const btn = form.querySelector('button[type=submit], button:not([type])');
  const old = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = 'Đang xử lý...'; }
  try { await fn(); }
  catch (err) { toast(err.message, 'error'); }
  finally { if (btn) { btn.disabled = false; btn.textContent = old; } }
}

function canSee(mod) {
  if (!me) return false;
  if (me.role === 'admin' || me.modules == null) return true;
  return Array.isArray(me.modules) && me.modules.includes(mod);
}

// ownId dang chon o trang hien tai (moi trang co o chon rieng, dong bo cung nhau).
function selectedAccount(page) {
  const sel = document.getElementById(`accSelect-${page}`);
  const v = sel ? sel.value : '';
  if (!v) toast('Chưa có tài khoản Zalo nào. Hãy vào mục "Tài khoản Zalo" để thêm.', 'error');
  return v;
}

// ---------------------------------------------------------------- dieu huong
const PAGE_LOADERS = {
  accounts: refreshAccounts,
  api: loadApiPage,
  webhooks: loadWebhooksPage,
  chats: loadChats,
  users: refreshUsers,
  proxies: refreshProxies,
  profile: renderProfile,
  logs: refreshLogs,
};

function showPage(name) {
  if (name === 'integrations') name = 'api';
  // Trang khong ton tai (bi go vi thieu quyen, hoac hash bia dat) -> ve trang mac dinh.
  if (!document.getElementById(`page-${name}`)) name = 'accounts';
  document.querySelectorAll('.page').forEach((p) => p.classList.toggle('active', p.id === `page-${name}`));
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.page === name));
  location.hash = name;
  const load = PAGE_LOADERS[name];
  if (load) load().catch((e) => toast(e.message, 'error'));
}

document.querySelectorAll('.nav-item').forEach((b) => { b.onclick = () => showPage(b.dataset.page); });

// Nut back/forward cua trinh duyet -> doi trang theo hash.
window.addEventListener('hashchange', () => {
  const name = location.hash.replace('#', '') || 'accounts';
  const current = document.querySelector('.page.active')?.id.replace('page-', '');
  if (name !== current) showPage(name);
});

// ---------------------------------------------------------------- khoi tao
async function init() {
  const r = await j('/api/auth/me');
  if (!r.success) { location.href = '/login.html'; return; }
  me = r.user;

  document.getElementById('meName').textContent = me.username;
  document.getElementById('meRole').textContent = me.role === 'admin' ? 'Quản trị viên' : 'Người dùng';

  // An muc chi danh cho admin.
  if (me.role !== 'admin') document.querySelectorAll('[data-admin]').forEach((el) => el.remove());
  // An muc tinh nang chua duoc cap quyen.
  document.querySelectorAll('.nav-item[data-module]').forEach((b) => {
    if (!canSee(b.dataset.module)) {
      b.remove();
      document.getElementById(`page-${b.dataset.page}`)?.remove();
    }
  });

  document.getElementById('accountsScope').textContent = me.role === 'admin'
    ? 'Quản trị viên thấy toàn bộ tài khoản Zalo trên hệ thống.'
    : 'Bạn chỉ thấy các tài khoản Zalo do chính mình thêm.';

  // Co bat gui email khong -> quyet dinh cach nhac ve email khoi phuc.
  try {
    const cap = await j('/auth/capabilities');
    mailEnabled = !!cap.passwordReset;
  } catch { mailEnabled = false; }
  const cuHint = document.getElementById('createUserMailHint');
  if (cuHint) {
    cuHint.textContent = mailEnabled
      ? 'Nên nhập email: người dùng sẽ tự đặt lại được mật khẩu khi quên, bạn không phải đặt lại thủ công.'
      : 'Máy chủ chưa cấu hình SMTP — chức năng quên mật khẩu đang tắt, mật khẩu quên phải do admin đặt lại thủ công.';
  }

  await connectWs();
  await refreshAccounts();

  // Mo lai trang theo hash (F5 giu nguyen vi tri), mac dinh la Tai khoan Zalo.
  const wanted = location.hash.replace('#', '') === 'integrations' ? 'api' : location.hash.replace('#', '');
  const exists = wanted && document.getElementById(`page-${wanted}`);
  showPage(exists ? wanted : 'accounts');

  startLogTimer();
}

// ---------------------------------------------------------------- WebSocket
async function connectWs() {
  const t = await j('/ws-ticket', { method: 'POST' });
  if (!t.ticket) return;
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss://' : 'ws://'}${location.host}/ws?ticket=${t.ticket}`);
  ws.onmessage = (e) => {
    const d = JSON.parse(e.data);
    if (d.event === 'zalo_event') handleZalo(d);
  };
  // Mat ket noi WS -> tu noi lai (ticket dung 1 lan nen phai xin ticket moi).
  ws.onclose = () => { setTimeout(() => connectWs().catch(() => {}), 5000); };
}

function handleZalo(d) {
  if (d.type === 'message_received') { handleChatMessage(d); return; }
  const box = document.getElementById('qrBox');
  const st = document.getElementById('qrState');
  const img = document.getElementById('qrImg');
  const cancel = document.getElementById('cancelQr');

  if (d.type === 'qr_generated') {
    box.hidden = false; cancel.hidden = false;
    st.textContent = 'Quét mã QR bằng ứng dụng Zalo trên điện thoại';
    img.hidden = false; img.src = d.payload.qrDataUrl;
  } else if (d.type === 'qr_scanned') {
    st.textContent = 'Đã quét — vui lòng xác nhận trên điện thoại';
  } else if (d.type === 'qr_expired') {
    st.textContent = 'Mã QR đã hết hạn. Bấm "Tạo mã QR đăng nhập" để thử lại.';
    img.hidden = true;
  } else if (d.type === 'connected') {
    box.hidden = true; cancel.hidden = true; img.hidden = true;
    toast('Đã kết nối tài khoản Zalo thành công.', 'ok');
    refreshAccounts();
    if (me.role === 'admin') refreshProxies();
  } else if (d.type === 'disconnected') {
    refreshAccounts();
  } else if (d.type === 'error') {
    st.textContent = `Lỗi: ${d.payload?.message || 'Không xác định'}`;
    img.hidden = true;
    toast(d.payload?.message || 'Lỗi kết nối Zalo', 'error');
  }
}

// ---------------------------------------------------------------- tai khoan Zalo
const STATE_BADGE = {
  connected: ['ok', 'Đang kết nối'],
  connecting: ['warn', 'Đang kết nối...'],
  qr_pending: ['warn', 'Chờ quét QR'],
  qr_scanned: ['warn', 'Chờ xác nhận'],
  disconnected: ['err', 'Mất kết nối'],
  suspended: ['err', 'Tạm dừng'],
};

async function refreshAccounts() {
  const r = await j('/accounts');
  accountsCache = r.accounts || [];

  const body = document.getElementById('accountsBody');
  body.innerHTML = accountsCache.map((a) => {
    const [cls, text] = STATE_BADGE[a.state] || ['mute', a.state || '—'];
    return `<tr>
      <td><b>${esc(a.displayName || a.ownId)}</b><br /><code>${esc(a.ownId)}</code></td>
      <td><span class="badge ${cls}">${esc(text)}</span></td>
      <td>${a.proxy ? `<code>${esc(a.proxy)}</code>` : '<span class="badge mute">Không dùng</span>'}</td>
      <td><div class="cell-actions">
        <button type="button" class="secondary small" data-reconnect="${esc(a.ownId)}">Kết nối lại</button>
        <button type="button" class="danger small" data-remove="${esc(a.ownId)}">Xóa</button>
      </div></td>
    </tr>`;
  }).join('') || '<tr><td colspan="4" class="empty">Chưa có tài khoản Zalo nào. Bấm "Tạo mã QR đăng nhập" ở trên để thêm.</td></tr>';

  body.querySelectorAll('[data-reconnect]').forEach((b) => {
    b.onclick = async () => {
      b.disabled = true;
      const r2 = await post(`/accounts/${b.dataset.reconnect}/reconnect`);
      toast(r2.success ? 'Đang kết nối lại...' : (r2.error || 'Kết nối lại thất bại'), r2.success ? 'ok' : 'error');
      refreshAccounts();
    };
  });
  body.querySelectorAll('[data-remove]').forEach((b) => {
    b.onclick = async () => {
      if (!confirm('Xóa tài khoản Zalo này khỏi hệ thống? Cookie đăng nhập sẽ bị xóa, cần quét QR lại nếu muốn dùng tiếp.')) return;
      const r2 = await del(`/accounts/${b.dataset.remove}`);
      toast(r2.success ? 'Đã xóa tài khoản.' : (r2.error || 'Xóa thất bại'), r2.success ? 'ok' : 'error');
      refreshAccounts();
      if (me.role === 'admin') refreshProxies();
    };
  });

  syncAccountSelects();
}

// Dong bo tat ca o chon tai khoan tren cac trang tinh nang.
function syncAccountSelects() {
  document.querySelectorAll('[data-acc-select]').forEach((sel) => {
    const prev = sel.value;
    sel.innerHTML = accountsCache.map((a) =>
      `<option value="${esc(a.ownId)}">${esc(a.displayName || a.ownId)} — ${esc(a.ownId)}</option>`).join('');
    if (prev && accountsCache.some((a) => a.ownId === prev)) sel.value = prev;
    if (sel.id === 'accSelect-chats' && prev !== sel.value && document.getElementById('page-chats')?.classList.contains('active')) {
      loadChats().catch((err) => toast(err.message, 'error'));
    }
  });
}

document.getElementById('addAccount').onclick = async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  const box = document.getElementById('qrBox');
  const st = document.getElementById('qrState');
  box.hidden = false;
  document.getElementById('qrImg').hidden = true;
  st.textContent = 'Đang tạo mã QR...';
  try {
    const r = await post('/accounts/login');
    if (r.success === false) {
      st.textContent = `Lỗi: ${r.error || 'Không thể bắt đầu đăng nhập'}`;
      toast(r.error || 'Không thể bắt đầu đăng nhập', 'error');
    } else if (me.role === 'admin') refreshProxies();
  } catch (err) {
    st.textContent = `Lỗi: ${err.message}`;
    toast(err.message, 'error');
  } finally { btn.disabled = false; }
};

document.getElementById('cancelQr').onclick = () => {
  document.getElementById('qrBox').hidden = true;
  document.getElementById('cancelQr').hidden = true;
};

// ---------------------------------------------------------------- hoi thoai
let chatOwnId = '';
let chatThreads = [];
let chatCurrent = null;
let chatMessages = [];
let chatVersion = 0;
let chatEventVersion = 0;
let chatLoading = false;
let chatProfiles = {};
let chatTypingTs = 0;
let chatInfoTimer = null;
const chatPending = new Map();

function chatKey(t) { return `${t.type}_${t.threadId}`; }
function chatUrl(ownId, t) { return `/accounts/${encodeURIComponent(ownId)}/threads/${t.type}/${encodeURIComponent(t.threadId)}`; }
function chatWebUrl(value) { return typeof value === 'string' && /^https?:\/\//i.test(value) ? value : ''; }
function chatAvatar(id, name, url) {
  let hash = 0;
  for (const c of String(id)) hash = (hash * 31 + c.charCodeAt(0)) | 0;
  const src = chatWebUrl(url);
  return `<span class="chat-avatar" style="background:hsl(${Math.abs(hash) % 360} 48% 48%)"><span>${esc(Array.from(name || String(id))[0] || '?')}</span>${src ? `<img src="${esc(src)}" alt="" referrerpolicy="no-referrer">` : ''}</span>`;
}
function chatImages(box) {
  const scroll = document.getElementById('chatScroll');
  box.querySelectorAll('img').forEach((img) => {
    const top = scroll.scrollTop; const near = chatNearBottom();
    img.onerror = () => { img.hidden = true; };
    img.onload = () => {
      if (box.id === 'chatMessages' && near && Math.abs(scroll.scrollTop - top) < 2) chatBottom();
    };
  });
}
function chatRelative(ts) {
  const age = Math.max(0, Date.now() - ts);
  if (age < 60000) return 'Vài giây';
  if (age < 3600000) return `${Math.floor(age / 60000)} phút`;
  if (age < 86400000 && new Date(ts).toDateString() === new Date().toDateString()) return `${Math.floor(age / 3600000)} giờ`;
  const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1);
  return new Date(ts).toDateString() === yesterday.toDateString() ? 'Hôm qua' : new Date(ts).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });
}
function renderChatThreads() {
  const box = document.getElementById('chatThreads');
  if (!box) return;
  const q = document.getElementById('chatSearch').value.trim().toLowerCase();
  box.innerHTML = [...chatThreads].sort((a, b) => b.lastTs - a.lastTs)
    .filter((t) => `${t.name} ${t.threadId}`.toLowerCase().includes(q)).map((t) => {
      const sender = t.lastFromName || chatProfiles[t.lastFromId]?.name || t.lastFromId;
      const prefix = t.lastIsSelf ? 'Bạn: ' : t.type === 'group' && sender ? `${sender}: ` : '';
      return `<button type="button" class="chat-thread ${t.unread ? 'unread' : ''} ${chatCurrent && chatKey(t) === chatKey(chatCurrent) ? 'selected' : ''}" data-thread="${esc(chatKey(t))}">
        ${chatAvatar(t.threadId, t.name, t.avatar)}<span class="chat-thread-info"><span class="chat-thread-top"><b>${t.type === 'group' ? '<span class="chat-group">Nhóm</span> ' : ''}${esc(t.name || t.threadId)}</b><small>${esc(chatRelative(t.lastTs))}</small></span>
        <span class="chat-preview">${esc(prefix + (t.lastText || ''))}</span></span>${t.unread ? `<span class="chat-unread">${t.unread > 5 ? '5+' : esc(t.unread)}</span>` : ''}</button>`;
    }).join('') || '<p class="empty">Chưa có hội thoại phù hợp.</p>';
  chatImages(box);
  box.querySelectorAll('[data-thread]').forEach((b) => {
    b.onclick = () => openChat(chatThreads.find((t) => chatKey(t) === b.dataset.thread)).catch((err) => toast(err.message, 'error'));
  });
}
function chatLinkify(text) {
  return String(text || '').split(/(https?:\/\/[^\s<>"']+)/gi).map((part) => chatWebUrl(part) ? `<a href="${esc(part)}" target="_blank" rel="noopener noreferrer">${esc(part)}</a>` : esc(part)).join('');
}
function chatStamp(ts) {
  const d = new Date(ts); const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1);
  const day = d.toDateString() === new Date().toDateString() ? 'Hôm nay' : d.toDateString() === yesterday.toDateString() ? 'Hôm qua' : d.toLocaleDateString('vi-VN');
  return `${d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })} ${day}`;
}
function chatNearBottom() {
  const box = document.getElementById('chatScroll');
  return box.scrollHeight - box.scrollTop - box.clientHeight < 120;
}
function chatBottom() {
  const box = document.getElementById('chatScroll'); box.scrollTop = box.scrollHeight;
  document.getElementById('chatNew').hidden = true;
}
// Bieu tuong + mau theo duoi tep (giong Zalo: Excel xanh la, Word xanh duong, PDF do...).
const CHAT_FILE_KINDS = [
  [/^(xlsx?|csv|ods)$/, 'XLS', '#1d8f4e'], [/^(docx?|odt|rtf)$/, 'DOC', '#2b6fd6'], [/^pdf$/, 'PDF', '#d93b30'],
  [/^(pptx?|odp|key)$/, 'PPT', '#e0662b'], [/^(zip|rar|7z|tar|gz|bz2)$/, 'ZIP', '#7c4dcc'],
  [/^(mp3|wav|m4a|aac|ogg|flac)$/, 'AUD', '#c2410c'], [/^(mp4|mov|avi|mkv|webm)$/, 'VID', '#9333ea'],
  [/^(png|jpe?g|gif|webp|bmp|svg|heic)$/, 'IMG', '#0891b2'], [/^(txt|md|log|json|xml)$/, 'TXT', '#64748b'],
];
function chatFileKind(ext) {
  const hit = CHAT_FILE_KINDS.find(([re]) => re.test(ext));
  return hit ? { label: hit[1], color: hit[2] } : { label: (ext || 'FILE').slice(0, 4).toUpperCase(), color: '#64748b' };
}
function chatSize(bytes) {
  if (!bytes) return '';
  const units = ['B', 'KB', 'MB', 'GB']; let n = bytes; let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n >= 10 || i === 0 ? Math.round(n) : n.toFixed(1)} ${units[i]}`;
}
function chatDuration(ms) {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
// Tra ve HTML dinh kem + co an dong text (khi text chi lap lai ten tep/nhan [Video]...).
function chatAttachment(m) {
  const a = m.attach || {};
  const href = chatWebUrl(a.href); const thumb = chatWebUrl(a.thumb);
  const link = (inner, cls, media = '') => `<a class="${cls}" href="${esc(href || thumb)}" target="_blank" rel="noopener noreferrer"${media ? ` data-media="${media}" data-thumb="${esc(thumb)}"` : ''}>${inner}</a>`;
  const placeholder = /^\[[^\]]+\]$/.test(m.text || '');
  if (m.msgType === 'share.file' && href) {
    const ext = a.ext || (a.title.match(/\.([a-z0-9]{1,10})$/i)?.[1] || '').toLowerCase();
    const kind = chatFileKind(ext);
    const meta = [chatSize(a.size), ext.toUpperCase()].filter(Boolean).join(' · ');
    return { hideText: true, html: link(`<span class="chat-file-icon" style="background:${kind.color}">${esc(kind.label)}</span><span class="chat-file-info"><b>${esc(a.title || 'Tệp đính kèm')}</b><small>${esc(meta || 'Tệp')}</small></span><span class="chat-file-dl" aria-label="Tải về">⤓</span>`, 'chat-file') };
  }
  if (m.msgType === 'chat.video.msg' && (href || thumb)) {
    const cover = thumb ? `<img src="${esc(thumb)}" alt="Video" referrerpolicy="no-referrer">` : '';
    return { hideText: placeholder, html: link(`${cover}<span class="chat-video-play">▶</span>${a.duration ? `<span class="chat-video-time">${esc(chatDuration(a.duration))}</span>` : ''}`, 'chat-video', 'video') };
  }
  const image = m.msgType === 'chat.photo' || /\.(png|jpe?g|gif|webp)(?:[?#]|$)/i.test(href);
  if (image && (href || thumb)) {
    return { hideText: placeholder, html: link(`<img class="chat-photo" src="${esc(thumb || href)}" alt="Ảnh đính kèm" referrerpolicy="no-referrer">`, 'chat-photo-link', 'image') };
  }
  if (m.msgType === 'chat.sticker') {
    return { hideText: true, html: thumb || href ? `<img class="chat-photo" src="${esc(thumb || href)}" alt="[Sticker]" referrerpolicy="no-referrer">` : '[Sticker]' };
  }
  if (href) return { hideText: placeholder, html: link(`↗ ${esc(a.title || 'Mở đính kèm')}`, 'chat-attachment') };
  return { hideText: false, html: '' };
}
// Xem anh/video trong modal thay vi mo tab moi. Tao DOM 1 lan bang JS.
let chatViewer = null;
function chatViewerEl() {
  if (chatViewer) return chatViewer;
  const el = document.createElement('div');
  el.className = 'chat-viewer'; el.hidden = true;
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Xem đính kèm');
  el.innerHTML = `<div class="chat-viewer-bar"><a class="chat-viewer-btn" data-act="download" target="_blank" rel="noopener noreferrer" download>⤓ Tải về</a><a class="chat-viewer-btn" data-act="open" target="_blank" rel="noopener noreferrer">↗ Mở tab mới</a><button type="button" class="chat-viewer-btn" data-act="close" aria-label="Đóng">✕</button></div><div class="chat-viewer-stage"></div>`;
  el.addEventListener('click', (e) => {
    if (e.target === el || e.target.classList.contains('chat-viewer-stage') || e.target.closest('[data-act="close"]')) closeChatViewer();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !el.hidden) closeChatViewer(); });
  document.body.appendChild(el);
  chatViewer = el;
  return el;
}
function openChatViewer(kind, url, thumb) {
  const el = chatViewerEl();
  const stage = el.querySelector('.chat-viewer-stage');
  stage.replaceChildren();
  el.querySelector('[data-act="download"]').href = url;
  el.querySelector('[data-act="open"]').href = url;
  if (kind === 'video') {
    const v = document.createElement('video');
    v.controls = true; v.autoplay = true; v.playsInline = true; v.src = url;
    if (thumb) v.poster = thumb;
    // CDN Zalo chan phat truc tiep -> bao loi, van con nut Tai ve / Mo tab moi.
    v.onerror = () => {
      const p = document.createElement('p'); p.className = 'chat-viewer-error';
      p.textContent = 'Không phát được video trong trình duyệt. Hãy dùng "Tải về" hoặc "Mở tab mới".';
      stage.replaceChildren(p);
    };
    stage.appendChild(v);
  } else {
    const img = document.createElement('img');
    img.alt = 'Ảnh đính kèm'; img.referrerPolicy = 'no-referrer'; img.src = url;
    // Anh goc loi -> lui ve thumbnail.
    img.onerror = () => { if (thumb && img.src !== thumb) img.src = thumb; };
    stage.appendChild(img);
  }
  el.hidden = false;
  document.body.classList.add('chat-viewer-open');
  el.querySelector('[data-act="close"]').focus();
}
function closeChatViewer() {
  if (!chatViewer) return;
  chatViewer.querySelector('video')?.pause();
  chatViewer.querySelector('.chat-viewer-stage').replaceChildren();
  chatViewer.hidden = true;
  document.body.classList.remove('chat-viewer-open');
}
function renderChatMessages() {
  const box = document.getElementById('chatMessages');
  const sameCluster = (a, b) => a && b && a.fromId === b.fromId && a.isSelf === b.isSelf && b.ts - a.ts <= 300000 && new Date(a.ts).toDateString() === new Date(b.ts).toDateString();
  const lastSelf = chatMessages.findLast((m) => m.isSelf);
  box.innerHTML = chatMessages.map((m, i) => {
    const first = !sameCluster(chatMessages[i - 1], m); const last = !sameCluster(m, chatMessages[i + 1]);
    const profile = chatProfiles[m.fromId] || {};
    const name = profile.name || m.fromName || (chatCurrent?.type === 'user' ? chatCurrent.name : '') || m.fromId;
    const stamp = i === 0 || m.ts - chatMessages[i - 1].ts > 900000 || new Date(m.ts).toDateString() !== new Date(chatMessages[i - 1].ts).toDateString();
    const { html: attachment, hideText } = chatAttachment(m);
    const status = m.status === 'sending' ? 'Đang gửi…' : m.status === 'error' ? 'Gửi lỗi — ' : 'Đã gửi';
    return `${stamp ? `<div class="chat-stamp"><span>${esc(chatStamp(m.ts))}</span></div>` : ''}<div class="chat-message ${m.isSelf ? 'self' : ''}">
      ${!m.isSelf ? first ? chatAvatar(m.fromId, name, profile.avatar || (chatCurrent?.type === 'user' ? chatCurrent.avatar : '')) : '<span class="chat-avatar-space"></span>' : ''}
      <div class="chat-message-body"><div class="chat-bubble">${first && chatCurrent?.type === 'group' && !m.isSelf ? `<b class="chat-from">${esc(name)}</b>` : ''}${hideText ? '' : `<div class="chat-text">${chatLinkify(m.text)}</div>`}${attachment}${last ? `<small>${esc(new Date(m.ts).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }))}</small>` : ''}</div>
      ${m.isSelf && (m === lastSelf || m.status) ? `<div class="chat-status ${m.status === 'error' ? 'error' : ''}">${status}${m.status === 'error' ? `<button type="button" data-retry="${esc(m.msgId)}">Thử lại</button>` : ''}</div>` : ''}</div></div>`;
  }).join('') || '<p class="empty">Chưa có tin nhắn.</p>';
  chatImages(box);
  box.querySelectorAll('[data-retry]').forEach((b) => { b.onclick = () => sendChat(chatMessages.find((m) => m.msgId === b.dataset.retry)); });
}
async function loadChats() {
  const version = ++chatVersion;
  chatOwnId = document.getElementById('accSelect-chats')?.value || '';
  const ownId = chatOwnId;
  chatCurrent = null; chatThreads = []; chatMessages = []; chatProfiles = {}; chatLoading = false;
  document.getElementById('chatsLayout')?.classList.remove('thread-open');
  document.getElementById('chatReply').hidden = true;
  document.getElementById('chatOlder').hidden = true;
  document.getElementById('chatNew').hidden = true;
  document.getElementById('chatHeader').textContent = 'Chọn một hội thoại để xem tin nhắn.';
  renderChatThreads(); renderChatMessages();
  if (!ownId) return;
  const eventVersion = chatEventVersion;
  const r = await j(`/accounts/${ownId}/threads`);
  if (version !== chatVersion) return;
  if (!r.success) throw new Error(r.error || 'Không tải được hội thoại');
  // Giu tin WS den trong luc request dang chay.
  const live = new Map(chatThreads.map((t) => [chatKey(t), t]));
  chatThreads = r.data || [];
  if (eventVersion !== chatEventVersion) {
    chatThreads = chatThreads.map((t) => live.get(chatKey(t)) || t);
    for (const [k, t] of live) if (!chatThreads.some((x) => chatKey(x) === k)) chatThreads.push(t);
  }
  renderChatThreads();
}
async function readChat(ownId, t) {
  const r = await post(`${chatUrl(ownId, t)}/read`);
  if (!r.success) throw new Error(r.error || 'Không đánh dấu được đã đọc');
}
async function openChat(t) {
  if (!t) return;
  const version = ++chatVersion; const ownId = chatOwnId;
  chatCurrent = t; chatMessages = [...(chatPending.get(`${ownId}_${chatKey(t)}`) || [])]; chatProfiles = {}; chatLoading = false;
  document.getElementById('chatNew').hidden = true;
  document.getElementById('chatText').placeholder = `Nhập tin nhắn tới ${t.name || t.threadId}`;
  document.getElementById('chatText').style.height = '';
  document.getElementById('chatText').value = '';
  document.getElementById('chatReply').hidden = false;
  document.getElementById('chatOlder').hidden = true;
  document.getElementById('chatsLayout').classList.add('thread-open');
  document.getElementById('chatHeader').innerHTML = `${chatAvatar(t.threadId, t.name, t.avatar)}<span>${esc(t.name || t.threadId)}<small>${t.type === 'group' ? 'Nhóm · ' : ''}${esc(t.threadId)}</small></span>`;
  chatImages(document.getElementById('chatHeader'));
  renderChatThreads(); renderChatMessages();
  if (t.type === 'group') await post(`${chatUrl(ownId, t)}/sync`).catch(() => {});
  if (version !== chatVersion) return;
  const r = await j(`${chatUrl(ownId, t)}/messages?limit=50`);
  if (version !== chatVersion) return;
  if (!r.success) throw new Error(r.error || 'Không tải được tin nhắn');
  Object.assign(chatProfiles, r.profiles || {});
  const live = chatMessages;
  chatMessages = r.data || [];
  mergeChatMessages(live);
  renderChatMessages();
  document.getElementById('chatOlder').hidden = (r.data || []).length < 50;
  const scroll = document.getElementById('chatScroll'); scroll.scrollTop = scroll.scrollHeight;
  await readChat(ownId, t);
  if (version === chatVersion) {
    const current = chatThreads.find((item) => chatKey(item) === chatKey(t));
    if (current) current.unread = 0;
    renderChatThreads();
  }
}
function mergeChatMessages(items) {
  for (const m of items) {
    const existing = chatMessages.find((x) => x.msgId === m.msgId || (x.isSelf && m.isSelf && x.text === m.text && Math.abs(x.ts - m.ts) <= 10000 && (x.msgId.startsWith('local_') || m.msgId.startsWith('local_'))));
    if (existing) { if (existing.msgId.startsWith('local_')) Object.assign(existing, m, { status: undefined }); }
    else chatMessages.push(m);
  }
  chatMessages.sort((a, b) => a.ts - b.ts);
}
// Chi cap nhat ten/avatar vao danh sach dang co, giu nguyen unread/tin cuoi phia client.
async function refreshChatThreadInfo() {
  const ownId = chatOwnId;
  const r = await j(`/accounts/${ownId}/threads`).catch(() => null);
  if (!r?.success || ownId !== chatOwnId) return;
  for (const t of r.data || []) {
    const local = chatThreads.find((x) => chatKey(x) === chatKey(t));
    if (!local) continue;
    if (t.name) local.name = t.name;
    if (t.avatar) local.avatar = t.avatar;
    if (chatCurrent && chatKey(chatCurrent) === chatKey(t) && (t.name !== chatCurrent.name || t.avatar !== chatCurrent.avatar)) {
      chatCurrent.name = local.name; chatCurrent.avatar = local.avatar;
      document.getElementById('chatHeader').innerHTML = `${chatAvatar(t.threadId, local.name, local.avatar)}<span>${esc(local.name || t.threadId)}<small>${t.type === 'group' ? 'Nhóm · ' : ''}${esc(t.threadId)}</small></span>`;
      chatImages(document.getElementById('chatHeader'));
      document.getElementById('chatText').placeholder = `Nhập tin nhắn tới ${local.name || t.threadId}`;
    }
  }
  renderChatThreads();
}
function handleChatMessage(d) {
  if (!document.getElementById('page-chats')?.classList.contains('active') || String(d.ownId) !== chatOwnId) return;
  const { thread, message } = d.payload || {};
  if (!thread || !message) return;
  chatEventVersion++;
  const index = chatThreads.findIndex((t) => chatKey(t) === chatKey(thread));
  const current = chatCurrent && chatKey(chatCurrent) === chatKey(thread);
  const next = { ...thread, avatar: thread.avatar || (index >= 0 ? chatThreads[index].avatar : ''), name: thread.name || (index >= 0 ? chatThreads[index].name : ''), unread: current ? 0 : thread.unread };
  if (index >= 0) chatThreads.splice(index, 1);
  chatThreads.unshift(next);
  // Hoi thoai moi den qua WS chua co ten/avatar -> nap lai danh sach (server tu bu tu Zalo).
  if (!next.name || !next.avatar) {
    clearTimeout(chatInfoTimer);
    chatInfoTimer = setTimeout(refreshChatThreadInfo, 1500);
  }
  if (current) {
    chatCurrent = next;
    const near = chatNearBottom();
    const scroll = document.getElementById('chatScroll'); const top = scroll.scrollTop;
    mergeChatMessages([message]); renderChatMessages();
    if (near) chatBottom(); else { scroll.scrollTop = top; document.getElementById('chatNew').hidden = false; }
    readChat(chatOwnId, next).catch((err) => toast(err.message, 'error'));
  }
  renderChatThreads();
}
const chatAccount = document.getElementById('accSelect-chats');
if (chatAccount) chatAccount.onchange = () => loadChats().catch((err) => toast(err.message, 'error'));
const chatSearch = document.getElementById('chatSearch');
if (chatSearch) chatSearch.oninput = renderChatThreads;
const chatBack = document.getElementById('chatBack');
if (chatBack) chatBack.onclick = () => {
  ++chatVersion; chatCurrent = null;
  document.getElementById('chatsLayout').classList.remove('thread-open');
  document.getElementById('chatReply').hidden = true;
  renderChatThreads();
};
const chatOlder = document.getElementById('chatOlder');
if (chatOlder) chatOlder.onclick = async () => {
  if (!chatCurrent || !chatMessages.length || chatLoading) return;
  const version = chatVersion; const ownId = chatOwnId; const t = chatCurrent;
  chatLoading = true; chatOlder.disabled = true;
  const scroll = document.getElementById('chatScroll'); const height = scroll.scrollHeight;
  try {
    const r = await j(`${chatUrl(ownId, t)}/messages?before=${chatMessages[0].ts}&limit=50`);
    if (version !== chatVersion) return;
    if (!r.success) throw new Error(r.error || 'Không tải được tin cũ');
    Object.assign(chatProfiles, r.profiles || {});
    mergeChatMessages(r.data || []); renderChatMessages();
    chatOlder.hidden = (r.data || []).length < 50;
    scroll.scrollTop += scroll.scrollHeight - height;
  } catch (err) { toast(err.message, 'error'); }
  finally { if (version === chatVersion) { chatLoading = false; chatOlder.disabled = false; } }
};
async function sendChat(m) {
  if (!m || !chatCurrent || m.status === 'sending') return;
  const ownId = chatOwnId; const t = chatCurrent; const version = chatVersion;
  m.status = 'sending'; renderChatMessages(); chatBottom();
  try {
    const r = await post(`/accounts/${ownId}/send`, { threadId: t.threadId, type: t.type, message: m.text });
    if (!r.success) throw new Error(r.error || 'Gửi tin nhắn thất bại');
    m.status = undefined;
    if (r.data?.msgId) m.msgId = String(r.data.msgId);
    const pendingKey = `${ownId}_${chatKey(t)}`;
    chatPending.set(pendingKey, (chatPending.get(pendingKey) || []).filter((item) => item !== m));
    const history = await j(`${chatUrl(ownId, t)}/messages?limit=50`);
    if (version !== chatVersion) return;
    if (history.success) { Object.assign(chatProfiles, history.profiles || {}); mergeChatMessages(history.data || []); }
    chatMessages = chatMessages.filter((item, i, all) => all.findIndex((other) => other.msgId === item.msgId) === i);
    const thread = chatThreads.find((item) => chatKey(item) === chatKey(t));
    if (thread && m.ts >= thread.lastTs) { thread.lastTs = m.ts; thread.lastText = m.text; thread.lastIsSelf = true; }
    renderChatThreads(); renderChatMessages(); chatBottom();
  } catch (err) {
    // Listener co the da xac nhan tin trong luc request gui bi loi.
    if (m.msgId.startsWith('local_') && m.status === 'sending') m.status = 'error';
    if (version === chatVersion) renderChatMessages();
    toast(err.message, 'error');
  }
}
const chatReply = document.getElementById('chatReply');
if (chatReply) {
  const input = document.getElementById('chatText');
  chatReply.onsubmit = (e) => {
    e.preventDefault();
    if (!chatCurrent || !input.value.trim()) return;
    const m = { msgId: `local_ui_${Date.now()}_${Math.random().toString(36).slice(2)}`, ts: Date.now(), fromId: chatOwnId, isSelf: true, text: input.value };
    const pendingKey = `${chatOwnId}_${chatKey(chatCurrent)}`;
    chatPending.set(pendingKey, [...(chatPending.get(pendingKey) || []), m]);
    chatMessages.push(m); input.value = ''; input.style.height = '';
    sendChat(m);
  };
  input.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); chatReply.requestSubmit(); }
  };
  input.oninput = () => {
    input.style.height = 'auto'; input.style.height = `${Math.min(130, input.scrollHeight)}px`;
    if (chatCurrent && input.value.trim() && Date.now() - chatTypingTs >= 5000) {
      chatTypingTs = Date.now(); post(`${chatUrl(chatOwnId, chatCurrent)}/typing`).catch(() => {});
    }
  };
}
document.getElementById('chatNew').onclick = chatBottom;
document.getElementById('chatMessages').addEventListener('click', (e) => {
  const a = e.target.closest('a[data-media]');
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return; // Ctrl/Cmd+click van mo tab moi
  e.preventDefault();
  openChatViewer(a.dataset.media, a.href, a.dataset.thumb || '');
});
document.getElementById('chatScroll').onscroll = () => {
  if (chatNearBottom()) document.getElementById('chatNew').hidden = true;
  if (document.getElementById('chatScroll').scrollTop < 35 && !chatOlder.hidden) chatOlder.click();
};

// ---------------------------------------------------------------- gui tin nhan
const sendKind = document.getElementById('sendKind');
if (sendKind) {
  const hint = document.getElementById('sendRecipientHint');
  const input = document.getElementById('sendRecipient');
  sendKind.onchange = () => {
    if (sendKind.value === 'phone') {
      input.placeholder = 'Số điện thoại, VD 0912345678';
      hint.innerHTML = 'Hệ thống sẽ tự tra ID Zalo từ số điện thoại. Nếu Zalo tạm chặn tra cứu, hãy chuyển sang dùng ID lấy ở mục <b>Bạn bè</b>.';
    } else {
      input.placeholder = 'Dán ID Zalo (lấy ở mục Bạn bè / Nhóm)';
      hint.innerHTML = 'Mẹo: mở mục <b>Bạn bè</b> để lấy ID người nhận. Tìm theo số điện thoại có thể bị Zalo tạm chặn nếu tra cứu nhiều.';
    }
  };
}

const sendForm = document.getElementById('sendForm');
if (sendForm) sendForm.onsubmit = (e) => {
  e.preventDefault();
  const ownId = selectedAccount('message');
  if (!ownId) return;
  const f = new FormData(sendForm);
  withBusy(sendForm, async () => {
    const recipient = f.get('recipient').trim();
    const type = f.get('type');
    let threadId = recipient;

    if (f.get('recipientKind') === 'phone') {
      const found = await j(`/accounts/${ownId}/findUser?phone=${encodeURIComponent(recipient)}`);
      threadId = found?.data?.userId;
      if (!threadId) { toast(found.error || 'Không tìm thấy người dùng Zalo với số điện thoại này', 'error'); return; }
    }

    const imageUrl = (f.get('imageUrl') || '').trim();
    const r = imageUrl
      ? await post(`/accounts/${ownId}/sendImageUrl`, { threadId, type, imageUrl, caption: f.get('message') })
      : await post(`/accounts/${ownId}/send`, { threadId, type, message: f.get('message') });

    if (r.success) {
      toast(`Đã gửi thành công tới ID ${threadId}`, 'ok');
      sendForm.querySelector('[name=message]').value = '';
      sendForm.querySelector('[name=imageUrl]').value = '';
    } else toast(`Gửi thất bại: ${r.error || 'Lỗi không xác định'}`, 'error');
  });
};

// ---------------------------------------------------------------- ban be
function renderFriends(filter = '') {
  const q = filter.trim().toLowerCase();
  const list = q
    ? friendsCache.filter((f) => f.name.toLowerCase().includes(q) || f.id.includes(q))
    : friendsCache;
  const body = document.getElementById('friendsBody');
  body.innerHTML = list.map((f) => `<tr>
      <td>${esc(f.name)}</td>
      <td><code>${esc(f.id)}</code></td>
      <td><button type="button" class="secondary small" data-msg="${esc(f.id)}">Nhắn tin</button></td>
    </tr>`).join('')
    || `<tr><td colspan="3" class="empty">${friendsCache.length ? 'Không có kết quả khớp bộ lọc.' : 'Danh sách bạn bè trống.'}</td></tr>`;

  // Bam "Nhan tin" -> nhay sang trang gui tin, dien san ID nguoi nhan.
  body.querySelectorAll('[data-msg]').forEach((b) => {
    b.onclick = () => {
      if (!canSee('message')) { toast('Bạn chưa được cấp quyền gửi tin nhắn.', 'error'); return; }
      const acc = document.getElementById('accSelect-friends').value;
      showPage('message');
      const sel = document.getElementById('accSelect-message');
      if (acc) sel.value = acc;
      document.getElementById('sendKind').value = 'id';
      document.getElementById('sendKind').dispatchEvent(new Event('change'));
      document.getElementById('sendType').value = 'user';
      document.getElementById('sendRecipient').value = b.dataset.msg;
      document.getElementById('sendMessage').focus();
    };
  });
}

const loadFriendsBtn = document.getElementById('loadFriends');
if (loadFriendsBtn) loadFriendsBtn.onclick = async () => {
  const ownId = selectedAccount('friends');
  if (!ownId) return;
  loadFriendsBtn.disabled = true;
  loadFriendsBtn.textContent = 'Đang tải...';
  try {
    const r = await j(`/accounts/${ownId}/friends`);
    if (!r.success) { toast(r.error || 'Lỗi tải danh sách bạn bè', 'error'); return; }
    friendsCache = (r.data || []).map((fr) => ({
      name: fr.displayName || fr.display_name || fr.zaloName || fr.username || '(không tên)',
      id: String(fr.userId || fr.uid || ''),
    })).filter((fr) => fr.id);
    renderFriends(document.getElementById('friendSearch').value);
    toast(`Đã tải ${friendsCache.length} bạn bè.`, 'ok');
  } finally {
    loadFriendsBtn.disabled = false;
    loadFriendsBtn.textContent = 'Tải danh sách bạn bè';
  }
};

const friendSearch = document.getElementById('friendSearch');
if (friendSearch) friendSearch.oninput = () => renderFriends(friendSearch.value);

const frForm = document.getElementById('frForm');
if (frForm) frForm.onsubmit = (e) => {
  e.preventDefault();
  const ownId = selectedAccount('friends');
  if (!ownId) return;
  const f = new FormData(frForm);
  withBusy(frForm, async () => {
    const r = await post(`/accounts/${ownId}/friendRequest`, { phone: f.get('phone').trim(), message: f.get('frMessage') });
    const el = document.getElementById('frResult');
    if (r.success) {
      el.textContent = `Đã gửi lời mời kết bạn tới ID ${r.userId}`;
      toast('Đã gửi lời mời kết bạn.', 'ok');
      frForm.reset();
    } else {
      el.textContent = r.error || 'Lỗi không xác định';
      toast(r.error || 'Gửi lời mời thất bại', 'error');
    }
  });
};

// ---------------------------------------------------------------- nhom
const loadGroupsBtn = document.getElementById('loadGroups');
if (loadGroupsBtn) loadGroupsBtn.onclick = async () => {
  const ownId = selectedAccount('groups');
  if (!ownId) return;
  loadGroupsBtn.disabled = true;
  loadGroupsBtn.textContent = 'Đang tải...';
  try {
    const r = await j(`/accounts/${ownId}/groups`);
    // zca-js tra ve { gridInfoMap: {groupId: {name}} } hoac mang — xu ly ca hai.
    let items = [];
    if (Array.isArray(r.data)) items = r.data.map((g) => ({ id: g.groupId || g.grid || '', name: g.name || '' }));
    else if (r.data && typeof r.data === 'object') {
      const map = r.data.gridInfoMap || r.data;
      items = Object.entries(map).map(([id, g]) => ({ id, name: g?.name || g?.groupName || '' }));
    }
    const body = document.getElementById('groupsBody');
    body.innerHTML = items.map((g) => `<tr>
        <td>${esc(g.name || '(không tên)')}</td>
        <td><code>${esc(g.id)}</code></td>
        <td><div class="cell-actions">
          <button type="button" class="secondary small" data-gm="${esc(g.id)}">Xem thành viên</button>
          <button type="button" class="secondary small" data-gadd="${esc(g.id)}">Thêm thành viên</button>
        </div></td>
      </tr>`).join('')
      || `<tr><td colspan="3" class="empty">${r.success ? 'Chưa tham gia nhóm nào.' : esc(r.error || 'Lỗi tải danh sách')}</td></tr>`;

    body.querySelectorAll('[data-gm]').forEach((b) => { b.onclick = () => showGroupMembers(b.dataset.gm); });
    body.querySelectorAll('[data-gadd]').forEach((b) => {
      b.onclick = () => {
        document.getElementById('amGroupId').value = b.dataset.gadd;
        document.getElementById('amMembers').focus();
      };
    });
    if (items.length) toast(`Đã tải ${items.length} nhóm.`, 'ok');
  } finally {
    loadGroupsBtn.disabled = false;
    loadGroupsBtn.textContent = 'Tải danh sách nhóm';
  }
};

async function showGroupMembers(groupId) {
  const ownId = selectedAccount('groups');
  if (!ownId) return;
  const box = document.getElementById('groupMembers');
  box.innerHTML = '<p class="hint">Đang tải thành viên...</p>';
  const r = await j(`/accounts/${ownId}/group/${encodeURIComponent(groupId)}/members`);
  const list = Array.isArray(r.data) ? r.data : [];
  box.innerHTML = `<h2 style="font-size:15px;margin:18px 0 8px">Thành viên nhóm <code>${esc(groupId)}</code></h2>
    <div class="table-wrap"><table>
      <thead><tr><th>Tên</th><th>ID Zalo</th></tr></thead>
      <tbody>${
        list.map((m) => `<tr><td>${esc(m.displayName || m.display_name || m.zaloName || '(không tên)')}</td>
          <td><code>${esc(m.userId || m.uid || m.id || '')}</code></td></tr>`).join('')
        || `<tr><td colspan="2" class="empty">${r.success ? 'Không có dữ liệu thành viên.' : esc(r.error || 'Lỗi tải thành viên')}</td></tr>`
      }</tbody>
    </table></div>`;
}

const createGroupForm = document.getElementById('createGroupForm');
if (createGroupForm) createGroupForm.onsubmit = (e) => {
  e.preventDefault();
  const ownId = selectedAccount('groups');
  if (!ownId) return;
  const f = new FormData(createGroupForm);
  withBusy(createGroupForm, async () => {
    const r = await post(`/accounts/${ownId}/group`, {
      name: f.get('name'), members: f.get('members'), memberKind: f.get('memberKind'),
    });
    if (r.success) {
      toast(`Đã tạo nhóm "${f.get('name')}" với ${r.memberCount} thành viên.`
        + (r.notFound?.length ? `\nKhông tìm thấy: ${r.notFound.join(', ')}` : ''), 'ok');
      createGroupForm.reset();
      loadGroupsBtn?.click();
    } else toast(`Tạo nhóm thất bại: ${r.error || 'Lỗi không xác định'}`, 'error');
  });
};

const addMembersForm = document.getElementById('addMembersForm');
if (addMembersForm) addMembersForm.onsubmit = (e) => {
  e.preventDefault();
  const ownId = selectedAccount('groups');
  if (!ownId) return;
  const f = new FormData(addMembersForm);
  withBusy(addMembersForm, async () => {
    const r = await post(`/accounts/${ownId}/group/${encodeURIComponent(f.get('groupId').trim())}/members`, {
      members: f.get('members'), memberKind: f.get('memberKind'),
    });
    if (r.success) {
      toast(`Đã thêm ${r.data?.added ?? ''} thành viên.`
        + (r.notFound?.length ? `\nKhông tìm thấy: ${r.notFound.join(', ')}` : ''), 'ok');
      addMembersForm.querySelector('[name=members]').value = '';
    } else toast(`Thêm thành viên thất bại: ${r.error || 'Lỗi không xác định'}`, 'error');
  });
};

// ---------------------------------------------------------------- nguoi dung (admin)
function modCheckboxes(u) {
  // modules = null -> toan quyen (tich het); mang -> tich theo mang.
  return MODULES.map((m) => {
    const checked = u.modules == null || u.modules.includes(m.key) ? 'checked' : '';
    return `<label><input type="checkbox" data-mod="${m.key}" data-uid="${esc(u.id)}" ${checked} /> ${m.label}</label>`;
  }).join('');
}

async function refreshUsers() {
  if (me.role !== 'admin') return;
  const r = await j('/users');
  const body = document.getElementById('usersBody');
  const users = r.users || [];

  body.innerHTML = users.map((u) => {
    const isMe = u.id === me.id;
    const status = u.status === 'approved'
      ? '<span class="badge ok">Đang hoạt động</span>'
      : '<span class="badge warn">Chờ duyệt</span>';
    // Email la duong khoi phuc mat khau -> thieu thi canh bao de admin bo sung.
    const email = u.email
      ? `<code>${esc(u.email)}</code>`
      : '<span class="badge warn">Chưa có</span>';
    const role = u.role === 'admin'
      ? '<span class="badge mute">Quản trị viên</span>'
      : '<span class="badge mute">Người dùng</span>';
    const mods = u.role === 'admin'
      ? '<span class="hint">Toàn quyền</span>'
      : `<div class="mods">${modCheckboxes(u)}</div>`;

    const buttons = [];
    if (u.status === 'pending') buttons.push(`<button type="button" class="small" data-approve="${esc(u.id)}">Duyệt</button>`);
    else if (!isMe) buttons.push(`<button type="button" class="secondary small" data-suspend="${esc(u.id)}">Khóa</button>`);
    if (!isMe) {
      buttons.push(u.role === 'admin'
        ? `<button type="button" class="secondary small" data-role-user="${esc(u.id)}">Hạ xuống người dùng</button>`
        : `<button type="button" class="secondary small" data-role-admin="${esc(u.id)}">Cấp quyền admin</button>`);
    }
    buttons.push(`<button type="button" class="secondary small" data-email="${esc(u.id)}" data-cur="${esc(u.email || '')}">Sửa email</button>`);
    buttons.push(`<button type="button" class="secondary small" data-pw="${esc(u.id)}">Đặt lại mật khẩu</button>`);
    if (!isMe) buttons.push(`<button type="button" class="danger small" data-del="${esc(u.id)}" data-name="${esc(u.username)}">Xóa</button>`);

    return `<tr>
      <td><b>${esc(u.username)}</b>${isMe ? ' <span class="badge mute">bạn</span>' : ''}</td>
      <td>${email}</td>
      <td>${role}</td>
      <td>${status}</td>
      <td>${mods}</td>
      <td><div class="cell-actions">${buttons.join('')}</div></td>
    </tr>`;
  }).join('') || '<tr><td colspan="6" class="empty">Chưa có người dùng nào ngoài tài khoản quản trị gốc.</td></tr>';

  const upd = async (id, patchBody, okMsg) => {
    const res = await patch(`/users/${id}`, patchBody);
    toast(res.success ? okMsg : (res.error || 'Cập nhật thất bại'), res.success ? 'ok' : 'error');
    refreshUsers();
  };

  body.querySelectorAll('[data-approve]').forEach((b) => {
    b.onclick = () => upd(b.dataset.approve, { status: 'approved' }, 'Đã duyệt tài khoản.');
  });
  body.querySelectorAll('[data-suspend]').forEach((b) => {
    b.onclick = () => {
      if (!confirm('Khóa người dùng này? Họ sẽ bị đăng xuất và không đăng nhập được cho tới khi được duyệt lại.')) return;
      upd(b.dataset.suspend, { status: 'pending' }, 'Đã khóa tài khoản.');
    };
  });
  body.querySelectorAll('[data-role-admin]').forEach((b) => {
    b.onclick = () => {
      if (!confirm('Cấp quyền quản trị? Người này sẽ thấy TẤT CẢ tài khoản Zalo và quản lý được người dùng, proxy.')) return;
      upd(b.dataset.roleAdmin, { role: 'admin' }, 'Đã cấp quyền quản trị.');
    };
  });
  body.querySelectorAll('[data-role-user]').forEach((b) => {
    b.onclick = () => upd(b.dataset.roleUser, { role: 'user' }, 'Đã hạ xuống quyền người dùng.');
  });

  // Tich/bo tich module -> PATCH ngay (tich du 3 = null = toan quyen).
  body.querySelectorAll('.mods input[type=checkbox]').forEach((cb) => {
    cb.onchange = () => {
      const uid = cb.dataset.uid;
      const checked = [...body.querySelectorAll(`.mods input[data-uid="${uid}"]:checked`)].map((x) => x.dataset.mod);
      upd(uid, { modules: checked.length === MODULES.length ? null : checked }, 'Đã cập nhật quyền tính năng.');
    };
  });

  body.querySelectorAll('[data-email]').forEach((b) => {
    b.onclick = () => {
      const next = prompt('Email của người dùng này (để trống để xóa email):', b.dataset.cur);
      if (next === null) return; // bam Huy
      upd(b.dataset.email, { email: next.trim() }, next.trim() ? 'Đã cập nhật email.' : 'Đã xóa email.');
    };
  });
  body.querySelectorAll('[data-pw]').forEach((b) => {
    b.onclick = async () => {
      const pw = prompt('Mật khẩu mới cho người dùng này (tối thiểu 6 ký tự):');
      if (!pw) return;
      const res = await post(`/users/${b.dataset.pw}/reset-password`, { password: pw });
      toast(res.success ? 'Đã đặt lại mật khẩu.' : (res.error || 'Đặt lại mật khẩu thất bại'), res.success ? 'ok' : 'error');
    };
  });
  body.querySelectorAll('[data-del]').forEach((b) => {
    b.onclick = async () => {
      if (!confirm(`Xóa vĩnh viễn người dùng "${b.dataset.name}"?`)) return;
      const res = await del(`/users/${b.dataset.del}`);
      toast(res.success ? 'Đã xóa người dùng.' : (res.error || 'Xóa thất bại'), res.success ? 'ok' : 'error');
      refreshUsers();
    };
  });
}

const createUserForm = document.getElementById('createUserForm');
if (createUserForm) createUserForm.onsubmit = (e) => {
  e.preventDefault();
  const f = new FormData(createUserForm);
  withBusy(createUserForm, async () => {
    const r = await post('/users', {
      username: f.get('username').trim(),
      email: (f.get('email') || '').trim(),
      password: f.get('password'),
      role: f.get('role'),
    });
    if (r.success) { toast(`Đã tạo tài khoản "${r.user.username}".`, 'ok'); createUserForm.reset(); refreshUsers(); }
    else toast(r.error || 'Tạo tài khoản thất bại', 'error');
  });
};

// ---------------------------------------------------------------- proxy (admin)
async function refreshProxies() {
  if (me.role !== 'admin') return;
  const r = await j('/proxies');
  const list = r.proxies || [];
  if (list.length) document.getElementById('proxyCap').textContent = list[0].capacity;

  const body = document.getElementById('proxiesBody');
  body.innerHTML = list.map((p) => {
    const full = p.used >= p.capacity;
    return `<tr>
      <td><code>${esc(p.url)}</code></td>
      <td><span class="badge ${full ? 'err' : 'ok'}">${p.used}/${p.capacity}</span></td>
      <td>${p.accounts.length ? p.accounts.map((a) => `<code>${esc(a)}</code>`).join(' ') : '<span class="hint">Chưa gán</span>'}</td>
      <td><button type="button" class="danger small" data-delproxy="${esc(p.url)}">Xóa</button></td>
    </tr>`;
  }).join('') || '<tr><td colspan="4" class="empty">Chưa có proxy nào — tài khoản Zalo mới sẽ đăng nhập trực tiếp bằng IP máy chủ.</td></tr>';

  body.querySelectorAll('[data-delproxy]').forEach((b) => {
    b.onclick = async () => {
      if (!confirm('Xóa proxy này? Các tài khoản đang gán sẽ kết nối KHÔNG qua proxy ở lần kết nối lại sau.')) return;
      const res = await del('/proxies', { proxy: b.dataset.delproxy });
      toast(res.success ? 'Đã xóa proxy.' : (res.error || 'Xóa thất bại'), res.success ? 'ok' : 'error');
      refreshProxies();
    };
  });
}

const proxyForm = document.getElementById('proxyForm');
if (proxyForm) proxyForm.onsubmit = (e) => {
  e.preventDefault();
  const f = new FormData(proxyForm);
  withBusy(proxyForm, async () => {
    const r = await post('/proxies', { proxy: f.get('proxy') });
    if (r.success) { toast('Đã thêm proxy.', 'ok'); proxyForm.reset(); refreshProxies(); }
    else toast(r.error || 'Không thêm được proxy', 'error');
  });
};

// ---------------------------------------------------------------- ho so ca nhan
async function renderProfile() {
  const mods = me.role === 'admin'
    ? 'Toàn quyền (quản trị viên)'
    : (me.modules == null
      ? 'Tất cả tính năng'
      : (me.modules.length
        ? MODULES.filter((m) => me.modules.includes(m.key)).map((m) => m.label).join(', ')
        : 'Chưa được cấp tính năng nào'));
  const owned = me.role === 'admin'
    ? 'Tất cả tài khoản Zalo trên hệ thống'
    : `${accountsCache.length} tài khoản Zalo do bạn thêm`;

  const emailCell = me.email
    ? `<code>${esc(me.email)}</code>`
    : '<span class="badge warn">Chưa có</span>';

  document.getElementById('profileBody').innerHTML = `
    <tr><th style="width:220px">Tên đăng nhập</th><td><b>${esc(me.username)}</b></td></tr>
    <tr><th>Email khôi phục</th><td>${emailCell}</td></tr>
    <tr><th>Vai trò</th><td>${me.role === 'admin' ? '<span class="badge ok">Quản trị viên</span>' : '<span class="badge mute">Người dùng</span>'}</td></tr>
    <tr><th>Trạng thái</th><td><span class="badge ok">Đang hoạt động</span></td></tr>
    <tr><th>Tính năng được dùng</th><td>${esc(mods)}</td></tr>
    <tr><th>Phạm vi tài khoản Zalo</th><td>${esc(owned)}</td></tr>
    <tr><th>Ngày tạo</th><td>${me.createdAt ? esc(new Date(me.createdAt).toLocaleString('vi-VN')) : 'Tài khoản quản trị gốc (cấu hình trong .env)'}</td></tr>`;

  // Tai khoan env-admin khong luu trong store -> khong sua email duoc.
  const card = document.getElementById('emailCard');
  if (me.id === '_env_admin') { card.hidden = true; return; }
  card.hidden = false;
  document.getElementById('profileEmail').value = me.email || '';
  document.getElementById('emailHint').textContent = mailEnabled
    ? 'Máy chủ đã bật gửi email: có email ở đây là bạn tự đặt lại mật khẩu được khi quên.'
    : 'Máy chủ chưa cấu hình SMTP nên chức năng quên mật khẩu đang tắt — hãy liên hệ quản trị viên nếu quên mật khẩu.';
}

const emailForm = document.getElementById('emailForm');
if (emailForm) emailForm.onsubmit = (e) => {
  e.preventDefault();
  const f = new FormData(emailForm);
  withBusy(emailForm, async () => {
    const r = await post('/api/auth/email', { email: f.get('email').trim(), password: f.get('password') });
    if (r.success) {
      me = r.user;
      toast(r.user.email ? 'Đã lưu email khôi phục.' : 'Đã xóa email khôi phục.', 'ok');
      emailForm.querySelector('[name=password]').value = '';
      renderProfile();
    } else toast(r.error || 'Lưu email thất bại', 'error');
  });
};

const changePwForm = document.getElementById('changePwForm');
if (changePwForm) changePwForm.onsubmit = (e) => {
  e.preventDefault();
  const f = new FormData(changePwForm);
  const next = f.get('newPassword');
  if (next !== f.get('confirmPassword')) { toast('Mật khẩu mới nhập lại không khớp.', 'error'); return; }
  withBusy(changePwForm, async () => {
    const r = await post('/api/auth/change-password', {
      currentPassword: f.get('currentPassword'), newPassword: next,
    });
    if (r.success) { toast('Đã đổi mật khẩu thành công.', 'ok'); changePwForm.reset(); }
    else toast(r.error || 'Đổi mật khẩu thất bại', 'error');
  });
};

// ---------------------------------------------------------------- nhat ky
async function refreshLogs() {
  const r = await j('/logs?n=200');
  const el = document.getElementById('logs');
  const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  el.innerHTML = (r.logs || []).map((l) => {
    const line = `[${new Date(l.ts).toLocaleTimeString('vi-VN')}] ${l.level.toUpperCase()} (${l.scope}) ${l.message}`;
    return l.level === 'error' ? `<span class="lvl-error">${esc(line)}</span>` : esc(line);
  }).join('\n') || 'Chưa có hoạt động nào.';
  if (atBottom) el.scrollTop = el.scrollHeight;
}

function startLogTimer() {
  clearInterval(logTimer);
  logTimer = setInterval(() => {
    // Chi poll khi dang xem trang Nhat ky va bat tu dong cap nhat.
    if (document.getElementById('page-logs')?.classList.contains('active')
      && document.getElementById('autoLogs')?.checked) {
      refreshLogs().catch(() => {});
    }
  }, 5000);
}

document.getElementById('refreshLogs').onclick = () => refreshLogs().catch((e) => toast(e.message, 'error'));

// ---------------------------------------------------------------- dang xuat
document.getElementById('logout').onclick = async () => {
  await j('/auth/logout', { method: 'POST' });
  location.href = '/login.html';
};

init().catch((e) => toast(e.message, 'error'));
