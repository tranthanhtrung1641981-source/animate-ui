# Thành Trung: con phản biện đa năng (Claude Managed Agents)

Agent độc lập nhận **câu trả lời của con chính** (cùng câu hỏi gốc và tài liệu nếu có) và phản biện nó,
bất kể loại gì: số liệu, code, lập luận, văn bản, kế hoạch, tóm tắt tài liệu. Thành Trung tách câu trả lời thành
từng khẳng định, tự kiểm chứng (tính lại bằng Python, chạy thử code, đối chiếu tài liệu) và trả về
`bao-cao-phan-bien.md` (kèm `kiem-chung.py` nếu có tính lại). Mỗi lần phản biện là một *outcome*: bộ chấm
riêng kiểm tra báo cáo theo tiêu chí trong `src/thanh-trung.ts` (`RUBRIC`), chưa đạt thì agent phải làm lại.

Khác với `../kiem-toan-so-mu` (chuyên soát số liệu mủ cao su), Thành Trung dùng cho **mọi** câu trả lời.

**Model:** Claude Sonnet 5.5 làm việc, **Claude Opus 5.5 làm cố vấn** (advisor), giống `kiem-toan-so-mu`.
Bỏ cố vấn: xóa khối `multiagent` trong `agents/thanh-trung.md` rồi chạy lại `ant apply`.

```
agents/thanh-trung.md            cấu hình agent + hướng dẫn (system prompt)
environments/thanh-trung.yaml    sandbox: mạng giới hạn, không web, không MCP
src/thanh-trung.ts               lõi: tạo phiên, theo dõi, lấy báo cáo
src/cli.ts                       gọi bằng dòng lệnh
src/mcp-server.ts                connector MCP cho claude.ai, Grok, Claude Code
src/tao-agent.ts                 tạo agent không cần `ant` (dùng trên hosting)
app.cjs, dong-goi-hosting.sh     chạy trên hosting "Setup Node.js App" (xem HUONG-DAN-HOSTING.md)
```

**Chi phí:** tính vào tài khoản Claude Console (không nằm trong gói claude.ai): token theo giá model
cộng 0,08 USD/giờ chạy phiên. Mỗi lần phản biện có hạn mức cứng, mặc định **3 USD**. Lịch sử phiên được
lưu trên Anthropic cho tới khi bạn xóa. Managed Agents đang ở giai đoạn beta.

## 1. Tạo agent (làm một lần)

Cần `ant` CLI ≥ 1.30 và Node.js ≥ 20.

```sh
ant auth login        # hoặc đặt ANTHROPIC_API_KEY
cd managed-agents/thanh-trung
ant apply --dry-run -v agents/thanh-trung.md environments/thanh-trung.yaml   # xem trước, không đổi gì
ant apply agents/thanh-trung.md environments/thanh-trung.yaml                # tạo thật
```

`ant apply` ghi ID vào `claude-lock.json` gần nhất (ngay trong thư mục này nếu chưa có lockfile nào ở thư mục cha):
hãy commit file đó, nếu không lần sau sẽ tạo trùng agent. Muốn sửa agent: sửa file rồi chạy lại lệnh `ant apply` ở trên.
**Đừng đổi tên hai file cấu hình sau khi đã apply**: `ant apply` khóa theo đường dẫn file, đổi tên sẽ tạo agent mới.

**Không có `ant` (chỉ có hosting):** `npm run tao-agent` hoặc mở `https://<tên-miền>/tao-agent/<MCP_SECRET>` khi connector
đã chạy. Cách này đọc đúng hai file cấu hình trên, tạo agent một lần và ghi ID vào `thanh-trung-ids.json`.
Chỉ chọn **một** trong hai cách (`ant apply` hoặc tao-agent), nếu không sẽ có hai agent.

## 2. Gọi bằng dòng lệnh

```sh
npm install
npm run thanh-trung -- --cau-hoi "Gửi 100 triệu, lãi kép 7%/năm, sau 5 năm được bao nhiêu?" \
  --cau-tra-loi "Sau 5 năm được 140,26 triệu đồng"

npm run thanh-trung -- --cau-tra-loi-file tra-loi.md --cau-hoi-file hoi.md \
  --ghi-chu "Soát kỹ phần chi phí" ke-hoach.docx so-lieu.xlsx
```

Báo cáo in ra màn hình và lưu vào `ket-qua/<mã phiên>/`. Tùy chọn: `--ngan-sach <USD>`, `--so-vong <n>`, `--ra <thư mục>`.

## 3. Gọi trong code TypeScript

```ts
import Anthropic from "@anthropic-ai/sdk";
import { taoPhien, guiYeuCau, theoDoi, layKetQua } from "./src/thanh-trung.js";

const client = new Anthropic();
const yc = { cauHoi: "…", cauTraLoi: "…", tep: [{ ten: "tai-lieu.pdf", noiDung: pdfBuffer }] };
const s = await taoPhien(client, yc, { guiNgay: false, nguon: "app" });
const xong = theoDoi(client, s.id);
await guiYeuCau(client, s.id, yc);
await xong;
const { baoCao } = await layKetQua(client, s.id);
```

Không muốn giữ kết nối: `taoPhien(client, yc, { guiNgay: true, nguon: "app" })`, vài phút sau gọi
`xemTrangThai(client, id)` rồi `layKetQua(client, id)`. Hai hàm này chỉ nhận phiên của chính Thành Trung.

File gửi kèm tên `cau-tra-loi.md` hoặc `cau-hoi.md` được đổi thành `1-cau-tra-loi.md`, `1-cau-hoi.md`
(hai tên này luôn dành cho câu trả lời và câu hỏi gốc).

## 4. Gọi trong mọi khung chat (connector MCP)

Connector cung cấp 2 công cụ: `thanh_trung_phan_bien` (gửi câu trả lời + câu hỏi gốc + tài liệu, trả `ma_phien` ngay)
và `thanh_trung_xem_ket_qua` (xem tiến độ / lấy báo cáo).

### 4.1. Chạy server

Hosting DirectAdmin/cPanel có "Setup Node.js App": làm theo [HUONG-DAN-HOSTING.md](HUONG-DAN-HOSTING.md)
(gói tải lên tạo bằng `npm run dong-goi-hosting`). Các nơi khác:

Chạy trên một nơi có HTTPS cổng 443 (Render, Railway, Fly.io, VPS có Caddy/Nginx…).
Thư mục gốc của dịch vụ là `managed-agents/thanh-trung`. Lệnh chạy: `npm install && npm run mcp`.

| Biến môi trường | Giá trị |
|---|---|
| `ANTHROPIC_API_KEY` | API key tạo trong Claude Console (server không dùng được `ant auth login`) |
| `THANH_TRUNG_AGENT_ID`, `THANH_TRUNG_ENVIRONMENT_ID` | lấy từ `claude-lock.json` (hoặc commit file đó cùng code) |
| `MCP_SECRET` | chuỗi bí mật ≥ 24 ký tự, ví dụ `openssl rand -hex 24` |
| `NGAN_SACH_TOI_DA_USD` | trần cho **mỗi** lần gọi từ chat, mặc định 10. Mức mặc định 3 USD cũng bị kẹp theo trần này |
| `SO_LAN_TOI_DA_MOI_GIO` | số lần giao việc tối đa trong 60 phút (toàn server), mặc định 20 |
| `PORT` | cổng nghe, mặc định 8787 |

Server từ chối khởi động nếu `NGAN_SACH_TOI_DA_USD` hoặc `SO_LAN_TOI_DA_MOI_GIO` không phải số dương.
Kiểm tra: `https://<tên-miền>/health` trả `ok`.

Tiền tối đa có thể tiêu trong một giờ = `SO_LAN_TOI_DA_MOI_GIO` × `NGAN_SACH_TOI_DA_USD` (mặc định 20 × 10 = 200 USD,
nếu mỗi lần đều xin trần). Muốn chặt hơn thì hạ hai biến này, và đặt thêm giới hạn chi tiêu cho API key trong Console.

### 4.2. Kết nối

Có hai cách đưa secret, nên dùng cách **header** vì secret không lộ trong log của proxy/máy chủ:

- **Header (nên dùng):** địa chỉ `https://<tên-miền>/mcp`, kèm header `Authorization: Bearer <MCP_SECRET>`.
- **Trong địa chỉ:** `https://<tên-miền>/mcp/<MCP_SECRET>`, cho nơi không đặt được header.

Giữ kín secret: ai có nó đều tiêu được tiền của bạn (trong giới hạn ở trên).

- **claude.ai** (web, desktop, điện thoại): Customize → Connectors → Add → *Add custom connector*. Dán địa chỉ
  `https://<tên-miền>/mcp`, chọn không đăng nhập, rồi ở phần *Request headers* thêm `Authorization` = `Bearer <MCP_SECRET>`.
  Gói Team/Enterprise: chỉ Owner thêm được connector.
- **Grok**: grok.com/connectors → New Connector → Custom → dán địa chỉ (tùy gói Grok). Nếu không có ô header,
  dùng địa chỉ có secret.
- **Claude Code**:
  `claude mcp add --transport http thanh-trung https://<tên-miền>/mcp --header "Authorization: Bearer <MCP_SECRET>"`

Cách dùng trong chat: *"Gửi câu trả lời vừa rồi cho Thành Trung phản biện, kèm câu hỏi gốc"*,
rồi vài phút sau: *"Xem kết quả phản biện của Thành Trung"*.

Connector này là dịch vụ riêng, độc lập với connector `kiem-toan-so-mu` (thư mục và `MCP_SECRET` riêng).
Có thể đặt cả hai trên cùng một VPS với hai cổng khác nhau.

## Bật web (tra cứu thông tin thực tế)

Mặc định web tắt: Thành Trung chỉ dựa vào câu hỏi, câu trả lời và tài liệu gửi kèm; khẳng định về sự kiện không có nguồn
được ghi "Chưa kiểm chứng được". Muốn Thành Trung tra web:

1. Trong `agents/thanh-trung.md`, đổi `enabled: false` thành `enabled: true` cho `web_search` và `web_fetch`.
2. Trong `environments/thanh-trung.yaml`, thêm `allowed_hosts` liệt kê các trang được phép
   (với mạng `limited`, web_search/web_fetch chỉ lấy được trang thuộc danh sách này; host thêm vào cũng mở cho sandbox).
3. Chạy lại `ant apply`.

Lưu ý: trang web có thể chứa chỉ dẫn độc hại; chỉ bật khi cần và chỉ mở những trang tin cậy.

## An toàn

- Sandbox ở mạng `limited`, không MCP, mặc định không web search/fetch. `allow_package_managers: true` cho phép cài gói
  và **cũng mở** GitHub, GitLab, Docker registry, apt…: đó là lối ra ngoài duy nhất, và về lý thuyết có thể bị lợi dụng để
  đưa dữ liệu ra ngoài nếu tài liệu gửi kèm chứa chỉ dẫn độc hại. Với tài liệu nhạy cảm, đặt
  `allow_package_managers: false` trong `environments/thanh-trung.yaml` (agent khi đó chỉ dùng thư viện có sẵn).
- Thao tác nào máy chủ Anthropic không tự quyết được thì bị **từ chối** (không có người duyệt).
- File tải lên được xóa sau khi gắn vào phiên, và cả khi tạo phiên bị lỗi; bản trong phiên mất theo phiên.
- Connector chỉ đọc và điều khiển phiên của Thành Trung; mã phiên của agent khác (ví dụ kiem-toan-so-mu) bị từ chối.

## Bản dùng ngay trong Claude Code

Không cần Console: `.claude/agents/thanh-trung.md` ở gốc repo là subagent cùng vai trò, chạy trong Claude Code
(dùng gói Claude Code của bạn). Gọi bằng: *"Nhờ Thành Trung phản biện câu trả lời trên"*. Subagent này được dặn không
sửa file dự án, nhưng nó có Bash nên đây là lời dặn, không phải khóa cứng.
