// Connector MCP (Streamable HTTP, không lưu trạng thái) để gọi Thành Trung (con phản biện đa năng) từ claude.ai, Grok, Claude Code…
//
// Chạy:   MCP_SECRET=<chuỗi bí mật dài> ANTHROPIC_API_KEY=... npm run mcp
// Địa chỉ dán vào connector:
//   https://<tên-miền-của-bạn>/mcp/<MCP_SECRET>     (dùng được ở mọi nơi)
//   hoặc https://<tên-miền>/mcp  kèm header  Authorization: Bearer <MCP_SECRET>

import http from "node:http";
import crypto from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { layCauHinh, layKetQua, linkConsole, taoPhien, xemTrangThai } from "./phan-bien.js";

const SECRET = process.env.MCP_SECRET ?? "";
if (SECRET.length < 24) {
  console.error("Cần đặt MCP_SECRET dài ít nhất 24 ký tự (ví dụ: openssl rand -hex 24).");
  process.exit(1);
}
layCauHinh(); // báo lỗi ngay khi khởi động nếu chưa có ID agent/environment

const PORT = Number(process.env.PORT ?? 8787);
const NGAN_SACH_TOI_DA_USD = Number(process.env.NGAN_SACH_TOI_DA_USD ?? 10);
const GIOI_HAN_BODY = 25 * 1024 * 1024;
const client = new Anthropic();

function taoServer() {
  const server = new McpServer({ name: "Thành Trung", version: "1.0.0" });

  server.registerTool(
    "giao_phan_bien",
    {
      title: "Giao việc phản biện cho Thành Trung",
      description:
        "Gửi một câu trả lời (số liệu, code, lập luận, văn bản, kế hoạch, tóm tắt tài liệu…) cho Thành Trung, con phản biện độc lập. " +
        "Thành Trung tách câu trả lời thành từng khẳng định, tự kiểm chứng (tính lại bằng code, chạy thử code, " +
        "đối chiếu tài liệu) và chỉ ra sai sót có bằng chứng. Nên gửi kèm câu hỏi gốc và tài liệu gốc nếu có " +
        "(text, hoặc base64 cho PDF/Word/Excel). Trả về ma_phien ngay; việc phản biện mất vài phút, sau đó gọi xem_ket_qua. " +
        "Mỗi lần gọi tốn tiền API (mặc định tối đa 3 USD).",
      inputSchema: {
        cau_tra_loi: z.string().min(1).describe("Câu trả lời cần phản biện, nguyên văn."),
        cau_hoi: z.string().optional().describe("Câu hỏi hoặc yêu cầu gốc mà câu trả lời đã trả lời, nguyên văn."),
        ghi_chu: z.string().optional().describe("Bối cảnh, phần cần soát kỹ."),
        tai_lieu: z
          .array(
            z.object({
              ten_file: z.string().describe("Ví dụ: du-lieu.csv, hop-dong.pdf, main.py"),
              noi_dung: z.string().describe("Nội dung file: text, hoặc base64 nếu ma_hoa = base64"),
              ma_hoa: z.enum(["text", "base64"]).default("text"),
            }),
          )
          .optional()
          .describe("Tài liệu, dữ liệu hoặc code gốc để đối chiếu."),
        ngan_sach_usd: z
          .number()
          .positive()
          .max(NGAN_SACH_TOI_DA_USD)
          .optional()
          .describe("Hạn mức cho lần phản biện này, mặc định 3 USD."),
      },
    },
    async ({ cau_tra_loi, cau_hoi, ghi_chu, tai_lieu, ngan_sach_usd }) => {
      const session = await taoPhien(
        client,
        {
          cauTraLoi: cau_tra_loi,
          cauHoi: cau_hoi,
          ghiChu: ghi_chu,
          tep: (tai_lieu ?? []).map((d) => ({
            ten: d.ten_file,
            noiDung: d.ma_hoa === "base64" ? Buffer.from(d.noi_dung, "base64") : d.noi_dung,
          })),
          nganSachCent: ngan_sach_usd ? Math.round(ngan_sach_usd * 100) : undefined,
        },
        { guiNgay: true, nguon: "mcp" },
      );
      return {
        content: [
          {
            type: "text",
            text:
              `Đã giao việc phản biện. ma_phien: ${session.id}\n` +
              `Xem trực tiếp: ${linkConsole(session.id)}\n` +
              `Việc phản biện thường mất 3-10 phút. Gọi xem_ket_qua với ma_phien này để lấy báo cáo.`,
          },
        ],
      };
    },
  );

  server.registerTool(
    "xem_ket_qua",
    {
      title: "Xem kết quả phản biện của Thành Trung",
      description:
        "Xem tiến độ hoặc báo cáo phản biện của một ma_phien. Nếu chưa xong, chờ tối đa cho_toi_da_giay rồi trả lời. " +
        "Khi xong, trả về toàn văn bao-cao-phan-bien.md (KẾT LUẬN, bảng kiểm chứng, lỗi, nghi vấn, đề xuất sửa).",
      inputSchema: {
        ma_phien: z.string().regex(/^sesn_[A-Za-z0-9]+$/).describe("ma_phien do giao_phan_bien trả về"),
        cho_toi_da_giay: z.number().int().min(0).max(50).default(20),
      },
    },
    async ({ ma_phien, cho_toi_da_giay }) => {
      const hetHan = Date.now() + cho_toi_da_giay * 1000;
      let tt = await xemTrangThai(client, ma_phien);
      while (!tt.xong && Date.now() < hetHan) {
        await new Promise((r) => setTimeout(r, 5000));
        tt = await xemTrangThai(client, ma_phien);
      }
      const chiPhi = tt.chiPhiUSD ? ` · chi phí tạm tính ${tt.chiPhiUSD} USD` : "";
      const cham = tt.ketQuaCham.length ? ` · bộ chấm: ${tt.ketQuaCham.join(" → ")}` : "";
      if (!tt.xong) {
        return {
          content: [
            {
              type: "text",
              text: `Chưa xong (trạng thái: ${tt.trangThai}${cham}${chiPhi}). Gọi lại xem_ket_qua sau 1-2 phút.`,
            },
          ],
        };
      }
      const { baoCao, tep } = await layKetQua(client, ma_phien);
      const canhBao =
        tt.lyDoDung === "budget_reached" ? "⚠️ Đã chạm hạn mức chi tiêu, báo cáo có thể chưa hoàn chỉnh.\n" : "";
      return {
        content: [
          {
            type: "text",
            text:
              `Xong (${tt.lyDoDung ?? tt.trangThai}${cham}${chiPhi}).\n${canhBao}` +
              `File đầu ra: ${tep.map((t) => t.ten).join(", ") || "không có"}\n` +
              `Xem chi tiết: ${linkConsole(ma_phien)}\n\n` +
              (baoCao ?? `Không có bao-cao-phan-bien.md. Tin nhắn cuối của Thành Trung:\n${tt.tinNhanCuoi ?? "(trống)"}`),
          },
        ],
      };
    },
  );

  return server;
}

function dungSecret(chuoi: string | undefined): boolean {
  if (!chuoi) return false;
  const a = Buffer.from(chuoi);
  const b = Buffer.from(SECRET);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function docBody(req: http.IncomingMessage): Promise<unknown> {
  const parts: Buffer[] = [];
  let tong = 0;
  for await (const c of req) {
    tong += (c as Buffer).length;
    if (tong > GIOI_HAN_BODY) throw new Error("body_too_large");
    parts.push(c as Buffer);
  }
  const raw = Buffer.concat(parts).toString("utf8");
  return raw ? JSON.parse(raw) : undefined;
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname === "/health") {
      res.writeHead(200).end("ok");
      return;
    }
    const m = url.pathname.match(/^\/mcp(?:\/([^/]+))?\/?$/);
    const bearer = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!m || !(dungSecret(m[1]) || dungSecret(bearer))) {
      res.writeHead(m ? 401 : 404).end();
      return;
    }
    if (req.method !== "POST") {
      // Chế độ không lưu trạng thái: không có luồng GET/DELETE.
      res.writeHead(405, { Allow: "POST" }).end();
      return;
    }
    try {
      const body = await docBody(req);
      const server = taoServer();
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on("close", () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (err) {
      console.error(err);
      if (!res.headersSent) {
        const lon = err instanceof Error && err.message === "body_too_large";
        res.writeHead(lon ? 413 : 400, { "content-type": "application/json" }).end(
          JSON.stringify({ jsonrpc: "2.0", error: { code: -32700, message: lon ? "Body quá lớn" : "Yêu cầu không hợp lệ" }, id: null }),
        );
      }
    }
  })
  .listen(PORT, () => console.log(`Connector Thành Trung chạy ở cổng ${PORT}`));
