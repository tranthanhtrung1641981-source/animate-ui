// Connector MCP (Streamable HTTP, không lưu trạng thái) để gọi Thành Trung (con phản biện đa năng) từ claude.ai, Grok, Claude Code…
//
// Chạy:   MCP_SECRET=<chuỗi bí mật dài> ANTHROPIC_API_KEY=... npm run mcp
// Địa chỉ dán vào connector:
//   https://<tên-miền>/mcp  kèm header  Authorization: Bearer <MCP_SECRET>   (nên dùng: secret không nằm trong log)
//   hoặc https://<tên-miền-của-bạn>/mcp/<MCP_SECRET>   (cho nơi không đặt được header)

import http from "node:http";
import crypto from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { taoAgentMotLan } from "./tao-agent.js";
import { layCauHinh, layKetQua, linkConsole, NGAN_SACH_MAC_DINH_CENT, taoPhien, xemTrangThai } from "./thanh-trung.js";

const SECRET = process.env.MCP_SECRET ?? "";
if (SECRET.length < 24) {
  console.error("Cần đặt MCP_SECRET dài ít nhất 24 ký tự (ví dụ: openssl rand -hex 24).");
  process.exit(1);
}
function daCoAgent(): boolean {
  try {
    layCauHinh();
    return true;
  } catch {
    return false;
  }
}
if (!daCoAgent()) {
  // Không dừng server: trên hosting không có `ant`, agent được tạo qua đường dẫn /tao-agent/<MCP_SECRET>.
  console.warn("Chưa có ID agent/environment. Mở https://<tên-miền>/tao-agent/<MCP_SECRET> để tạo Thành Trung.");
}

const PORT = Number(process.env.PORT ?? 8787);

function soDuong(ten: string, macDinh: number): number {
  const v = Number(process.env[ten] ?? macDinh);
  if (!Number.isFinite(v) || v <= 0) {
    console.error(`${ten} phải là số lớn hơn 0 (đang là "${process.env[ten]}").`);
    process.exit(1);
  }
  return v;
}

/** Trần cho MỖI lần gọi từ chat, áp dụng cả khi lời gọi không ghi ngan_sach_usd. */
const NGAN_SACH_TOI_DA_USD = soDuong("NGAN_SACH_TOI_DA_USD", 10);
const NGAN_SACH_MAC_DINH_USD = Math.min(NGAN_SACH_MAC_DINH_CENT / 100, NGAN_SACH_TOI_DA_USD);
/** Số lần giao việc tối đa trong 60 phút gần nhất (tính trên toàn server), để chặn tiêu tiền dồn dập. */
const SO_LAN_TOI_DA_MOI_GIO = Math.max(1, Math.floor(soDuong("SO_LAN_TOI_DA_MOI_GIO", 20)));
const lanGiaoGanDay: number[] = [];

function conLuot(): boolean {
  const mocGio = Date.now() - 60 * 60 * 1000;
  while (lanGiaoGanDay.length && lanGiaoGanDay[0]! < mocGio) lanGiaoGanDay.shift();
  if (lanGiaoGanDay.length >= SO_LAN_TOI_DA_MOI_GIO) return false;
  lanGiaoGanDay.push(Date.now());
  return true;
}
const GIOI_HAN_BODY = 25 * 1024 * 1024;
const client = new Anthropic();

function taoServer() {
  const server = new McpServer({ name: "Thành Trung", version: "1.1.0" });

  server.registerTool(
    "thanh_trung_phan_bien",
    {
      title: "Giao việc phản biện cho Thành Trung",
      description:
        "Gửi một câu trả lời (số liệu, code, lập luận, văn bản, kế hoạch, tóm tắt tài liệu…) cho Thành Trung, con phản biện độc lập. " +
        "Thành Trung tách câu trả lời thành từng khẳng định, tự kiểm chứng (tính lại bằng code, chạy thử code, " +
        "đối chiếu tài liệu) và chỉ ra sai sót có bằng chứng. Nên gửi kèm câu hỏi gốc và tài liệu gốc nếu có " +
        "(text, hoặc base64 cho PDF/Word/Excel). Trả về ma_phien ngay; việc phản biện mất vài phút, sau đó gọi thanh_trung_xem_ket_qua. " +
        `Mỗi lần gọi tốn tiền API (mặc định tối đa ${NGAN_SACH_MAC_DINH_USD} USD, trần ${NGAN_SACH_TOI_DA_USD} USD).`,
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
          .min(0.01)
          .max(NGAN_SACH_TOI_DA_USD)
          .optional()
          .describe(`Hạn mức cho lần phản biện này, từ 0,01 tới ${NGAN_SACH_TOI_DA_USD} USD, mặc định ${NGAN_SACH_MAC_DINH_USD} USD.`),
      },
    },
    async ({ cau_tra_loi, cau_hoi, ghi_chu, tai_lieu, ngan_sach_usd }) => {
      if (!conLuot()) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: `Đã đạt giới hạn ${SO_LAN_TOI_DA_MOI_GIO} lần giao việc trong 60 phút. Hãy thử lại sau.`,
            },
          ],
        };
      }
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
          nganSachCent: Math.round((ngan_sach_usd ?? NGAN_SACH_MAC_DINH_USD) * 100),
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
              `Việc phản biện thường mất 3-10 phút. Gọi thanh_trung_xem_ket_qua với ma_phien này để lấy báo cáo.`,
          },
        ],
      };
    },
  );

  server.registerTool(
    "thanh_trung_xem_ket_qua",
    {
      title: "Xem kết quả phản biện của Thành Trung",
      description:
        "Xem tiến độ hoặc báo cáo phản biện của một ma_phien. Nếu chưa xong, chờ tối đa cho_toi_da_giay rồi trả lời. " +
        "Khi xong, trả về toàn văn bao-cao-phan-bien.md (KẾT LUẬN, bảng kiểm chứng, lỗi, nghi vấn, đề xuất sửa).",
      inputSchema: {
        ma_phien: z.string().regex(/^sesn_[A-Za-z0-9]+$/).describe("ma_phien do thanh_trung_phan_bien trả về"),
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
              text: `Chưa xong (trạng thái: ${tt.trangThai}${cham}${chiPhi}). Gọi lại thanh_trung_xem_ket_qua sau 1-2 phút.`,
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
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
      res.end(daCoAgent() ? "ok" : "ok (chưa có agent: mở /tao-agent/<MCP_SECRET> để tạo Thành Trung)");
      return;
    }
    const bearer = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];

    // Tạo agent một lần, không cần `ant` CLI. Gọi lại chỉ trả về ID đã có.
    const t = url.pathname.match(/^\/tao-agent(?:\/([^/]+))?\/?$/);
    if (t) {
      res.setHeader("content-type", "text/plain; charset=utf-8");
      if (!(dungSecret(t[1]) || dungSecret(bearer))) {
        res.writeHead(401).end("Sai hoặc thiếu MCP_SECRET.");
        return;
      }
      try {
        const kq = await taoAgentMotLan(client);
        res.writeHead(200).end(
          (kq.moiTao ? "Đã tạo Thành Trung." : "Thành Trung đã có từ trước, không tạo thêm.") +
            `\nagent: ${kq.agentId}\nenvironment: ${kq.environmentId}\n` +
            "ID đã lưu trong thanh-trung-ids.json trên hosting. Connector dùng được ngay.",
        );
      } catch (err) {
        console.error(err);
        res.writeHead(500).end(`Tạo agent lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
      return;
    }

    const m = url.pathname.match(/^\/mcp(?:\/([^/]+))?\/?$/);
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
