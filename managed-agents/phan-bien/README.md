# Thành Trung: con phản biện đa năng (Claude Managed Agents)

Tên agent là **Thành Trung**; thư mục, file và biến môi trường vẫn mang mã `phan-bien`.

Agent độc lập nhận **câu trả lời của con chính** (cùng câu hỏi gốc và tài liệu nếu có) và phản biện nó,
bất kể loại gì: số liệu, code, lập luận, văn bản, kế hoạch, tóm tắt tài liệu. Nó tách câu trả lời thành
từng khẳng định, tự kiểm chứng (tính lại bằng Python, chạy thử code, đối chiếu tài liệu) và trả về
`bao-cao-phan-bien.md` (kèm `kiem-chung.py` nếu có tính lại). Mỗi lần phản biện là một *outcome*: bộ chấm
riêng kiểm tra báo cáo theo tiêu chí trong `src/phan-bien.ts` (`RUBRIC`), chưa đạt thì agent phải làm lại.

Khác với `../kiem-toan-so-mu` (chuyên soát số liệu mủ cao su), agent này dùng cho **mọi** câu trả lời.

**Model:** Claude Sonnet 5.5 làm việc, **Claude Opus 5.5 làm cố vấn** (advisor), giống `kiem-toan-so-mu`.
Bỏ cố vấn: xóa khối `multiagent` trong `agents/phan-bien.md` rồi chạy lại `ant apply`.

```
agents/phan-bien.md            cấu hình agent + hướng dẫn (system prompt)
environments/phan-bien.yaml    sandbox: mạng giới hạn, không web, không MCP
src/phan-bien.ts               lõi: tạo phiên, theo dõi, lấy báo cáo
src/cli.ts                     gọi bằng dòng lệnh
src/mcp-server.ts              connector MCP cho claude.ai, Grok, Claude Code
```

**Chi phí:** tính vào tài khoản Claude Console (không nằm trong gói claude.ai): token theo giá model
cộng 0,08 USD/giờ chạy phiên. Mỗi lần phản biện có hạn mức cứng, mặc định **3 USD**. Lịch sử phiên được
lưu trên Anthropic cho tới khi bạn xóa. Managed Agents đang ở giai đoạn beta.

## 1. Tạo agent (làm một lần)

Cần `ant` CLI ≥ 1.30 và Node.js ≥ 20.

```sh
ant auth login        # hoặc đặt ANTHROPIC_API_KEY
cd managed-agents/phan-bien
ant apply --dry-run -v agents/phan-bien.md environments/phan-bien.yaml   # xem trước, không đổi gì
ant apply agents/phan-bien.md environments/phan-bien.yaml                # tạo thật
```

`ant apply` ghi ID vào `claude-lock.json` **ngay trong thư mục này**: hãy commit file đó, nếu không
lần sau sẽ tạo trùng agent. Muốn sửa agent: sửa file rồi chạy lại lệnh `ant apply` ở trên.

## 2. Gọi bằng dòng lệnh

```sh
npm install
npm run phan-bien -- --cau-hoi "Gửi 100 triệu, lãi kép 7%/năm, sau 5 năm được bao nhiêu?" \
  --cau-tra-loi "Sau 5 năm được 140,26 triệu đồng"

npm run phan-bien -- --cau-tra-loi-file tra-loi.md --cau-hoi-file hoi.md \
  --ghi-chu "Soát kỹ phần chi phí" ke-hoach.docx so-lieu.xlsx
```

Báo cáo in ra màn hình và lưu vào `ket-qua/<mã phiên>/`. Tùy chọn: `--ngan-sach <USD>`, `--so-vong <n>`, `--ra <thư mục>`.

## 3. Gọi trong code TypeScript

```ts
import Anthropic from "@anthropic-ai/sdk";
import { taoPhien, guiYeuCau, theoDoi, layKetQua } from "./src/phan-bien.js";

const client = new Anthropic();
const yc = { cauHoi: "…", cauTraLoi: "…", tep: [{ ten: "tai-lieu.pdf", noiDung: pdfBuffer }] };
const s = await taoPhien(client, yc, { guiNgay: false, nguon: "app" });
const xong = theoDoi(client, s.id);
await guiYeuCau(client, s.id, yc);
await xong;
const { baoCao } = await layKetQua(client, s.id);
```

Không muốn giữ kết nối: `taoPhien(client, yc, { guiNgay: true, nguon: "app" })`, vài phút sau gọi
`xemTrangThai(client, id)` rồi `layKetQua(client, id)`.

## 4. Gọi trong mọi khung chat (connector MCP)

Connector cung cấp 2 công cụ: `giao_phan_bien` (gửi câu trả lời + câu hỏi gốc + tài liệu, trả `ma_phien` ngay) và
`xem_ket_qua` (xem tiến độ / lấy báo cáo).

**Chạy server** trên một nơi có HTTPS cổng 443 (Render, Railway, Fly.io, VPS có Caddy/Nginx…):

| Biến môi trường | Giá trị |
|---|---|
| `ANTHROPIC_API_KEY` | API key tạo trong Claude Console (server không dùng được `ant auth login`) |
| `PHAN_BIEN_AGENT_ID`, `PHAN_BIEN_ENVIRONMENT_ID` | lấy từ `claude-lock.json` (hoặc commit file đó cùng code) |
| `MCP_SECRET` | chuỗi bí mật ≥ 24 ký tự, ví dụ `openssl rand -hex 24` |
| `NGAN_SACH_TOI_DA_USD` | trần cho mỗi lần gọi từ chat, mặc định 10 |
| `PORT` | cổng nghe, mặc định 8787 |

Thư mục gốc của dịch vụ là `managed-agents/phan-bien`. Lệnh chạy: `npm install && npm run mcp`.
Kiểm tra: `https://<tên-miền>/health` trả `ok`.

**Địa chỉ connector:** `https://<tên-miền>/mcp/<MCP_SECRET>`. Giữ kín, ai có địa chỉ này đều tiêu được tiền của bạn.
(Nơi nào cho đặt header thì dùng được `https://<tên-miền>/mcp` kèm `Authorization: Bearer <MCP_SECRET>`.)

- **claude.ai** (web, desktop, điện thoại): Settings → Connectors → Add custom connector → dán địa chỉ, chọn *No sign-in*.
- **Grok**: grok.com/connectors → New Connector → Custom → dán địa chỉ (tùy gói Grok).
- **Claude Code**: `claude mcp add --transport http thanh-trung https://<tên-miền>/mcp/<MCP_SECRET>`

Cách dùng trong chat: *"Gửi câu trả lời vừa rồi cho Thành Trung phản biện, kèm câu hỏi gốc"*,
rồi vài phút sau: *"Xem kết quả phản biện"*.

Có thể chạy chung một server với connector `kiem-toan-so-mu`? Không: mỗi connector là một dịch vụ riêng
(hai thư mục, hai `MCP_SECRET`). Nếu muốn tiết kiệm, đặt cả hai lên cùng một VPS với hai cổng khác nhau.

## Bật web (tra cứu thông tin thực tế)

Mặc định web tắt: agent chỉ dựa vào câu hỏi, câu trả lời và tài liệu gửi kèm; khẳng định không có nguồn
được ghi "Chưa kiểm chứng được". Muốn agent tra web:

1. Trong `agents/phan-bien.md`, đổi `enabled: false` thành `enabled: true` cho `web_search` và `web_fetch`.
2. Trong `environments/phan-bien.yaml`, thêm `allowed_hosts` liệt kê các trang được phép
   (với mạng `limited`, web_search/web_fetch chỉ lấy được trang thuộc danh sách này; host thêm vào cũng mở cho sandbox).
3. Chạy lại `ant apply`.

Lưu ý: trang web có thể chứa chỉ dẫn độc hại; chỉ bật khi cần và chỉ mở những trang tin cậy.

## An toàn

- Sandbox không có internet (chỉ cài gói Python/npm), không có MCP, mặc định không có web search/fetch.
- Thao tác nào máy chủ Anthropic không tự quyết được thì bị **từ chối** (không có người duyệt).
- File tải lên được xóa ngay sau khi gắn vào phiên; bản trong phiên mất theo phiên.

## Bản dùng ngay trong Claude Code

Không cần Console: `.claude/agents/thanh-trung.md` ở gốc repo là subagent cùng vai trò, chạy trong Claude Code
(dùng gói Claude Code của bạn). Gọi bằng: *"Nhờ Thành Trung phản biện câu trả lời trên"*.
