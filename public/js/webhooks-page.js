// webhooks-page.js — Quan ly webhook theo tai khoan.
let integrationLoad = 0;
async function loadIntegrationHooks() {
  const generation = ++integrationLoad;
  const ownId = document.getElementById('accSelect-webhooks').value;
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
    const secretActions = document.createElement('div'); secretActions.className = 'hook-actions'; secretCell.append(secretActions);
    secretActions.append(integrationButton('Hiện', reveal), integrationButton('Copy', async () => {
      if (!secret) await reveal();
      await integrationCopy(secret, secretText);
    }), integrationButton('Đổi secret', async () => {
      if (!confirm('Đổi secret? Bên nhận cần cập nhật secret mới ngay.')) return;
      secret = integrationResult(await post(`${endpoint}/rotate`, { url: hook.url })).secret;
      secretText.textContent = secret; toast('Đã đổi secret. Hãy cập nhật bên nhận.', 'ok');
    }));
    const result = document.createElement('span'); result.setAttribute('role', 'status');
    actions.append(integrationButton('Gửi thử', async () => {
      result.className = ''; result.textContent = 'Đang gửi…';
      let response;
      try { response = await post(`${endpoint}/test`, { url: hook.url }); }
      catch (err) { result.className = 'hook-error'; result.textContent = err.message; return; }
      result.className = response.status >= 200 && response.status < 300 ? 'hook-ok' : 'hook-error';
      result.textContent = response.status != null ? `HTTP ${response.status} · ${response.ms} ms` : (response.error || 'Gửi thử thất bại');
    }), integrationButton('Xoá', async () => {
      if (!confirm(`Xoá webhook ${hook.url}?`)) return;
      integrationResult(await del(endpoint, { url: hook.url }));
      if (document.getElementById('accSelect-webhooks').value === ownId) await loadIntegrationHooks();
    }), result);
    body.append(row);
  }
  if (!body.children.length) body.innerHTML = '<tr><td colspan="4">Chưa có webhook.</td></tr>';
}
document.getElementById('integrationForm').addEventListener('submit', (event) => {
  event.preventDefault();
  withBusy(event.currentTarget, async () => {
    const ownId = selectedAccount('webhooks'); if (!ownId) return;
    const url = document.getElementById('integrationUrl').value.trim();
    const r = integrationResult(await post(`/webhooks/${ownId}`, { url, pullMode: document.getElementById('integrationPull').checked }));
    if (document.getElementById('accSelect-webhooks').value !== ownId) return;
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

let webhookPageGeneration = 0;
async function loadWebhooksPage() {
  const generation = ++webhookPageGeneration;
  const base = await docBaseUrl(); if (generation !== webhookPageGeneration) return;
  renderWebhookDocs(base, docOwnId('webhooks'));
  await loadIntegrationHooks();
}
function renderWebhookDocs(base, ownId) {
  const [flow, urls, headers, events, verify, pull, management, help] = docLayout('webhooksDocs', 'webhooks', [['flow', 'Webhook là gì / luồng hoạt động'], ['urls', 'Yêu cầu URL'], ['headers', 'Header gửi kèm'], ['events', 'Danh sách sự kiện'], ['verify', 'Xác minh chữ ký'], ['pull', 'Chế độ pull (Apps Script)'], ['management', 'Quản lý qua API'], ['help', 'Xử lý sự cố']]);
  docText(flow, 'Khi có sự kiện, tool POST JSON tới URL của bạn. Mỗi webhook gắn với một tài khoản Zalo; một tài khoản có thể có nhiều URL và các URL push nhận song song. Thêm cùng URL sẽ cập nhật cấu hình và giữ secret; thêm URL mới sinh secret riêng. Giao diện quản lý chỉ cho chủ tài khoản hoặc admin. Secret mới hiển thị một lần sau khi tạo; có thể dùng Hiện/Copy hoặc Đổi secret khi cần.');
  docText(urls, 'Dùng URL HTTPS public; HTTP chỉ được phép nếu máy chủ bật ALLOW_HTTP_WEBHOOK=1. Chỉ cổng 80/443; không chứa username/password. DNS phải phân giải được và mọi địa chỉ trả về phải public. Chặn loopback, IP riêng, link-local, metadata, CGNAT, IPv6 local và IPv4-mapped nội bộ theo urlGuard. URL được kiểm tra lại khi gửi. Theo redirect tối đa 3 lần (mỗi bước kiểm tra lại urlGuard; 301/302/303 chuyển sang GET bỏ body như trình duyệt), nên dùng được Google Apps Script Web App.');
  docText(urls, 'Bên nhận phải trả HTTP 2xx trong 8 giây. KHÔNG retry khi lỗi; chỉ ghi log. Hãy xác minh chữ ký, lưu bền vững vào hàng đợi rồi trả 2xx nhanh, xử lý nghiệp vụ bất đồng bộ.');
  docTable(headers, [
    ['Content-Type', 'application/json', 'JSON UTF-8'], ['X-Zalo360-Event', 'message.received / zalo.connected / zalo.disconnected / webhook.test', 'Tên sự kiện'],
    ['X-Zalo360-Timestamp', 'Chuỗi số milliseconds Unix', 'Thời điểm ký/gửi, có thể khác ts trong payload'], ['X-Zalo360-Signature', 'sha256=<64 ký tự hex>', 'HMAC-SHA256 với secret riêng của URL'],
  ], ['Header', 'Giá trị', 'Ý nghĩa']);
  docTable(events, [['event', 'string', 'Có', 'Tên sự kiện'], ['ownId', 'string', 'Có', 'ID tài khoản Zalo'], ['ts', 'number', 'Có', 'Milliseconds Unix tạo payload'], ['data', 'object', 'Có', 'Dữ liệu theo sự kiện']]);
  const timestamp = 1730000000000;
  const thread = { threadId: '12345', type: 'user', name: 'An', avatar: '', lastTs: timestamp, lastText: 'Xin chào', unread: 1, lastIsSelf: false, lastFromName: 'An', lastFromId: '12345' };
  const message = { msgId: '98765', ts: timestamp, fromId: '12345', fromName: 'An', isSelf: false, msgType: 'webchat', text: 'Xin chào' };
  const raw = { msgId: '98765', cliMsgId: '54321', uidFrom: '12345', idTo: ownId, dName: 'An', ts: timestamp, msgType: 'webchat', content: 'Xin chào' };
  for (const [event, description, data, fields] of [
    ['message.received', 'Listener nhận tin, lưu thành công rồi mới gửi; gửi cả tin isSelf (tự lọc bằng data.message.isSelf). Bỏ qua tin trùng trong kho và tin được đánh dấu lịch sử. Tin gửi qua REST đã lưu có thể được gộp khi listener báo lại, nên đây không phải biên nhận cho mọi lệnh gửi.', { thread, message, raw }, [
      ['thread.threadId / type', 'string', 'ID hội thoại; user hoặc group'], ['thread.name / avatar', 'string', 'Tên và ảnh hội thoại; có thể rỗng'], ['thread.lastTs / lastText', 'number / string', 'Thời gian và nội dung tin cuối trong kho'], ['thread.unread', 'number', 'Số tin chưa đọc; tin isSelf không tăng'], ['thread.lastIsSelf', 'boolean', 'Tin cuối do chính tài khoản gửi'], ['thread.lastFromName / lastFromId', 'string', 'Người gửi tin cuối'], ['thread.infoTs', 'number, tuỳ chọn', 'Thời điểm cập nhật thông tin hội thoại'],
      ['message.msgId', 'string', 'ID tin để dedupe'], ['message.ts', 'number', 'Milliseconds Unix của tin'], ['message.fromId / fromName', 'string', 'ID và tên người gửi'], ['message.isSelf', 'boolean', 'true nếu chính tài khoản gửi'], ['message.msgType', 'string', 'Loại từ listener, có thể rỗng'], ['message.text', 'string', 'Nội dung hoặc title / description / [Đính kèm]'], ['message.attach', 'object, tuỳ chọn', 'Có khi content là object'], ['message.attach.title / href / thumb', 'string', 'Tên, link tệp/ảnh, link thumbnail; có thể rỗng. Không gửi dữ liệu nhị phân'],
      ['raw.msgId / cliMsgId / uidFrom / idTo / dName / ts / msgType', 'string | number | boolean, tuỳ chọn', 'Chỉ giữ field primitive có trong raw.data; không phải toàn bộ sự kiện gốc'], ['raw.content', 'string | object, tuỳ chọn', 'Nếu object: chỉ giữ title, description, href, thumb dạng string'],
    ]],
    ['zalo.connected', 'Adapter phát sự kiện kết nối Zalo thành công.', { ownId }, [['data.ownId', 'string', 'ID tài khoản vừa kết nối (zca adapter hiện tại)']]],
    ['zalo.disconnected', 'Listener Zalo đóng kết nối; không khẳng định mọi thao tác logout đều phát sự kiện này.', { ownId, reason: 'closed' }, [['data.ownId', 'string', 'ID tài khoản'], ['data.reason', 'string', 'zca adapter hiện tại phát closed']]],
    ['webhook.test', 'Bấm Gửi thử trên bảng; gửi cả với URL bật pull mode.', { message: 'Tin thử từ Zalo Tool 360' }, [['data.message', 'string', 'Tin thử từ Zalo Tool 360']]],
  ]) {
    const h = document.createElement('h4'); h.textContent = event; events.append(h); docText(events, description);
    docTable(events, fields, ['Trường', 'Kiểu', 'Mô tả']); integrationCode(events, JSON.stringify({ event, ownId, data, ts: timestamp }, null, 2));
  }
  docText(events, 'Ví dụ biến thể đính kèm (thay message và raw.content trong message.received); attach.href/thumb chỉ là link, không có file trong payload:');
  integrationCode(events, JSON.stringify({ message: { ...message, text: 'Ảnh', attach: { title: 'Ảnh', href: 'https://example.com/photo.jpg', thumb: 'https://example.com/thumb.jpg' } }, raw: { ...raw, content: { title: 'Ảnh', description: '', href: 'https://example.com/photo.jpg', thumb: 'https://example.com/thumb.jpg' } } }, null, 2));
  docText(verify, 'Công thức: "sha256=" + HMAC-SHA256(secret, timestamp + "." + rawBody) dạng hex. Secret được dùng như chuỗi hex, KHÔNG decode. rawBody phải là byte gốc, không JSON.stringify lại object đã parse. Kiểm tra timestamp dạng số và độ lệch ≤5 phút (300000 ms), so sánh chữ ký an toàn; lưu message.msgId để chặn phát lại trong cửa sổ hợp lệ. Secret nên lấy từ biến môi trường hoặc kho bí mật.');
  docText(verify, 'Node.js / Express — đặt route raw trước express.json(); ví dụ dùng Express sẵn có của ứng dụng nhận:');
  integrationCode(verify, `import express from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
const app = express();
app.post('/webhook', express.raw({type: 'application/json'}), (req, res) => {
  const ts = req.get('X-Zalo360-Timestamp') || '';
  const signature = req.get('X-Zalo360-Signature') || '';
  const expected = 'sha256=' + createHmac('sha256', process.env.WEBHOOK_SECRET)
    .update(ts + '.').update(req.body).digest('hex');
  const a = Buffer.from(signature), b = Buffer.from(expected);
  if (!/^\\d+$/.test(ts) || Math.abs(Date.now() - Number(ts)) > 300000 ||
      a.length !== b.length || !timingSafeEqual(a, b)) return res.sendStatus(401);
  const payload = JSON.parse(req.body.toString('utf8'));
  // Luu payload vao hang doi ben vung truoc khi tra 204.
  console.log(payload.event);
  res.sendStatus(204);
});
app.use(express.json());
app.listen(3000);`);
  docText(verify, 'n8n Code node — Webhook node cần bật Raw Body. Repo không chứa cấu hình n8n nên không xác nhận được tên option, vị trí byte gốc hay quyền dùng crypto theo phiên bản. Đoạn sau giả định bạn đã chuyển byte gốc thành bodyBase64, headers thành object chữ thường, secret từ credential an toàn; không dùng object JSON đã parse để dựng lại body. Cần cho phép crypto trong môi trường Code node. Chỉ trả 2xx ở Respond to Webhook sau khi xác minh và lưu thành công.');
  integrationCode(verify, `const { createHmac, timingSafeEqual } = require('crypto');
const item = $input.first().json;
const raw = Buffer.from(item.bodyBase64, 'base64');
const ts = item.headers['x-zalo360-timestamp'] || '';
const sig = item.headers['x-zalo360-signature'] || '';
const expected = 'sha256=' + createHmac('sha256', item.secret)
  .update(ts + '.').update(raw).digest('hex');
const a = Buffer.from(sig), b = Buffer.from(expected);
if (!/^\\d+$/.test(ts) || Math.abs(Date.now() - Number(ts)) > 300000 ||
    a.length !== b.length || !timingSafeEqual(a, b)) throw new Error('Invalid signature');
return [{ json: JSON.parse(raw.toString('utf8')) }];`);
  docText(verify, 'PHP — đọc php://input trước khi parse:');
  integrationCode(verify, `<?php
$raw = file_get_contents('php://input');
$ts = $_SERVER['HTTP_X_ZALO360_TIMESTAMP'] ?? '';
$sig = $_SERVER['HTTP_X_ZALO360_SIGNATURE'] ?? '';
$expected = 'sha256=' . hash_hmac('sha256', $ts . '.' . $raw, getenv('WEBHOOK_SECRET'));
if (!preg_match('/^\\d+$/D', $ts) || abs(microtime(true) * 1000 - (float)$ts) > 300000
    || !hash_equals($expected, $sig)) { http_response_code(401); exit; }
$payload = json_decode($raw, true, 512, JSON_THROW_ON_ERROR);
// Luu vao hang doi ben vung.
http_response_code(204);`);
  docText(verify, 'Python — hàm thuần; truyền raw bytes và headers từ HTTP framework bạn dùng:');
  integrationCode(verify, `import hashlib, hmac, json, os, time

def verify_webhook(raw_body, headers):
    ts = headers.get('X-Zalo360-Timestamp', '')
    sig = headers.get('X-Zalo360-Signature', '')
    if not ts.isascii() or not ts.isdigit() or abs(time.time() * 1000 - int(ts)) > 300000:
        raise ValueError('Invalid timestamp')
    expected = 'sha256=' + hmac.new(os.environ['WEBHOOK_SECRET'].encode(),
        ts.encode() + b'.' + raw_body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected.encode(), sig.encode()):
        raise ValueError('Invalid signature')
    return json.loads(raw_body)`);
  docText(pull, 'Pull là tool kéo task TỪ URL của bạn: theo TASK_PULL_INTERVAL_MS (mặc định 15000 ms, tối thiểu 5000 ms), mỗi webhook pull có jitter 0–499 ms. Tool POST {ownId,event:"pull",ts} với Content-Type application/json; không kèm ba header chữ ký/event/timestamp của push. Timeout 10 giây, kiểm tra lại URL mỗi vòng. Theo redirect tối đa 3 lần (mỗi bước kiểm tra lại urlGuard; 301/302/303 chuyển sang GET bỏ body như trình duyệt), nên dùng được Google Apps Script Web App. URL pull không nhận push tự động, nhưng Gửi thử vẫn gửi webhook.test có chữ ký.');
  integrationCode(pull, JSON.stringify({ ownId, event: 'pull', ts: timestamp }, null, 2));
  docText(pull, 'Endpoint của bạn trả HTTP 2xx và mảng JSON tác vụ (không bọc trong tasks hoặc data). Tool đọc text rồi chỉ xét 256 KiB đầu để parse, không phải giới hạn streaming cứng. Từng task được thực thi tuần tự; kết quả chỉ ghi log, không POST trả kết quả hay xác nhận task. Bên bạn cần quản lý việc lấy task để tránh thực thi lại. Vòng trước chưa xong thì vòng sau được bỏ qua (không chồng vòng).');
  integrationCode(pull, JSON.stringify([{ action: 'sendMessage', params: { threadId: '12345', type: 'user', message: 'Xin chào từ hàng đợi' } }], null, 2));
  docText(pull, 'Whitelist action: sendMessage, sendImages, sendFile, sendVideo, findUser, getUserInfo, sendFriendRequest, createGroup, getGroupInfo, addUserToGroup, getAllFriends, getAllGroups, getGroupMembersInfo, getMultiUsersByPhones. params theo hàm service, không phải luôn giống REST: sendImages dùng imageUrls; createGroup dùng members; addUserToGroup dùng groupId/memberIds. params.ownId (nếu có) bị bỏ qua: task luôn chạy trên tài khoản gắn với webhook.');
  docText(pull, 'Dùng khi bạn muốn Apps Script doPost trả task đang chờ (ví dụ hàng đợi trong Sheet). Dùng thẳng URL /exec của Apps Script Web App (triển khai "Anyone"): tool POST tới /exec (doPost chạy), rồi theo redirect 302 sang script.googleusercontent.com để đọc JSON trả về. Pull không thay thế endpoint nhận sự kiện và không có chữ ký push để xác minh.');
  docText(management, 'Mọi lệnh dưới dùng API key có quyền toàn bộ tài khoản. settings chỉ được lưu; dispatcher hiện không dùng để lọc event. Thêm URL trùng cập nhật settings/pullMode và giữ secret. Chỉ secret của URL tạo mới được trả đầy đủ; GET che thành •••• + 4 ký tự cuối.');
  integrationCode(management, docCurl(base, '/api/updateWebhookByAccount', 'POST', { ownId, url: 'https://example.com/webhook', settings: {}, pullMode: false }));
  docTable(management, [['ownId', 'string', 'Có', '1–32 chữ số'], ['url', 'string', 'Có', 'URL public, HTTPS theo urlGuard'], ['settings', 'object', 'Không', 'Mặc định {}'], ['pullMode', 'boolean', 'Không', 'Mặc định false']]);
  integrationCode(management, JSON.stringify({ success: true, webhooks: [{ url: 'https://example.com/webhook', settings: {}, pullMode: false, secret: 'a'.repeat(64) }] }, null, 2));
  integrationCode(management, docCurl(base, `/api/webhooks/${ownId}`));
  integrationCode(management, JSON.stringify({ success: true, webhooks: [{ url: 'https://example.com/webhook', settings: {}, pullMode: false, secret: '••••aaaa' }] }, null, 2));
  docText(management, 'Các secret trên là minh hoạ. Hiện/Copy/Đổi secret, Gửi thử, Xoá dùng phiên đăng nhập qua công cụ ở đầu trang; REST bên ngoài chỉ có hai endpoint quản lý nêu trên.');
  docTable(help, [
    ['DNS', 'Tên miền sai, chưa có bản ghi hoặc DNS lỗi', 'Kiểm tra DNS public của hostname'], ['SSRF / URL bị chặn', 'HTTP chưa cho phép, cổng lạ, userinfo hoặc IP nội bộ', 'Dùng HTTPS public cổng 443, bỏ userinfo; kiểm tra mọi IP DNS'],
    ['Redirect / fetch failed', 'Redirect quá 3 lần, redirect tới URL bị chặn, hoặc lỗi TLS/mạng', 'Dùng URL đích cuối cùng, kiểm tra chứng chỉ'], ['Timeout', 'Bên nhận không trả kịp 8 giây', 'Lưu hàng đợi rồi trả nhanh; không retry tự động'], ['HTTP 4xx', 'Sai đường dẫn, xác thực hoặc chữ ký', 'Kiểm tra URL, secret, raw body và timestamp milliseconds'], ['HTTP 5xx', 'Bên nhận lỗi', 'Xem log bên nhận và xử lý queue'], ['Nhận trùng', 'Nhiều webhook, nguồn bên ngoài hoặc phát lại', 'Dedupe bằng message.msgId, nên ghép ownId và threadId trong kho nhiều tài khoản'], ['Không nhận sự kiện', 'Pull bật, tin lịch sử/trùng hoặc tài khoản ngắt', 'Kiểm tra chế độ Push, trạng thái Zalo và log; thử Gửi thử'],
  ], ['Biểu hiện', 'Nguyên nhân', 'Cách sửa']);
  docText(help, 'Gửi thử hiện HTTP + thời gian ms khi có response (2xx xanh, khác đỏ). Nếu lỗi mạng/URL xảy ra trước response thì server chỉ trả error, không có HTTP đích hoặc ms để hiển thị. Đổi secret cần cập nhật phía nhận ngay.');
}
document.getElementById('accSelect-webhooks').addEventListener('change', () => loadWebhooksPage().catch((err) => toast(err.message, 'error')));
