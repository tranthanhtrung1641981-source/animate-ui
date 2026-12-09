# Chạy connector Thành Trung trên hosting DirectAdmin ("Setup Node.js App")

Dành cho hosting có mục **Extra Features → Setup Node.js App** (DirectAdmin/cPanel có CloudLinux, máy chủ LiteSpeed),
tên miền đi qua Cloudflare. Ví dụ dưới đây dùng tên miền con `mcp.dungchau95.vn`. Làm được hoàn toàn trên điện thoại,
không cần `ant` CLI hay SSH.

## Bước 1. Lấy API key Anthropic

1. Vào platform.claude.com (tài khoản Claude Console, khác với tài khoản claude.ai), nạp tiền (Billing).
2. Vào **API keys** → **Create key**. Chép key (bắt đầu bằng `sk-ant-`), chỉ hiện một lần.
3. Nên đặt giới hạn chi tiêu tháng cho tài khoản/workspace (Limits).

Tạo thêm một **MCP_SECRET**: chuỗi ngẫu nhiên ≥ 24 ký tự, chỉ chữ và số (ví dụ dùng trình tạo mật khẩu, bỏ ký tự đặc biệt).
Đây là "mật khẩu" của connector: ai có nó đều tiêu được tiền của bạn.

## Bước 2. Tải gói lên hosting

1. DirectAdmin → **System Info & Files → File Manager**.
2. Ở thư mục nhà (cùng cấp với `domains` / `public_html`, **không** đặt trong `public_html`), tải lên `thanh-trung-hosting.zip`.
3. Chọn file zip → **Extract**. Sẽ có thư mục `thanh-trung` chứa `app.cjs`, `dist`, `agents`, `environments`, `package.json`.

## Bước 3. Tạo tên miền con

1. DirectAdmin → **Account Manager → Subdomain Management** → thêm `mcp` cho `dungchau95.vn`.
2. Cloudflare → `dungchau95.vn` → **DNS** → thêm bản ghi:
   - Loại `A`, tên `mcp`, giá trị: **cùng IP máy chủ** với bản ghi `dungchau95.vn` hiện có (xem trong trang DNS của Cloudflare),
   - Proxy: bật (đám mây cam).
3. Nếu Cloudflare đặt SSL/TLS là *Full (strict)*: vào DirectAdmin → **Account Manager → SSL Certificates**, cấp chứng chỉ
   Let's Encrypt có cả `mcp.dungchau95.vn`. Đang dùng *Full* hoặc *Flexible* thì bỏ qua.

## Bước 4. Tạo ứng dụng Node.js

DirectAdmin → **Extra Features → Setup Node.js App** → **Create Application**:

| Ô | Giá trị |
|---|---|
| Node.js version | bản cao nhất có, **tối thiểu 20** (nên 22) |
| Application mode | Production |
| Application root | `thanh-trung` |
| Application URL | `mcp.dungchau95.vn` (để trống phần đường dẫn) |
| Application startup file | `app.cjs` |

Ở **Environment variables**, bấm Add variable cho từng biến:

| Tên | Giá trị |
|---|---|
| `ANTHROPIC_API_KEY` | key ở bước 1 |
| `MCP_SECRET` | chuỗi bí mật ở bước 1 |
| `NGAN_SACH_TOI_DA_USD` | (tùy chọn) trần mỗi lần phản biện, mặc định 10 |
| `SO_LAN_TOI_DA_MOI_GIO` | (tùy chọn) số lần tối đa mỗi giờ, mặc định 20 |

Bấm **Create**. Sau đó bấm **Run NPM Install**, đợi xong, rồi **Restart**.

## Bước 5. Kiểm tra và tạo agent

1. Mở `https://mcp.dungchau95.vn/health` → phải thấy
   `ok (chưa có agent: mở /tao-agent/<MCP_SECRET> để tạo Thành Trung)`.
2. Mở `https://mcp.dungchau95.vn/tao-agent/<MCP_SECRET>` (thay bằng chuỗi thật) → phải thấy `Đã tạo Thành Trung.` kèm hai mã
   `agent_…` và `env_…`. Việc này chỉ tạo **một lần**; mở lại chỉ báo "đã có từ trước".
3. Mở lại `/health` → phải thấy `ok`.

Các mã được lưu ở `thanh-trung/thanh-trung-ids.json` trên hosting. Đừng xóa file này, nếu không lần sau sẽ tạo agent mới.
Đừng chụp màn hình hay gửi đường dẫn `/tao-agent/...` cho ai: nó chứa MCP_SECRET.

## Bước 6. Thêm connector

- **claude.ai**: Customize → Connectors → Add → *Add custom connector*. Địa chỉ `https://mcp.dungchau95.vn/mcp`,
  không đăng nhập, phần *Request headers* thêm `Authorization` = `Bearer <MCP_SECRET>`.
  Không có ô header thì dùng địa chỉ `https://mcp.dungchau95.vn/mcp/<MCP_SECRET>`.
- **Grok**: grok.com/connectors → New Connector → Custom → `https://mcp.dungchau95.vn/mcp/<MCP_SECRET>`.

Dùng trong chat: *"Gửi câu trả lời vừa rồi cho Thành Trung phản biện, kèm câu hỏi gốc"*, vài phút sau:
*"Xem kết quả phản biện của Thành Trung"*.

## Khi có lỗi

| Hiện tượng | Cách xử lý |
|---|---|
| `/health` báo 503, 500 hoặc trang lỗi LiteSpeed | Xem file `thanh-trung/stderr.log` trong File Manager. Thường do thiếu biến môi trường, chưa Run NPM Install, hoặc Node < 20 |
| `/health` hiện trang "Sản lượng NT3" | Application URL chưa đúng `mcp.dungchau95.vn`, hoặc tên miền con chưa tạo |
| Cloudflare lỗi 521/522/525/526 | Bản ghi DNS `mcp` sai IP, hoặc SSL (xem bước 3) |
| `/tao-agent` báo lỗi xác thực (401 từ Anthropic) | `ANTHROPIC_API_KEY` sai hoặc chưa nạp tiền; sửa biến, Restart, mở lại `/tao-agent` |
| claude.ai/Grok không kết nối được dù `/health` ok | Cloudflare → Security → Bots: tắt *Bot Fight Mode*, hoặc thêm luật WAF *Skip* cho host `mcp.dungchau95.vn` |
| Báo "Đang có một lần tạo agent khác chạy" | Chờ 1 phút rồi mở lại. Vẫn bị: xóa file `thanh-trung-ids.lock` trong File Manager |

## Cập nhật

- Sửa code: đóng gói lại (`npm run dong-goi-hosting` trên máy có Node), tải zip mới lên, Extract đè (giữ nguyên
  `thanh-trung-ids.json`), Run NPM Install, Restart.
- Sửa **hướng dẫn hoặc cấu hình agent** (`agents/thanh-trung.md`): tải file lên chưa đủ, agent trên Anthropic không tự đổi.
  Cách đơn giản là dùng `ant apply` trên một máy tính (xem README.md); hoặc nhờ Claude cập nhật agent theo mã trong
  `thanh-trung-ids.json`.
