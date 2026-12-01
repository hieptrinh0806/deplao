// integrations.js — Trang tich hop, dung tien ich session va esc cua admin.js.
let integrationLoad = 0;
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
  parent.append(integrationButton('Copy', () => integrationCopy(text, pre)), pre);
}
function integrationResult(r) { if (r.success === false) throw new Error(r.error || 'Thao tác thất bại'); return r; }
async function loadIntegrationHooks() {
  const generation = ++integrationLoad;
  const ownId = document.getElementById('accSelect-integrations').value;
  const body = document.getElementById('integrationHooks'); body.replaceChildren();
  document.getElementById('integrationNewSecret').hidden = true;
  if (!ownId) { body.innerHTML = '<tr><td colspan="4">Chưa có tài khoản Zalo.</td></tr>'; return; }
  const r = integrationResult(await j(`/webhooks/${ownId}`));
  if (generation !== integrationLoad) return;
  for (const hook of r.webhooks || []) {
    const row = document.createElement('tr');
    row.innerHTML = `<td>${esc(hook.url)}</td><td>${hook.pullMode ? 'Pull (Apps Script)' : 'Push'}</td><td><code>${esc(hook.secret)}</code></td><td></td>`;
    const secretCell = row.children[2], secretText = secretCell.querySelector('code'), actions = row.children[3];
    let secret = '';
    const endpoint = `/webhooks/${ownId}`;
    const reveal = async () => {
      secret = integrationResult(await post(`${endpoint}/reveal`, { url: hook.url })).secret;
      secretText.textContent = secret;
    };
    secretCell.append(integrationButton('Hiện', reveal), integrationButton('Copy', async () => {
      if (!secret) await reveal();
      await integrationCopy(secret, secretText);
    }), integrationButton('Đổi secret', async () => {
      if (!confirm('Đổi secret? Bên nhận cần cập nhật secret mới ngay.')) return;
      secret = integrationResult(await post(`${endpoint}/rotate`, { url: hook.url })).secret;
      secretText.textContent = secret; toast('Đã đổi secret. Hãy cập nhật bên nhận.', 'ok');
    }));
    const result = document.createElement('span'); result.setAttribute('role', 'status');
    actions.append(integrationButton('Gửi thử', async () => {
      result.textContent = 'Đang gửi…';
      const response = await post(`${endpoint}/test`, { url: hook.url });
      result.textContent = response.status != null ? `HTTP ${response.status} · ${response.ms} ms` : (response.error || 'Gửi thử thất bại');
    }), integrationButton('Xoá', async () => {
      if (!confirm(`Xoá webhook ${hook.url}?`)) return;
      integrationResult(await del(endpoint, { url: hook.url }));
      if (document.getElementById('accSelect-integrations').value === ownId) await loadIntegrationHooks();
    }), result);
    body.append(row);
  }
  if (!body.children.length) body.innerHTML = '<tr><td colspan="4">Chưa có webhook.</td></tr>';
}
const integrationEndpoints = [
  ['GET', '/health', 'Kiểm tra dịch vụ (public)', '—'],
  ['GET', '/accounts', 'Danh sách tài khoản', '—'],
  ['POST', '/:ownId/sendMessage', 'Gửi tin nhắn', '{threadId,type,message,quoteMsgId?}'],
  ['POST', '/:ownId/sendImage', 'Gửi ảnh', 'multipart file hoặc imageUrl; threadId,type,caption?'],
  ['POST', '/:ownId/sendImages', 'Gửi nhiều ảnh', 'multipart files hoặc imageUrls[]; threadId,type,caption?'],
  ['POST', '/:ownId/sendFile', 'Gửi tệp', 'multipart file hoặc fileUrl; threadId,type'],
  ['POST', '/:ownId/sendVideo', 'Gửi video', '{threadId,type,videoUrl,thumbnailUrl?}'],
  ['GET', '/:ownId/findUser', 'Tìm người dùng', '?phone='],
  ['GET', '/:ownId/user/:userId', 'Thông tin người dùng', '—'],
  ['POST', '/:ownId/friendRequest', 'Mời kết bạn', '{userId,message?}'],
  ['POST', '/:ownId/group', 'Tạo nhóm', '{name,members[]}'],
  ['GET', '/:ownId/group/:groupId', 'Thông tin nhóm', '—'],
  ['POST', '/:ownId/group/:groupId/members', 'Thêm thành viên', '{memberIds[]}'],
  ['GET', '/:ownId/group/:groupId/members', 'Thông tin thành viên', '—'],
  ['GET', '/:ownId/friends', 'Danh sách bạn bè', '—'],
  ['GET', '/:ownId/groups', 'Danh sách nhóm', '—'],
  ['POST', '/:ownId/usersByPhones', 'Tra cứu hàng loạt', '{phones[]}'],
  ['POST', '/updateWebhookByAccount', 'Thêm/cập nhật webhook', '{ownId,url,settings,pullMode}'],
  ['GET', '/webhooks/:ownId', 'Danh sách webhook (secret che)', '—'],
];
async function loadIntegrations() {
  await loadIntegrationHooks();
  let baseUrl = location.origin;
  const keyBox = document.getElementById('integrationKey'); keyBox.replaceChildren();
  if (me.role === 'admin') {
    const info = await j('/admin/api-info');
    if (info.error) throw new Error(info.error);
    baseUrl = info.baseUrl;
    const code = document.createElement('code'); code.textContent = info.configured ? info.masked : 'API key chưa được cấu hình';
    keyBox.append(code);
    if (info.configured) {
      let key = '';
      const reveal = async () => { key = integrationResult(await post('/admin/api-key/reveal')).key; code.textContent = key; };
      keyBox.append(integrationButton('Hiện', reveal), integrationButton('Copy', async () => { if (!key) await reveal(); await integrationCopy(key, code); }));
    }
  } else keyBox.textContent = 'Liên hệ quản trị viên để lấy API key';
  document.getElementById('integrationBase').textContent = baseUrl;
  document.getElementById('integrationEndpoints').innerHTML = integrationEndpoints.map(([method, path, description, body]) =>
    `<tr><td>${esc(method)}</td><td><code>${esc('/api' + path)}</code></td><td>${esc(description)}</td><td>${esc(body)}</td></tr>`).join('');
  const curl = document.getElementById('integrationCurl'); curl.replaceChildren();
  const shellQuote = (value) => "'" + value.replace(/'/g, "'\\''") + "'";
  integrationCode(curl, `curl ${shellQuote(baseUrl + '/api/123/sendMessage')} \\\n  -H 'X-API-KEY: YOUR_API_KEY' -H 'Content-Type: application/json' \\\n  -d '{"threadId":"456","type":"user","message":"Xin chào"}'`);
  integrationCode(curl, `curl ${shellQuote(baseUrl + '/api/accounts')} -H 'X-API-KEY: YOUR_API_KEY'`);
}
document.getElementById('accSelect-integrations').addEventListener('change', () => loadIntegrationHooks().catch((err) => toast(err.message, 'error')));
document.getElementById('integrationForm').addEventListener('submit', (event) => {
  event.preventDefault();
  withBusy(event.currentTarget, async () => {
    const ownId = selectedAccount('integrations'); if (!ownId) return;
    const url = document.getElementById('integrationUrl').value.trim();
    const r = integrationResult(await post(`/webhooks/${ownId}`, { url, pullMode: document.getElementById('integrationPull').checked }));
    if (document.getElementById('accSelect-integrations').value !== ownId) return;
    await loadIntegrationHooks();
    const created = r.webhooks.find((hook) => hook.url === url && /^[a-f0-9]{64}$/.test(hook.secret));
    if (created) {
      const box = document.getElementById('integrationNewSecret'); box.replaceChildren(); box.hidden = false;
      const warning = document.createElement('p'); warning.textContent = 'Secret mới chỉ hiển thị một lần sau khi tạo. Hãy sao chép và lưu lại an toàn.';
      box.append(warning); integrationCode(box, created.secret);
    }
    toast('Đã lưu webhook.', 'ok');
  });
});
const eventBox = document.getElementById('integrationEvents');
for (const [event, data] of [
  ['message.received', { thread: { threadId: '456', type: 'user', name: 'An', lastTs: 1730000000000, lastText: 'Xin chào', unread: 1 }, message: { msgId: '789', ts: 1730000000000, fromId: '456', fromName: 'An', isSelf: false, text: 'Xin chào' }, raw: { msgId: '789', uidFrom: '456', content: 'Xin chào', ts: 1730000000000 } }],
  ['zalo.connected', { ownId: '123' }], ['zalo.disconnected', { ownId: '123', reason: 'closed' }],
  ['webhook.test', { message: 'Tin thử từ Zalo Tool 360' }],
]) {
  const title = document.createElement('h4'); title.textContent = event; eventBox.append(title);
  integrationCode(eventBox, JSON.stringify({ event, ownId: '123', data, ts: 1730000000000 }, null, 2));
}
integrationCode(document.getElementById('integrationVerify'), `import { createHmac, timingSafeEqual } from 'node:crypto';
// rawBody: Buffer body goc; req: HTTP request; secret: chuoi hex.
const ts = req.headers['x-zalo360-timestamp'];
const signature = req.headers['x-zalo360-signature'] || '';
const expected = 'sha256=' + createHmac('sha256', secret)
  .update(ts + '.').update(rawBody).digest('hex');
const a = Buffer.from(signature), b = Buffer.from(expected);
const valid = /^\\d+$/.test(ts || '') && Math.abs(Date.now() - Number(ts)) < 300000
  && a.length === b.length && timingSafeEqual(a, b);
if (!valid) throw new Error('Invalid webhook signature');`);
