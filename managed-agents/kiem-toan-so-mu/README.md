# kiem-toan-so-mu: con phản biện tự động (Claude Managed Agents)

Agent độc lập nhận **kết quả của con chính** (một đoạn chữ) cùng **dữ liệu gốc** (Excel/CSV…).
Nó tự tính lại bằng Python trong sandbox, tìm sai sót và trả về `bao-cao-phan-bien.md`
(kèm `danh-dau-loi.xlsx` và `tinh-lai.py`). Mỗi lần soát là một *outcome*: bộ chấm riêng kiểm tra
báo cáo theo tiêu chí trong `src/phan-bien.ts` (`RUBRIC`), chưa đạt thì agent phải làm lại.

**Model:** Claude Sonnet 5.5 làm việc, **Claude Opus 5.5 làm cố vấn** (advisor): cố vấn đọc toàn bộ quá trình
và góp ý trước khi agent tính toán và trước khi chốt báo cáo. Lời khuyên của cố vấn hiện ra trong luồng sự kiện
của phiên (`agent.thread_message_received` từ `anthropic.advisor`). Bỏ cố vấn: xóa khối `multiagent` trong
`agents/kiem-toan-so-mu.md` rồi chạy lại `ant apply`.

```
agents/kiem-toan-so-mu.md            cấu hình agent + hướng dẫn (system prompt)
environments/kiem-toan-so-mu.yaml    sandbox: mạng giới hạn, không web, không MCP
src/phan-bien.ts                     lõi: tạo phiên, theo dõi, lấy báo cáo
src/cli.ts                           gọi bằng dòng lệnh / code
src/mcp-server.ts                    connector MCP cho claude.ai, Grok, Claude Code
```

**Chi phí:** tính vào tài khoản Claude Console (không nằm trong gói claude.ai): token theo giá model
cộng 0,08 USD/giờ chạy phiên. Mỗi lần soát có hạn mức cứng, mặc định **3 USD**. Lịch sử phiên được
lưu trên Anthropic cho tới khi bạn xóa.

## 1. Tạo agent (làm một lần)

Cần `ant` CLI ≥ 1.30 và Node.js ≥ 20.

```sh
ant auth login        # hoặc đặt ANTHROPIC_API_KEY
cd managed-agents/kiem-toan-so-mu
ant apply --dry-run -v agents/kiem-toan-so-mu.md environments/kiem-toan-so-mu.yaml   # xem trước, không đổi gì
ant apply agents/kiem-toan-so-mu.md environments/kiem-toan-so-mu.yaml                # tạo thật
```

`ant apply` ghi ID vào `claude-lock.json` **ngay trong thư mục này**: hãy commit file đó, nếu không
lần sau sẽ tạo trùng agent. Muốn sửa agent: sửa file rồi chạy lại lệnh `ant apply` ở trên.

## 2. Gọi bằng code

```sh
npm install
npm run phan-bien -- --ket-qua "480 CN, 792.575 cây, 476 kg (A 157, B 158, C 161)" \
  --ghi-chu "Soát sổ ngày 08/12" "Nhap mu T12.26.xlsx"
```

Báo cáo in ra màn hình và lưu vào `ket-qua/<mã phiên>/`. Tùy chọn: `--ket-qua-file`, `--ngan-sach <USD>`,
`--so-vong <n>`, `--ra <thư mục>`.

Trong code TypeScript của bạn:

```ts
import Anthropic from "@anthropic-ai/sdk";
import { taoPhien, guiYeuCau, theoDoi, layKetQua } from "./src/phan-bien.js";

const client = new Anthropic();
const yc = { ketQua: "…", tep: [{ ten: "du-lieu.csv", noiDung: csvText }] };
const s = await taoPhien(client, yc, { guiNgay: false, nguon: "app" });
const xong = theoDoi(client, s.id);
await guiYeuCau(client, s.id, yc);
await xong;
const { baoCao } = await layKetQua(client, s.id);
```

## 3. Gọi trong mọi khung chat (connector MCP)

Connector cung cấp 2 công cụ: `giao_phan_bien` (gửi kết quả + dữ liệu, trả `ma_phien` ngay) và
`xem_ket_qua` (xem tiến độ / lấy báo cáo).

**Chạy server** trên một nơi có HTTPS cổng 443 (Render, Railway, Fly.io, VPS có Caddy/Nginx…):

| Biến môi trường | Giá trị |
|---|---|
| `ANTHROPIC_API_KEY` | API key tạo trong Claude Console (server không dùng được `ant auth login`) |
| `KIEM_TOAN_AGENT_ID`, `KIEM_TOAN_ENVIRONMENT_ID` | lấy từ `claude-lock.json` (hoặc commit file đó cùng code) |
| `MCP_SECRET` | chuỗi bí mật ≥ 24 ký tự, ví dụ `openssl rand -hex 24` |
| `NGAN_SACH_TOI_DA_USD` | trần cho mỗi lần gọi từ chat, mặc định 10 |
| `PORT` | cổng nghe, mặc định 8787 |

Lệnh chạy: `npm install && npm run mcp`. Kiểm tra: `https://<tên-miền>/health` trả `ok`.

**Địa chỉ connector:** `https://<tên-miền>/mcp/<MCP_SECRET>`. Giữ kín, ai có địa chỉ này đều tiêu được tiền của bạn.

- **claude.ai** (web, desktop, điện thoại): Settings → Connectors → Add custom connector → dán địa chỉ, chọn *No sign-in*.
- **Grok**: grok.com/connectors → New Connector → Custom → dán địa chỉ (tùy gói Grok).
- **Claude Code**: `claude mcp add --transport http kiem-toan https://<tên-miền>/mcp/<MCP_SECRET>`

Cách dùng trong chat: *"Gửi kết quả này cho con kiểm toán phản biện, kèm dữ liệu gốc dạng CSV"*,
rồi vài phút sau: *"Xem kết quả phản biện"*.

## An toàn

- Sandbox không có internet (chỉ cài gói Python/npm), không có MCP, không có web search/fetch.
- Thao tác nào máy chủ Anthropic không tự quyết được thì bị **từ chối** (không có người duyệt).
- File tải lên được xóa ngay sau khi gắn vào phiên; bản trong phiên mất theo phiên.
