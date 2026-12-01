# Zalo Tool 360

Hệ thống quản lý nhiều tài khoản Zalo qua web — REST API gửi tin/ảnh/video/file, quản lý bạn bè & nhóm, webhook, và cơ chế **pull task** cho Google Apps Script. Ưu tiên **bảo mật** và **kiểm soát tuyệt đối** trên tính năng.

> ⚠️ **Lưu ý quan trọng.** Lớp Zalo dùng thư viện `zca-js` — API **không chính thức**, hoạt động bằng cách giả lập Zalo Web. Việc tự động hoá tài khoản Zalo cá nhân **vi phạm điều khoản của Zalo** và tài khoản có thể bị khoá. Thư viện phải chạy theo mỗi khi Zalo đổi giao thức. `zca-js` được **cô lập sau một adapter** (`api/zalo/adapter.js`) nên có thể thay bằng **Zalo Official Account API** sau này mà chỉ đổi 1 file — xem mục [Đổi sang OA API](#đổi-sang-zalo-oa-api).

---

## Kiến trúc

```
                  ┌─────────── nginx (TLS, :443) ───────────┐
Internet ────────►│  /  → 127.0.0.1:3000   /ws → 127.0.0.1:3000 │
                  └─────────────────┬───────────────────────┘
                                    │ (chỉ bind localhost)
                          ┌─────────▼──────────┐
                          │   app (Docker)     │  non-root, mem/pids limit
                          │  ┌──────────────┐  │
   routes-auth ──┐        │  │  server.js   │  │
   routes-users ─┼─mount─►│  └──────┬───────┘  │
   routes-ui  ───┤        │    zaloService     │  ── gọi qua ──┐
   routes-api ───┘        │         │          │               ▼
                          │   adapter.js  ◄──── zca-adapter.js (chỉ file này import zca-js)
                          └────────────────────┘
```

**Nguyên tắc adapter:** core (routes, zaloService, taskPuller) **không bao giờ** import `zca-js` — chỉ gọi qua `getAdapter()`. ESLint `no-restricted-imports` enforce điều này.

### Thư mục

| Đường dẫn | Vai trò |
|---|---|
| `server.js` | Bootstrap Express + session + WebSocket, nạp lại session Zalo lúc boot |
| `api/zalo/adapter.js` | Interface + registry + `AdapterError` + `withTimeout` |
| `api/zalo/zca-adapter.js` | Implement bằng zca-js: QR login, circuit-breaker, lưu cred |
| `api/zalo/mock-adapter.js` | Adapter giả lập để test (`ZALO_ADAPTER=mock`) |
| `core/zaloService.js` | Business layer, validate input, gọi adapter |
| `core/taskPuller.js` | Pull task định kỳ (whitelist action, re-check SSRF) |
| `core/webhooksStore.js` | Lưu/dispatch webhook |
| `lib/urlGuard.js` | Chống SSRF (webhook/proxy/media) |
| `lib/config.js` `lib/jsonStore.js` `lib/helpers.js` `lib/proxyService.js` `lib/logStore.js` | Tiện ích nền |
| `lib/mailer.js` | Gửi email qua SMTP (nodemailer) + mẫu mail đặt lại mật khẩu |
| `routes/*` | auth / users / ui / features (tính năng Zalo cho session) / api + middleware phân quyền |
| `routes/reset-store.js` | Token quên mật khẩu: lưu hash, hết hạn, dùng một lần |
| `ws/wsHub.js` | WebSocket (QR/status realtime) — auth bằng ticket 1 lần |
| `public/*` | UI tĩnh (login, admin, reset-password) |

---

## Chạy nhanh (Docker)

```bash
cp env.example .env
# Sinh secret:
#   SESSION_SECRET:  openssl rand -hex 32
#   API_KEY:         openssl rand -hex 24
# Sửa .env với giá trị thật, đổi ADMIN_PASSWORD.
nano .env

# BẮT BUỘC chạy 1 lần: cấp quyền thư mục dữ liệu cho user node (UID 1000).
# Bỏ qua bước này sẽ gặp lỗi EACCES khi lưu cookie đăng nhập Zalo.
./setup.sh

docker compose up -d --build
docker compose logs -f app
```

> **Lỗi `EACCES ... /app/cookies/...` khi đăng nhập?** Thư mục `cookies/`/`zalo_data/` trên host đang thuộc `root`, nhưng container chạy user `node` (UID 1000). Chạy `./setup.sh` (hoặc `sudo chown -R 1000:1000 cookies zalo_data`) rồi thử lại.

App lắng nghe `127.0.0.1:3000` (không lộ ra ngoài). Trỏ nginx sang cổng này — xem `nginx/nginx.conf.example`.

### Chạy dev không Docker

```bash
npm install
cp env.example .env   # điền SESSION_SECRET tối thiểu
node server.js
# hoặc test không cần Zalo thật:
ZALO_ADAPTER=mock node server.js
```

### Đăng nhập lần đầu

1. Mở `https://<domain>/login.html`, đăng nhập bằng `ADMIN_USERNAME`/`ADMIN_PASSWORD` trong `.env` (super-admin ảo `_env_admin`).
2. Vào mục **Tài khoản Zalo** → bấm **Tạo mã QR đăng nhập** → quét mã QR bằng Zalo trên điện thoại.
3. Sau khi kết nối, dùng REST `/api/*` (kèm header `X-API-KEY`) để gửi tin.

---

## Tính năng Zalo

Toàn bộ tính năng dùng được theo **2 kênh**: giao diện web (đăng nhập session, phân quyền theo user) và REST API `/api/*` (header `X-API-KEY`, cho tích hợp ngoài như Google Apps Script).

| Nhóm (module) | Tính năng | UI web | REST API |
|---|---|---|---|
| `message` | Gửi tin nhắn văn bản (cá nhân/nhóm), tự tìm ID từ SĐT | ✅ mục **Gửi tin nhắn** | `POST /api/:ownId/sendMessage` |
| `message` | Gửi ảnh (URL hoặc upload), nhiều ảnh, file, video | ✅ ảnh theo URL | `sendImage` `sendImages` `sendFile` `sendVideo` |
| `friends` | Tìm người dùng theo SĐT, tra cứu hàng loạt | ✅ mục **Bạn bè** | `GET /api/:ownId/findUser`, `POST /api/:ownId/usersByPhones` |
| `friends` | Gửi lời mời kết bạn (kèm lời chào), xem danh sách bạn bè | ✅ | `POST /api/:ownId/friendRequest`, `GET /api/:ownId/friends` |
| `groups` | Danh sách nhóm, tạo nhóm (thành viên nhập SĐT hoặc ID) | ✅ mục **Nhóm** | `POST /api/:ownId/group`, `GET /api/:ownId/groups` |
| `groups` | Thêm thành viên vào nhóm, xem thành viên, thông tin nhóm | ✅ | `/api/:ownId/group/:groupId[/members]` |
| — | Quản lý tài khoản Zalo: đăng nhập QR, reconnect, logout, xóa | ✅ | `GET /api/accounts` |
| — | Webhook sự kiện (connected/disconnected/message) + pull task cho Apps Script | ✅ | `POST /api/updateWebhookByAccount` |

## Giao diện web

Bố cục sidebar, mỗi mục là một trang riêng (điều hướng bằng `#hash`, F5 giữ nguyên vị trí). Mục nào hiện ra phụ thuộc vai trò và module được cấp.

Ngoài trang quản trị còn có 2 trang công khai: `login.html` (đăng nhập / đăng ký / quên mật khẩu) và `reset-password.html` (đặt mật khẩu mới từ link email).

| Nhóm | Mục | Ai thấy | Nội dung |
|---|---|---|---|
| Vận hành | **Tài khoản Zalo** | mọi user | Tạo mã QR đăng nhập, bảng tài khoản kèm trạng thái kết nối/proxy, nút kết nối lại & xóa |
| Vận hành | **Gửi tin nhắn** | module `message` | Gửi text/ảnh theo ID hoặc SĐT, chọn cá nhân/nhóm |
| Vận hành | **Bạn bè** | module `friends` | Danh bạ có ô lọc, nút **Nhắn tin** điền sẵn ID sang trang gửi tin, gửi lời mời kết bạn |
| Vận hành | **Nhóm** | module `groups` | Danh sách nhóm, xem/thêm thành viên, tạo nhóm mới |
| Tích hợp | **API** | mọi user | Key (admin), base URL, ownId và tài liệu REST |
| Tích hợp | **Webhook** | mọi user | Quản lý URL/secret, gửi thử, tài liệu sự kiện/chữ ký/pull |
| Quản trị | **Người dùng** | chỉ admin | Tạo user (duyệt sẵn), duyệt/khóa, cấp-thu quyền admin, tích chọn module, sửa email, đặt lại mật khẩu, xóa |
| Quản trị | **Proxy** | chỉ admin | Thêm/xóa proxy, xem mức sử dụng `used/capacity` và account đang gán |
| Cá nhân | **Thông tin tài khoản** | mọi user | Hồ sơ (vai trò, module được cấp, phạm vi account), email khôi phục, tự đổi mật khẩu (bắt buộc nhập mật khẩu cũ) |
| Cá nhân | **Nhật ký** | mọi user | Log hệ thống, tự động cập nhật 5s (tắt được), dòng lỗi tô đỏ |

Chi tiết triển khai: trang admin nằm trong DOM có `data-admin`, bị **gỡ khỏi DOM** ngay khi khởi tạo nếu user không phải admin (không chỉ ẩn bằng CSS); `showPage()` đưa hash lạ về trang mặc định. Server vẫn là nơi chặn thật sự — UI chỉ giấu cho gọn.

## Phân quyền người dùng

| Vai trò | Quyền |
|---|---|
| `admin` | Thấy & thao tác **mọi** tài khoản Zalo, toàn bộ tính năng, quản lý người dùng (duyệt/khóa/cấp quyền/module/đổi mật khẩu/xóa), quản lý proxy |
| `user` | Chỉ thấy & thao tác tài khoản Zalo **do chính mình thêm** (lọc theo `ownerUserId`), log cũng lọc theo account của mình; chỉ dùng được các **module được cấp** |

- **Phân quyền theo tính năng (module):** admin tích chọn `Tin nhắn` / `Bạn bè` / `Nhóm` cho từng user trong mục **Người dùng**. Tích đủ = toàn quyền (`modules: null`); bỏ tích = mục biến mất khỏi thanh điều hướng của user **và** server chặn 403 (`MODULE_FORBIDDEN`).
- Quyền có hiệu lực **ngay lập tức**: mỗi request nạp lại user từ store — đổi role/module/khóa user không cần chờ user đăng nhập lại; user bị khóa sẽ bị hủy phiên ở request kế tiếp.
- Luồng vào hệ thống, chọn 1 trong 2:
  - **Tự đăng ký:** người mới **Đăng ký** trên `login.html` → trạng thái `pending` (chưa đăng nhập được) → admin vào mục **Người dùng** bấm **Duyệt**.
  - **Admin tạo sẵn:** mục **Người dùng** → form *Tạo người dùng mới* (`POST /users`) → tài khoản `approved` ngay, đăng nhập được luôn.
- Super-admin dự phòng cấu hình qua `ADMIN_USERNAME`/`ADMIN_PASSWORD` trong `.env` (id ảo `_env_admin`, không nằm trong `users.json`; đổi mật khẩu bằng cách sửa `.env` rồi restart).
- **Tự đổi mật khẩu:** mọi user vào mục **Thông tin tài khoản** (`POST /api/auth/change-password`) — bắt buộc nhập đúng mật khẩu hiện tại, mật khẩu mới ≥6 ký tự.
- **Quên mật khẩu (qua email):** xem mục [Quên mật khẩu & SMTP](#quên-mật-khẩu--smtp) bên dưới.
- Chốt an toàn: admin **không tự hạ quyền/xóa chính mình** (tránh mất quyền quản trị ngoài ý muốn); tài khoản `_env_admin` không sửa/xóa được qua API.

## Quên mật khẩu & SMTP

Người dùng tự đặt lại mật khẩu qua email, không cần admin can thiệp.

**Bật tính năng:** điền `SMTP_HOST` và `APP_URL` trong `.env` rồi restart. Thiếu một trong hai → tính năng **tự tắt an toàn**: nút "Quên mật khẩu" bị ẩn khỏi trang đăng nhập, API trả 503 `MAIL_DISABLED`, app vẫn chạy bình thường và admin vẫn đặt lại mật khẩu thủ công được.

```bash
APP_URL=https://tool.example.com     # URL thật người dùng truy cập — dùng dựng link trong email
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587                        # 587 = STARTTLS | 465 = SSL (kèm SMTP_SECURE=1)
SMTP_USER=nguoigui@example.com
SMTP_PASS=app_password_16_ky_tu      # Gmail: PHẢI dùng App password, không dùng mật khẩu thường
SMTP_FROM=Zalo Tool 360 <nguoigui@example.com>
RESET_TOKEN_TTL_MIN=30               # hạn dùng của link (phút)
```

> **Gmail:** bật xác thực 2 bước rồi tạo App password tại https://myaccount.google.com/apppasswords — mật khẩu Gmail thường luôn bị từ chối.

**Luồng hoạt động:** user bấm *Quên mật khẩu* trên `login.html` → nhập email → nhận mail chứa link `/reset-password.html?token=...` → đặt mật khẩu mới → đăng nhập lại.

**Điều kiện dùng được:** tài khoản phải có email (khai lúc đăng ký, tự thêm ở mục **Thông tin tài khoản**, hoặc admin điền hộ bằng nút *Sửa email* trong mục **Người dùng**) và ở trạng thái `approved`.

**Biện pháp bảo mật:**

| Rủi ro | Cách xử lý |
|---|---|
| Dò xem email nào có trong hệ thống | Email tồn tại hay không đều trả **cùng một thông báo**; tài khoản `pending` cũng không nhận mail |
| Lộ file dữ liệu → chiếm tài khoản | File `zalo_data/password_resets.json` chỉ lưu **SHA-256 hash** của token, không lưu token gốc |
| Link bị dùng lại | Token **dùng một lần**, xóa ngay sau khi đổi mật khẩu thành công |
| Link cũ còn hiệu lực sau khi đã đổi mật khẩu | Đổi mật khẩu, admin reset, hoặc khóa/xóa user đều **hủy toàn bộ token đang chờ** của user đó |
| Spam gửi mail | Dùng chung `loginRateLimiter`: 10 lần / 15 phút / IP |
| Chiếm tài khoản bằng cách đổi email | Đổi email **bắt buộc nhập mật khẩu**; mỗi email chỉ gắn được một tài khoản |
| Token sống mãi | Hết hạn theo `RESET_TOKEN_TTL_MIN` (mặc định 30 phút), bản ghi hết hạn bị dọn mỗi lần đọc/ghi |
| Lộ PII trong log | Log chỉ ghi email đã che dạng `ngu***@example.com`, không bao giờ ghi `SMTP_PASS` |

## Proxy — chống trùng IP

- Admin khai báo pool proxy (`http://user:pass@host:port`) trong mục **Proxy** trên UI (lưu `zalo_data/proxies.json`).
- Khi thêm tài khoản Zalo mới, hệ thống **tự gán proxy còn trống ít tải nhất**. Mỗi proxy phục vụ tối đa **`MAX_ACCOUNTS_PER_PROXY` (mặc định 3) tài khoản** — hết chỗ trên mọi proxy thì từ chối đăng nhập (HTTP 409 `PROXY_FULL`) cho tới khi thêm proxy mới.
- Gán account→proxy là **cố định** (`zalo_data/proxy_assignments.json`): reconnect và restart server đều dùng lại đúng proxy cũ, tránh account bị đổi IP liên tục (dễ bị Zalo nghi ngờ).
- Đang chờ quét QR cũng **giữ chỗ** trên proxy (TTL 10 phút) để 2 người thêm account cùng lúc không vượt giới hạn.
- Xóa account → trả slot proxy; xóa proxy → các account đang gán sẽ kết nối không qua proxy ở lần kết nối lại sau.
- Admin có thể chỉ định proxy cụ thể khi thêm account (body `{proxy}` của `POST /accounts/login`) — vẫn phải nằm trong pool và còn chỗ; user thường luôn được gán tự động.

---

## REST API (header `X-API-KEY` bắt buộc)

Mở trang [API](/admin.html#api) trong nhóm **Tích hợp** để quản lý key, copy base URL/ownId và đọc tài liệu từng endpoint, curl, n8n, Apps Script, Node.js. Hash cũ `#integrations` tự chuyển sang `#api`.

Key có quyền trên **mọi tài khoản**; không đưa vào frontend/public. Thiếu/sai key: HTTP 401 `BAD_API_KEY`; chưa cấu hình: 503 `NO_API_KEY`. Giới hạn 120 request/60 giây/IP sau xác thực, vượt mức: 429 `RATE_LIMITED`. `/api/health` public, không chịu giới hạn này.

| Method | Path | Body |
|---|---|---|
| GET | `/api/health` | *(public, không cần key)* |
| GET | `/api/accounts` | — |
| POST | `/api/:ownId/sendMessage` | `{threadId,type,message,quoteMsgId?}` |
| POST | `/api/:ownId/sendImage` | multipart `file` hoặc `{imageUrl}` + `{threadId,type,caption?}` |
| POST | `/api/:ownId/sendImages` | multipart lặp field `files` (tối đa 10 file) hoặc JSON `{threadId,type,imageUrls:[] ,caption?}` |
| POST | `/api/:ownId/sendFile` | multipart `file` hoặc `{fileUrl}` |
| POST | `/api/:ownId/sendVideo` | `{threadId,type,videoUrl,thumbnailUrl?}` |
| GET | `/api/:ownId/findUser?phone=` | — |
| GET | `/api/:ownId/user/:userId` | — |
| POST | `/api/:ownId/friendRequest` | `{userId,message?}` |
| POST | `/api/:ownId/group` | `{name,members[]}` |
| GET/POST | `/api/:ownId/group/:groupId[/members]` | `{memberIds[]}` |
| GET | `/api/:ownId/friends` \| `/groups` | — |
| POST | `/api/:ownId/usersByPhones` | `{phones[]}` |
| POST | `/api/updateWebhookByAccount` | `{ownId,url,settings?,pullMode?}` |
| GET | `/api/webhooks/:ownId` | Danh sách, secret bị che |

`type ∈ {user, group}` (mặc định `user`). `ownId`: 1–32 chữ số; threadId/userId/groupId/member: 5–20 chữ số. SĐT bỏ khoảng trắng, dấu `.`, `+`, `-`, đổi đầu `0` thành `84`, rồi kiểm tra 8–15 chữ số. Upload mỗi file tối đa `MAX_UPLOAD_BYTES` (mặc định 25 MiB).

Hàm nghiệp vụ trả `{success:true,data}`; accounts dùng `{success:true,accounts}`, webhook dùng `{success:true,webhooks}`, health dùng `{success:true,status,ts}`. AdapterError trả HTTP 400 `{success:false,error,code}` (kể cả Zalo `RATE_LIMITED`); lỗi khác trong handler trả 500 `INTERNAL`. ownId sai định dạng và lỗi multer qua middleware chung không có `code`. Các dữ liệu người dùng/nhóm từ zca-js không có schema cố định trong repo.

---

## Bảo mật đã triển khai

- **Không port nào ra internet** ngoài nginx: compose bind `127.0.0.1:3000`.
- **Bỏ hoàn toàn noVNC/Selenium** (lỗ hổng bị khai thác ở bản cũ) — đăng nhập QR render thẳng ra web qua WebSocket.
- **Container non-root** (`USER node`), `cap_drop: ALL`, `no-new-privileges`, `mem_limit` + `pids_limit`.
- Chỉ mount `cookies/` + `zalo_data/`; **không** mount source hay docker socket.
- **Chống SSRF** (`lib/urlGuard.js`): webhook/proxy/media resolve DNS, chặn IP nội bộ + `169.254.169.254`; webhook/pull theo tối đa 3 redirect và kiểm tra lại từng bước, media không follow redirect.
- **taskPuller** chỉ chạy action trong **whitelist**, re-check URL mỗi vòng (chống DNS rebinding), giới hạn kích thước response.
- **Path traversal**: `ownId` validate `^\d+$`, cred file resolve + kiểm tra không thoát `cookies/`.
- Cookie Zalo lưu `chmod 600`, atomic write, **không log**, `.gitignore` + `.dockerignore`.
- bcrypt (cost 12), `SESSION_SECRET` bắt buộc, session `regenerate` sau login (chống fixation), cookie `httpOnly`+`sameSite:lax`+`secure:auto`.
- Rate limit login + API, log login thất bại (có IP), so sánh API key `timingSafeEqual`.
- helmet + CSP, tắt `X-Powered-By`, không trả stack trace ở production.
- Upload: multer giới hạn kích thước/số lượng, mimetype ảnh whitelist, tên ngẫu nhiên, xoá temp trong `finally`; ảnh re-encode bằng sharp.
- Circuit-breaker: 5 lần rớt/5 phút → `suspended`, ngừng auto-reconnect (tránh Zalo khoá tài khoản).

---

## ✅ Checklist hardening trước production

- [ ] `.env` đã điền `SESSION_SECRET` (≥32 byte ngẫu nhiên) và `API_KEY` mạnh; **đã đổi** `ADMIN_PASSWORD`.
- [ ] `.env`, `cookies/`, `zalo_data/` **không** nằm trong git (`git status` sạch).
- [ ] `docker compose config` xác nhận cổng bind `127.0.0.1`, có `mem_limit`/`pids_limit`.
- [ ] nginx TLS đã cấu hình (Let's Encrypt), HTTP→HTTPS redirect, HSTS bật.
- [ ] Container chạy `USER node` (kiểm tra `docker exec zalo-tool-360 whoami` → `node`).
- [ ] `npm audit` sạch (`0 vulnerabilities`).
- [ ] Firewall host chỉ mở 80/443/22 — **không** mở 3000 ra ngoài.
- [ ] `ALLOW_HTTP_WEBHOOK=0`, `ALLOW_PRIVATE_PROXY=0` (trừ khi thật sự cần).
- [ ] (Khuyến nghị) cân nhắc mã hoá at-rest cookie Zalo nếu nhiều người dùng chung máy.

---

## Đổi sang Zalo OA API

`zaloService`/routes chỉ gọi interface trong `api/zalo/adapter.js`. Để chuyển sang API chính thức:

1. Viết `api/zalo/oa-adapter.js` implement đủ các method (`sendText`, `findUserByPhone`, …) theo typedef trong `adapter.js`.
2. Đổi 1 dòng trong `server.js`: `setAdapter(createOaAdapter())`.
3. Các tính năng không có ở OA API (kết bạn cá nhân, tạo nhóm cá nhân) sẽ ném `AdapterError('PERMISSION_DENIED', ...)`.

Không phải viết lại routes, auth, webhook, taskPuller hay UI.

---

## Kiểm thử

```bash
# Smoke test toàn bộ auth/phân quyền/SSRF không cần Zalo thật:
ZALO_ADAPTER=mock SESSION_SECRET=$(openssl rand -hex 32) API_KEY=test ADMIN_USERNAME=admin ADMIN_PASSWORD=admin123 node server.js
```

## Webhook và chữ ký

Vào trang [Webhook](/admin.html#webhooks) trong nhóm **Tích hợp** để thêm URL theo tài khoản, gửi thử (HTTP + ms), xem/copy/đổi secret hoặc xoá. Tài liệu trên trang có mục lục, payload sự kiện và ví dụ xác minh chữ ký Node.js/Express, n8n, PHP, Python.
Mỗi webhook có secret ngẫu nhiên 32 byte dạng hex. Webhook cũ được tự bổ sung
secret khi đọc lần đầu. GET chỉ trả `••••` và 4 ký tự cuối; khi tạo mới trả đầy đủ
một lần. Cập nhật URL đã tồn tại giữ nguyên secret. Đổi secret cần cập nhật bên nhận.
Chế độ pull (Apps Script) không nhận push tự động; nút **Gửi thử** vẫn hoạt động.

Sự kiện: `message.received`, `zalo.connected`, `zalo.disconnected`, `webhook.test`.
Tin nhắn chỉ gửi sau khi lưu thành công và không trùng; có gửi tin của chính tài
khoản (`message.isSelf: true`) để bên nhận tự lọc. Tin được đánh dấu lịch sử không
được push. Các URL nhận song song, lỗi chỉ ghi log, không có cơ chế retry.

```json
{
  "event": "message.received",
  "ownId": "123",
  "data": {
    "thread": {"threadId":"456","type":"user","name":"An","lastTs":1730000000000,"lastText":"Xin chào","unread":1},
    "message": {"msgId":"789","ts":1730000000000,"fromId":"456","fromName":"An","isSelf":false,"text":"Xin chào"},
    "raw": {"msgId":"789","uidFrom":"456","content":"Xin chào","ts":1730000000000}
  },
  "ts": 1730000000000
}
```

`raw` chỉ giữ các trường tin nhắn cần thiết; nội dung đính kèm chỉ gồm
`title`, `description`, `href`, `thumb`. Các event kết nối có `data.ownId`
(và `data.reason` khi ngắt); `webhook.test` có
`data: {"message":"Tin thử từ Zalo Tool 360"}`.

Header gửi kèm:

- `X-Zalo360-Event`: tên event.
- `X-Zalo360-Timestamp`: thời gian gửi, milliseconds.
- `X-Zalo360-Signature`: `sha256=<HMAC-SHA256(secret, timestamp + "." + body)>`.

Dùng secret như chuỗi hex (không decode thành Buffer). Verify trên **body gốc**,
trước khi parse JSON; nên giới hạn độ lệch thời gian để giảm nguy cơ phát lại:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';
const ts = req.headers['x-zalo360-timestamp'];
const signature = req.headers['x-zalo360-signature'] || '';
const expected = 'sha256=' + createHmac('sha256', secret)
  .update(ts + '.').update(rawBody).digest('hex'); // rawBody: Buffer
const a = Buffer.from(signature), b = Buffer.from(expected);
const valid = /^\d+$/.test(ts || '') && Math.abs(Date.now() - Number(ts)) < 300000
  && a.length === b.length && timingSafeEqual(a, b);
if (!valid) throw new Error('Invalid webhook signature');
```

REST `POST /api/updateWebhookByAccount` giữ nguyên body cũ; secret đầy đủ chỉ có
trong kết quả khi tạo mới. `GET /api/webhooks/:ownId` trả danh sách đã che secret.
Các thao tác hiện/đổi secret và gửi thử dùng session, giới hạn chủ tài khoản hoặc
admin. API key chỉ admin được hiện/copy; người dùng thường liên hệ quản trị viên.


### URL và pull task

Webhook và URL ảnh/tệp tải về cần HTTPS public (HTTP chỉ khi `ALLOW_HTTP_WEBHOOK=1`), cổng 80/443, không userinfo; DNS không được trỏ về IP nội bộ/metadata. Webhook/pull theo redirect tối đa 3 lần, mỗi bước kiểm tra lại urlGuard (301/302/303 → GET), nên dùng được Apps Script; URL media tải về thì không follow redirect. Push cần trả 2xx trong 8 giây, không retry; nên lưu hàng đợi rồi xử lý bất đồng bộ. Dedupe bằng `message.msgId` (kèm ownId/threadId cho nhiều tài khoản). Timestamp chữ ký là milliseconds; nên từ chối lệch quá 5 phút. `Content-Type: application/json`.

Pull mode là **tool kéo task từ URL**, không phải khách hàng lấy tin nhắn từ tool. Mặc định mỗi 15 giây (`TASK_PULL_INTERVAL_MS`, tối thiểu 5 giây), jitter 0–499 ms mỗi hook, tool POST `{ownId,event:"pull",ts}` không kèm chữ ký push; timeout 10 giây, theo redirect tối đa 3 lần (Apps Script /exec dùng trực tiếp được). URL trả trực tiếp 2xx với mảng `[{action:"sendMessage",params:{threadId:"12345",type:"user",message:"Xin chào"}}]`. Task chạy tuần tự theo whitelist trong `core/zaloService.js`; kết quả chỉ ghi log, không có ack cho phía hàng đợi. Vòng chưa xong thì vòng sau bỏ qua (không chồng vòng); response được đọc toàn bộ rồi cắt 256 KiB trước parse. `params.ownId` bị bỏ qua — task luôn chạy trên tài khoản của webhook. Apps Script Web App: dùng thẳng URL `/exec` (triển khai quyền "Anyone").

`settings` webhook hiện chỉ lưu, chưa dùng để lọc sự kiện. Tên option/vị trí raw body và quyền crypto của n8n phụ thuộc phiên bản, không có cấu hình n8n trong repo để xác nhận; ví dụ trên trang ghi rõ đầu vào giả định. Không dựng lại raw body từ object JSON khi xác minh chữ ký.
