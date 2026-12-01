// api-page.js — Cong cu API va tai lieu dung chung.
function integrationButton(label, action) {
  const button = document.createElement('button');
  button.type = 'button'; button.className = 'secondary small'; button.textContent = label;
  button.addEventListener('click', async () => {
    button.disabled = true;
    try { await action(); } catch (err) { toast(err.message, 'error'); }
    finally { button.disabled = false; }
  });
  return button;
}
async function integrationCopy(text, target) {
  try { await navigator.clipboard.writeText(text); toast('Đã copy.', 'ok'); }
  catch {
    const range = document.createRange(); range.selectNodeContents(target);
    const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
    toast('Đã chọn nội dung. Nhấn Ctrl+C hoặc giữ để sao chép.');
  }
}
function integrationCode(parent, text) {
  const pre = document.createElement('pre'); pre.textContent = text;
  const box = document.createElement('div'); box.className = 'doc-code';
  box.append(integrationButton('Copy', () => integrationCopy(text, pre)), pre); parent.append(box);
}
function integrationResult(r) { if (r.success === false) throw new Error(r.error || 'Thao tác thất bại'); return r; }

// Du lieu tai lieu: khong chen khoa that vao vi du.
function docText(parent, text) { const p = document.createElement('p'); p.textContent = text; parent.append(p); }
function docTable(parent, rows, headers = ['Tên', 'Kiểu', 'Bắt buộc', 'Mô tả']) {
  const wrap = document.createElement('div'); wrap.className = 'table-wrap';
  wrap.innerHTML = `<table><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((v) => `<td>${esc(String(v))}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  parent.append(wrap);
}
function docLayout(id, prefix, titles) {
  const root = document.getElementById(id); root.replaceChildren(); root.className = 'card docs-layout';
  const nav = document.createElement('nav'); nav.className = 'docs-toc'; nav.setAttribute('aria-label', 'Mục lục tài liệu');
  const title = document.createElement('h2'); title.textContent = 'Tài liệu sử dụng'; nav.append(title);
  const article = document.createElement('div'); article.className = 'docs-content';
  const sections = titles.map(([key, label]) => {
    const section = document.createElement('section'); section.id = `${prefix}-${key}`;
    const h = document.createElement('h3'); h.textContent = label; section.append(h); article.append(section);
    const a = document.createElement('a'); a.href = `#${section.id}`; a.textContent = label;
    a.addEventListener('click', (event) => { event.preventDefault(); section.scrollIntoView({ behavior: 'smooth', block: 'start' }); }); nav.append(a);
    return section;
  });
  root.append(nav, article); return sections;
}
function docOwnId(page) { return document.getElementById(`accSelect-${page}`)?.value || accountsCache[0]?.ownId || '123'; }
async function docBaseUrl() {
  if (me.role !== 'admin') return location.origin;
  const info = await j('/admin/api-info'); if (info.error) throw new Error(info.error); return info.baseUrl;
}
function docCurl(base, path, method = 'GET', body, form) {
  const quote = (v) => "'" + String(v).replace(/'/g, "'\\''") + "'";
  let value = `curl -X ${method} ${quote(base + path)} \\\n  -H 'X-API-KEY: YOUR_API_KEY'`;
  if (form) value += form.map((f) => ` \\\n  -F ${quote(f)}`).join('');
  else if (body) value += ` \\\n  -H 'Content-Type: application/json' \\\n  -d ${quote(JSON.stringify(body))}`;
  return value;
}
const apiField = (name, type, required, description) => [name, type, required ? 'Có' : 'Không', description];
const apiThreadFields = [apiField('threadId', 'string', true, 'body / multipart · ID đích: 5–20 chữ số'), apiField('type', 'string', false, 'body / multipart · user hoặc group; mặc định user')];
const apiEndpointDocs = [
  ['Tài khoản', 'GET', '/health', 'Kiểm tra dịch vụ; public, bỏ qua xác thực và rate limit API.', [], null, { success: true, status: 'ok', ts: 1730000000000 }],
  ['Tài khoản', 'GET', '/accounts', 'Danh sách mọi tài khoản mà adapter đang quản lý.', [], null, { success: true, accounts: [] }],
  ['Tin nhắn', 'POST', '/:ownId/sendMessage', 'Gửi văn bản, timeout adapter 30 giây.', [...apiThreadFields, apiField('message', 'string', true, 'body · Nội dung không được trống'), apiField('quoteMsgId', 'string', false, 'body · ID tin cần trích dẫn; chuyển cho adapter')], { threadId: '12345', type: 'user', message: 'Xin chào' }, { success: true, data: { msgId: '98765', timestamp: 1730000000000 } }],
  ['Tin nhắn', 'POST', '/:ownId/sendImage', 'Gửi ảnh đơn: file hoặc imageUrl; có thể cùng cung cấp cả hai. Timeout adapter 60 giây.', [...apiThreadFields, apiField('file', 'binary', false, 'multipart · Một ảnh, MIME image/jpeg, png, gif, webp (kiểm tra theo regex)'), apiField('imageUrl', 'string', false, 'body / multipart · URL ảnh; cần ít nhất một nguồn ảnh'), apiField('caption', 'string', false, 'body / multipart · Chú thích ảnh đầu tiên')], { threadId: '12345', type: 'user', imageUrl: 'https://example.com/photo.jpg', caption: 'Xin chào' }],
  ['Tin nhắn', 'POST', '/:ownId/sendImages', 'Gửi nhiều ảnh. Multipart lặp lại field files (không dùng files[]); tối đa 10 file upload. Timeout adapter 60 giây.', [...apiThreadFields, apiField('files', 'binary[]', false, 'multipart · Lặp field files cho từng file'), apiField('imageUrls', 'string[]', false, 'body · Mảng URL ảnh, cần ít nhất một file hoặc URL'), apiField('caption', 'string', false, 'body / multipart · Chỉ ảnh đầu tiên')], { threadId: '12345', type: 'user', imageUrls: ['https://example.com/photo.jpg'] }],
  ['Tin nhắn', 'POST', '/:ownId/sendFile', 'Gửi tệp; ưu tiên file upload nếu có cả fileUrl. Timeout adapter 60 giây.', [...apiThreadFields, apiField('file', 'binary', false, 'multipart · Một tệp, giữ tên gốc'), apiField('fileUrl', 'string', false, 'body / multipart · URL tệp; cần file hoặc fileUrl')], { threadId: '12345', type: 'user', fileUrl: 'https://example.com/document.pdf' }],
  ['Tin nhắn', 'POST', '/:ownId/sendVideo', 'Gửi video qua URL; timeout adapter 60 giây. Route không nhận durationMs.', [...apiThreadFields, apiField('videoUrl', 'string', true, 'body · Chuyển URL cho adapter'), apiField('thumbnailUrl', 'string', false, 'body · URL ảnh thu nhỏ')], { threadId: '12345', type: 'user', videoUrl: 'https://example.com/video.mp4' }],
  ['Người dùng & Bạn bè', 'GET', '/:ownId/findUser', 'Tìm theo số điện thoại; timeout 20 giây. data có thể null nếu không có kết quả.', [apiField('phone', 'string', true, 'query · Số điện thoại sau chuẩn hoá có 8–15 chữ số')], null, { success: true, data: { userId: '12345', displayName: 'An', avatar: '', phone: '84912345678', isFriend: false } }],
  ['Người dùng & Bạn bè', 'GET', '/:ownId/user/:userId', 'Thông tin người dùng; timeout 20 giây.', [apiField('userId', 'string', true, 'path · 5–20 chữ số')]],
  ['Người dùng & Bạn bè', 'POST', '/:ownId/friendRequest', 'Gửi lời mời kết bạn; timeout 20 giây.', [apiField('userId', 'string', true, 'body · 5–20 chữ số'), apiField('message', 'string', false, 'body · Lời chào, mặc định chuỗi rỗng')], { userId: '12345', message: 'Chào bạn' }, { success: true, data: { sent: true } }],
  ['Người dùng & Bạn bè', 'GET', '/:ownId/friends', 'Danh sách bạn bè; timeout 30 giây.'],
  ['Người dùng & Bạn bè', 'POST', '/:ownId/usersByPhones', 'Tra cứu tuần tự; mỗi lượt gọi adapter tối đa 20 giây, nghỉ 800 ms sau lượt tra cứu hợp lệ; không có timeout tổng.', [apiField('phones', 'string[]', false, 'body · Mặc định []; từng số sai trả error: invalid')], { phones: ['x'] }, { success: true, data: [{ phone: 'x', error: 'invalid' }] }],
  ['Nhóm', 'POST', '/:ownId/group', 'Tạo nhóm; timeout 30 giây.', [apiField('name', 'string', true, 'body · Tên không trống'), apiField('members', 'string[]', false, 'body · Mặc định []; mỗi ID 5–20 chữ số')], { name: 'Nhóm tích hợp', members: ['12345', '67890'] }],
  ['Nhóm', 'GET', '/:ownId/group/:groupId', 'Thông tin nhóm; timeout 20 giây.', [apiField('groupId', 'string', true, 'path · 5–20 chữ số')]],
  ['Nhóm', 'POST', '/:ownId/group/:groupId/members', 'Thêm thành viên; timeout 30 giây.', [apiField('groupId', 'string', true, 'path · 5–20 chữ số'), apiField('memberIds', 'string[]', false, 'body · Mặc định []; mỗi ID 5–20 chữ số')], { memberIds: ['12345'] }, { success: true, data: { added: 1 } }],
  ['Nhóm', 'GET', '/:ownId/group/:groupId/members', 'Thông tin thành viên; timeout 30 giây.', [apiField('groupId', 'string', true, 'path · 5–20 chữ số')]],
  ['Nhóm', 'GET', '/:ownId/groups', 'Danh sách nhóm; timeout 30 giây.'],
  ['Webhook', 'POST', '/updateWebhookByAccount', 'Thêm URL mới hoặc cập nhật URL trùng; secret chỉ trả đầy đủ khi tạo mới.', [apiField('ownId', 'string', true, 'body · 1–32 chữ số'), apiField('url', 'string', true, 'body · URL public hợp lệ'), apiField('settings', 'object', false, 'body · Mặc định {}; chỉ lưu, chưa lọc sự kiện'), apiField('pullMode', 'boolean', false, 'body · Mặc định false')], { ownId: '123', url: 'https://example.com/webhook', settings: {}, pullMode: false }],
  ['Webhook', 'GET', '/webhooks/:ownId', 'Danh sách webhook; secret bị che.', [], null, { success: true, webhooks: [] }],
];
const apiErrors = [
  ['BAD_API_KEY', '401 · Thiếu hoặc sai key', 'Kiểm tra X-API-KEY'], ['NO_API_KEY', '503 · Máy chủ chưa cấu hình key', 'Nhờ admin cấu hình API_KEY'],
  ['RATE_LIMITED', '429 từ middleware; 400 nếu adapter báo giới hạn Zalo', 'Giảm tần suất; chờ trước khi thử lại'],
  ['NOT_LOGGED_IN', '400 · Tài khoản chưa kết nối', 'Đăng nhập / kết nối lại'], ['ACCOUNT_NOT_FOUND', '400 · Không có tài khoản', 'Kiểm tra ownId'],
  ['TARGET_NOT_FOUND', '400 · Không tìm thấy đích', 'Kiểm tra ID'], ['PERMISSION_DENIED', '400 · Zalo từ chối quyền', 'Kiểm tra quyền trong nhóm / tài khoản'],
  ['NETWORK', '400 · Lỗi mạng hoặc timeout adapter', 'Kiểm tra kết nối và trạng thái gửi trước khi thử lại'], ['QR_EXPIRED', '400 · QR hết hạn', 'Tạo QR mới qua giao diện'],
  ['SUSPENDED', '400 · Tài khoản bị tạm ngừng', 'Kiểm tra trạng thái tài khoản'], ['UNKNOWN', '400 · Validation hoặc lỗi adapter khác', 'Đọc error và kiểm tra tham số'],
  ['PHONE_SEARCH_BLOCKED', '400 · Zalo tạm chặn tìm theo SĐT', 'Dùng ID từ Bạn bè hoặc thử lại sau vài giờ'], ['INTERNAL', '500 · Lỗi ngoài AdapterError', 'Kiểm tra log máy chủ'],
];
let apiPageGeneration = 0;
async function loadApiPage() {
  const generation = ++apiPageGeneration;
  const base = await docBaseUrl(); if (generation !== apiPageGeneration) return;
  const ownId = docOwnId('api');
  const keyBox = document.getElementById('integrationKey'); keyBox.replaceChildren();
  if (me.role === 'admin') {
    const info = await j('/admin/api-info'); if (generation !== apiPageGeneration) return;
    if (info.error) throw new Error(info.error);
    const code = document.createElement('code'); code.textContent = info.configured ? info.masked : 'API key chưa được cấu hình'; keyBox.append(code);
    if (info.configured) {
      let key = '';
      const reveal = async () => { key = integrationResult(await post('/admin/api-key/reveal')).key; code.textContent = key; };
      keyBox.append(integrationButton('Hiện', reveal), integrationButton('Copy', async () => { if (!key) await reveal(); await integrationCopy(key, code); }));
    }
  } else keyBox.textContent = 'Liên hệ quản trị viên để lấy API key';
  const baseNode = document.getElementById('integrationBase'); baseNode.textContent = base;
  document.getElementById('apiBaseCopy').replaceChildren(integrationButton('Copy base URL', () => integrationCopy(base, baseNode)));
  const rows = document.getElementById('apiAccounts'); rows.replaceChildren();
  for (const account of accountsCache) {
    const tr = document.createElement('tr'); tr.innerHTML = `<td><code>${esc(account.ownId)}</code></td><td>${esc(account.displayName || '')}</td><td></td>`;
    tr.lastElementChild.append(integrationButton('Copy ownId', () => integrationCopy(String(account.ownId), tr.firstElementChild))); rows.append(tr);
  }
  if (!rows.children.length) rows.innerHTML = '<tr><td colspan="3">Chưa có tài khoản Zalo.</td></tr>';
  renderApiDocs(base, ownId);
}
function renderApiDocs(base, ownId) {
  const [quick, auth, concepts, endpoints, errors, examples] = docLayout('apiDocs', 'api', [['quick', 'Bắt đầu nhanh'], ['auth', 'Xác thực & giới hạn'], ['concepts', 'Khái niệm'], ['endpoints', 'Tham chiếu endpoint'], ['errors', 'Mã lỗi'], ['examples', 'Ví dụ tích hợp']]);
  docText(quick, '1. Lấy API key ở trên (hoặc liên hệ admin). 2. Copy ownId từ Tài khoản của bạn. 3. Lấy threadId từ trang Bạn bè / Nhóm hoặc gọi findUser và dùng data.userId; thay 12345 trong ví dụ bằng ID thật.');
  const sendBody = { threadId: '12345', type: 'user', message: 'Xin chào' };
  const sendPath = `/api/${ownId}/sendMessage`;
  integrationCode(quick, docCurl(base, sendPath, 'POST', sendBody));
  docText(auth, 'Gửi header X-API-KEY: YOUR_API_KEY. Key thiếu/sai: HTTP 401 BAD_API_KEY; máy chủ chưa cấu hình: HTTP 503 NO_API_KEY. Giới hạn 120 request / 60 giây / IP sau xác thực, vượt mức: HTTP 429 RATE_LIMITED, có header RateLimit. /api/health là public và không chịu giới hạn này. API key có quyền trên MỌI tài khoản; chỉ dùng trên máy chủ, không để trong frontend, mã public hay kho công khai.');
  docText(concepts, 'ownId là ID tài khoản gửi (1–32 chữ số). threadId là ID người nhận hoặc nhóm (5–20 chữ số), userId/groupId/member cũng 5–20 chữ số. type: user | group; code chỉ coi group là nhóm, mọi giá trị khác mặc định user. SĐT được bỏ khoảng trắng, dấu chấm, + và -; đầu 0 đổi thành 84, sau đó phải có 8–15 chữ số.');
  integrationCode(concepts, JSON.stringify({ success: true, data: { sent: true } }, null, 2));
  integrationCode(concepts, JSON.stringify({ success: false, error: 'API key không hợp lệ', code: 'BAD_API_KEY' }, null, 2));
  docText(concepts, 'Các hàm nghiệp vụ trả {success, data}. /accounts dùng accounts, webhook dùng webhooks, health dùng status và ts. ownId sai định dạng trả HTTP 400 {success:false,error:"ownId không hợp lệ"} không có code. Lỗi upload do multer đi qua middleware lỗi chung: HTTP 500 {success:false,error}, không có code.');
  docText(endpoints, 'Ví dụ là dữ liệu minh hoạ; thay URL media và ID đích bằng dữ liệu thật. Upload tối đa MAX_UPLOAD_BYTES mỗi file (mặc định 25 MiB), tối đa 10 file; sendImage/sendFile chỉ nhận một file. URL ảnh/tệp được tải qua urlGuard: HTTPS (HTTP chỉ khi ALLOW_HTTP_WEBHOOK=1), cổng 80/443, không userinfo, DNS phải public, chặn IP nội bộ/metadata, không theo redirect; timeout tải 20 giây, giới hạn byte như upload. Ảnh URL được re-encode JPEG; sendImages upload không có kiểm tra MIME giống sendImage. sendVideo chuyển URL thẳng cho adapter, không qua downloadToTemp.');
  let group = '';
  for (const [category, method, route, description, fields = [], sample, response] of apiEndpointDocs) {
    if (category !== group) { const h = document.createElement('h4'); h.textContent = category; endpoints.append(h); group = category; }
    const details = document.createElement('details'); const summary = document.createElement('summary'); summary.textContent = `${method} /api${route}`; details.append(summary); docText(details, description);
    const params = [...fields]; if (route.includes(':ownId')) params.unshift(apiField('ownId', 'string', true, 'path · ID tài khoản, 1–32 chữ số'));
    docTable(details, params.length ? params : [['—', '—', '—', 'Không có tham số']]);
    let path = '/api' + route.replace(':ownId', ownId).replace(':userId', '12345').replace(':groupId', '67890');
    if (route.endsWith('/findUser')) path += '?phone=0912345678';
    const body = sample ? { ...sample } : undefined; if (body?.ownId) body.ownId = ownId;
    integrationCode(details, docCurl(base, path, method, body));
    if (/\/send(Image|Images|File)$/.test(route)) {
      const files = route.endsWith('/sendImages') ? ['files=@photo1.jpg', 'files=@photo2.jpg'] : [route.endsWith('/sendFile') ? 'file=@document.pdf' : 'file=@photo.jpg'];
      integrationCode(details, docCurl(base, path, method, null, ['threadId=12345', 'type=user', ...files]));
    }
    let result = response;
    if (!result && /\/send(Image|Images|File|Video)$/.test(route)) result = { success: true, data: { msgId: '98765', timestamp: 1730000000000 } };
    if (!result && route === '/updateWebhookByAccount') result = { success: true, webhooks: [{ ...body, ownId: undefined, secret: 'a'.repeat(64) }] };
    if (!result) {
      docText(details, 'data được chuyển nguyên từ zca-js, không có schema ổn định trong repo. Ví dụ dưới mô tả khung response; ADAPTER_RESULT là giá trị JSON thực tế của adapter, không phải field bổ sung.');
      integrationCode(details, '{"success":true,"data": ADAPTER_RESULT}');
    } else { docText(details, 'Ví dụ response thành công:'); integrationCode(details, JSON.stringify(result, null, 2)); }
    docText(details, route === '/health' ? 'Endpoint public; lỗi mạng cần kiểm tra dịch vụ.' : 'Lỗi thường gặp: BAD_API_KEY (401), RATE_LIMITED (429 từ API hoặc 400 từ Zalo), UNKNOWN (400, tham số không hợp lệ), NOT_LOGGED_IN / ACCOUNT_NOT_FOUND (400 khi adapter yêu cầu tài khoản); xem bảng mã lỗi. URL media/webhook không an toàn hoặc lỗi tải có thể thành INTERNAL (500).');
    endpoints.append(details);
  }
  docTable(errors, apiErrors, ['Code', 'Ý nghĩa / HTTP', 'Cách xử lý']);
  docText(examples, 'n8n — thêm node HTTP Request: Method POST; URL bên dưới gồm base URL + ownId tài khoản + sendMessage; Authentication None, thêm header X-API-KEY trong cấu hình bí mật; Send Body bật, Body Content Type JSON. threadId là ID đích, type là user hoặc group, message là nội dung. Tránh xuất key trong workflow chia sẻ.');
  integrationCode(examples, JSON.stringify({ method: 'POST', url: base + sendPath, headers: { 'X-API-KEY': 'YOUR_API_KEY', 'Content-Type': 'application/json' }, body: sendBody }, null, 2));
  docText(examples, 'Google Apps Script — gọi từ hàm phía máy chủ:');
  integrationCode(examples, `function sendZalo() {\n  const response = UrlFetchApp.fetch(${JSON.stringify(base + sendPath)}, {\n    method: 'post', contentType: 'application/json',\n    headers: {'X-API-KEY': 'YOUR_API_KEY'},\n    payload: JSON.stringify(${JSON.stringify(sendBody)}),\n    muteHttpExceptions: true\n  });\n  if (response.getResponseCode() !== 200) throw new Error(response.getContentText());\n  return JSON.parse(response.getContentText());\n}`);
  docText(examples, 'Node.js — fetch có sẵn trên Node 20:');
  integrationCode(examples, `const response = await fetch(${JSON.stringify(base + sendPath)}, {\n  method: 'POST',\n  headers: {'X-API-KEY': 'YOUR_API_KEY', 'Content-Type': 'application/json'},\n  body: JSON.stringify(${JSON.stringify(sendBody)})\n});\nconst result = await response.json();\nif (!response.ok || !result.success) throw new Error(result.error);\nconsole.log(result);`);
}
document.getElementById('accSelect-api').addEventListener('change', () => loadApiPage().catch((err) => toast(err.message, 'error')));
