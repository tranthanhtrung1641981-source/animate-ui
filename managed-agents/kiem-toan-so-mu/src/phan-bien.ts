// Lõi gọi agent "kiem-toan-so-mu" (Claude Managed Agents).
// Dùng chung cho lệnh CLI (src/cli.ts) và connector MCP (src/mcp-server.ts).
//
// Agent và environment được tạo MỘT LẦN bằng `ant apply` (xem README.md).
// File này chỉ tạo session cho mỗi lần soát, không bao giờ tạo agent.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic, { toFile } from "@anthropic-ai/sdk";

const THU_MUC_DU_AN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIR_DAU_VAO = "/workspace/dau-vao";

/** Hạn mức mặc định cho mỗi lần soát: 300 cent = 3 USD. */
export const NGAN_SACH_MAC_DINH_CENT = 300;

/** Bộ tiêu chí chấm điểm (outcome rubric). Bản khởi đầu: chỉnh dần theo thực tế. */
export const RUBRIC = `# Tiêu chí chấm báo cáo phản biện (bản khởi đầu, chỉnh dần)
- Có file /mnt/session/outputs/bao-cao-phan-bien.md, dòng đầu là "KẾT LUẬN:" với một trong ✅ ĐẠT / ⚠️ CẦN XEM LẠI / ❌ SAI.
- Nếu có dữ liệu gốc trong /workspace/dau-vao/: mọi chỉ số chính (số CN, số cây, kg A/B/C, tổng, quy khô nếu có) được TỰ TÍNH LẠI từ dữ liệu gốc bằng code, và có file /mnt/session/outputs/tinh-lai.py chạy lại được ra đúng các số đó.
- Nếu không có dữ liệu gốc: báo cáo ghi rõ điều đó ở đầu và vẫn soát tính nhất quán nội bộ (tổng có khớp thành phần không).
- Có bảng so sánh với đủ cột: Chỉ số | Con chính | Tự tính | Chênh lệch, gồm mọi con số chính có trong kết quả của con chính.
- Mỗi mục trong phần "Lỗi" ghi đủ: vị trí (file, sheet, dòng/ô), số của con chính, số đúng, lý do. Mọi lỗi đều truy được về dữ liệu gốc hoặc về chính kết quả con chính; không có lỗi nào không có bằng chứng.
- Các điểm chưa chắc chắn nằm trong phần "Nghi vấn", không lẫn vào phần "Lỗi".
- Có "Danh sách đã kiểm tra" với từng mục (tổng = thành phần; CN/cây/kg khớp sổ; thiếu/trùng dòng, mã NV, sai tổ/phần cạo; ngày/tháng; người mới/nghỉ; cạo choàng/cạo bù/mủ tráng thùng; quy khô/DRC; đối chiếu chốt mủ) ghi Đạt / Lỗi / Không áp dụng.
- KẾT LUẬN nhất quán với nội dung: có lỗi thì không được ĐẠT; ĐẠT thì phần "Lỗi" trống.
- Nếu có lỗi và dữ liệu gốc là Excel: có /mnt/session/outputs/danh-dau-loi.xlsx tô đỏ đúng các ô lỗi.
- Báo cáo viết bằng tiếng Việt, không còn chỗ để trống hay ghi chú tạm.
`;

export interface TepDauVao {
  /** Tên file, ví dụ "Nhap mu T12.xlsx" hoặc "du-lieu.csv". */
  ten: string;
  noiDung: Buffer | string;
}

export interface YeuCauPhanBien {
  /** Kết quả của con chính, dạng một đoạn chữ. */
  ketQua: string;
  /** Dữ liệu gốc để tự tính lại (không bắt buộc, nhưng nên có). */
  tep?: TepDauVao[];
  /** Ghi chú thêm cho agent: việc gì, ngày nào, tổ nào… */
  ghiChu?: string;
  /** Hạn mức chi tiêu, tính bằng cent USD. Mặc định 300 (= 3 USD). */
  nganSachCent?: number;
  /** Số vòng chấm tối đa (1-20). Mặc định 3. */
  soVongToiDa?: number;
}

export interface CauHinh {
  agentId: string;
  environmentId: string;
}

/** Lấy ID agent/environment: ưu tiên biến môi trường, sau đó tới claude-lock.json do `ant apply` ghi. */
export function layCauHinh(): CauHinh {
  let agentId = process.env.KIEM_TOAN_AGENT_ID;
  let environmentId = process.env.KIEM_TOAN_ENVIRONMENT_ID;
  if (!agentId || !environmentId) {
    const lockPath = path.join(THU_MUC_DU_AN, "claude-lock.json");
    if (fs.existsSync(lockPath)) {
      const lock = JSON.parse(fs.readFileSync(lockPath, "utf8")) as {
        resources?: Record<string, { id?: string }>;
      };
      const tim = (duoi: string) =>
        Object.entries(lock.resources ?? {}).find(([k]) => k.endsWith(duoi))?.[1]?.id;
      agentId ??= tim("agents/kiem-toan-so-mu.md");
      environmentId ??= tim("environments/kiem-toan-so-mu.yaml");
    }
  }
  if (!agentId || !environmentId) {
    throw new Error(
      "Chưa có ID agent/environment. Chạy `ant apply` trước (xem README.md), " +
        "hoặc đặt KIEM_TOAN_AGENT_ID và KIEM_TOAN_ENVIRONMENT_ID.",
    );
  }
  return { agentId, environmentId };
}

function tenAnToan(ten: string): string {
  const goc = path.basename(ten).replace(/[^\p{L}\p{N}._ -]/gu, "_").trim();
  return goc || "tep";
}

export function linkConsole(sessionId: string): string {
  const ws = process.env.ANTHROPIC_WORKSPACE_SLUG ?? "default";
  return `https://platform.claude.com/workspaces/${ws}/sessions/${sessionId}`;
}

function suKienKhoiDong(yc: YeuCauPhanBien) {
  const moTa =
    "Phản biện kết quả của con chính trong /workspace/dau-vao/ket-qua-con-chinh.md, " +
    "tự tính lại từ dữ liệu gốc trong /workspace/dau-vao/ (nếu có), " +
    "và viết bao-cao-phan-bien.md vào /mnt/session/outputs/." +
    (yc.ghiChu ? ` Ghi chú: ${yc.ghiChu}` : "");
  return {
    type: "user.define_outcome" as const,
    description: moTa,
    rubric: { type: "text" as const, content: RUBRIC },
    max_iterations: Math.min(Math.max(yc.soVongToiDa ?? 3, 1), 20),
  };
}

/**
 * Tải dữ liệu lên và tạo session.
 * guiNgay = true: gửi luôn yêu cầu soát lúc tạo (dùng cho connector, không cần theo dõi luồng sự kiện).
 * guiNgay = false: chỉ tạo, rồi gọi guiYeuCau() sau khi đã mở luồng sự kiện (dùng cho CLI).
 */
export async function taoPhien(
  client: Anthropic,
  yc: YeuCauPhanBien,
  { guiNgay, nguon }: { guiNgay: boolean; nguon: string },
) {
  if (!yc.ketQua?.trim()) throw new Error("Thiếu kết quả của con chính (ketQua).");
  const { agentId, environmentId } = layCauHinh();

  const tep: TepDauVao[] = [
    { ten: "ket-qua-con-chinh.md", noiDung: yc.ketQua },
    ...(yc.tep ?? []),
  ];
  const daDung = new Set<string>();
  const resources: Anthropic.Beta.Sessions.BetaManagedAgentsFileResourceParams[] = [];
  const fileIds: string[] = [];
  for (const t of tep) {
    let ten = tenAnToan(t.ten);
    while (daDung.has(ten)) ten = `1-${ten}`;
    daDung.add(ten);
    const noiDung = typeof t.noiDung === "string" ? Buffer.from(t.noiDung, "utf8") : t.noiDung;
    const up = await client.files.upload({ file: await toFile(noiDung, ten) });
    fileIds.push(up.id);
    resources.push({ type: "file", file_id: up.id, mount_path: `${DIR_DAU_VAO}/${ten}` });
  }

  const cent = Math.round(yc.nganSachCent ?? NGAN_SACH_MAC_DINH_CENT);
  if (!(cent > 0)) throw new Error("Hạn mức phải lớn hơn 0 cent.");

  const session = await client.beta.sessions.create({
    agent: agentId,
    environment_id: environmentId,
    title: `Phản biện ${new Date().toISOString().slice(0, 16).replace("T", " ")}`,
    metadata: { nguon },
    resources,
    budget: { type: "limit", max_list_cost: { amount: String(cent), currency: "USD" } },
    ...(guiNgay ? { initial_events: [suKienKhoiDong(yc)] } : {}),
  });

  // File gốc đã được sao chép vào session; xóa bản tải lên để không tốn chỗ lưu trữ.
  await Promise.allSettled(fileIds.map((id) => client.files.delete(id)));
  return session;
}

export async function guiYeuCau(client: Anthropic, sessionId: string, yc: YeuCauPhanBien) {
  await client.beta.sessions.events.send(sessionId, { events: [suKienKhoiDong(yc)] });
}

const LOI_TU_CHOI =
  "Phiên soát chạy tự động, không có người duyệt thao tác này. Hãy làm cách khác không cần quyền này.";

/** Theo dõi luồng sự kiện tới khi xong. Thao tác cần duyệt sẽ bị từ chối (không có người duyệt). */
export async function theoDoi(
  client: Anthropic,
  sessionId: string,
  ghiLog: (dong: string) => void = (d) => process.stdout.write(d),
) {
  const stream = await client.beta.sessions.events.stream(sessionId);
  for await (const ev of stream) {
    switch (ev.type) {
      case "agent.message":
        for (const b of ev.content) if (b.type === "text") ghiLog(b.text + "\n");
        break;
      case "agent.tool_use":
      case "agent.mcp_tool_use":
        if (ev.evaluated_permission === "ask") {
          ghiLog(`[từ chối thao tác cần duyệt: ${ev.name}]\n`);
          await client.beta.sessions.events.send(sessionId, {
            events: [
              { type: "user.tool_confirmation", tool_use_id: ev.id, result: "deny", deny_message: LOI_TU_CHOI },
            ],
          });
        }
        break;
      case "agent.thread_message_received": {
        // Lời khuyên của cố vấn (thread "anthropic.advisor") gửi về thread chính.
        // Cố vấn Opus 5.5 có thể trả lời dạng mã hóa: agent đọc được, mình thì không.
        const text = ev.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n").trim();
        const ten = ev.from_agent_name === "anthropic.advisor" ? "cố vấn" : ev.from_agent_name;
        ghiLog(`[${ten}] ${text || "(đã góp ý — nội dung được mã hóa, chỉ agent đọc được)"}\n`);
        break;
      }
      case "span.outcome_evaluation_end":
        ghiLog(`[bộ chấm, vòng ${ev.iteration + 1}: ${ev.result}]\n`);
        break;
      case "session.error":
        ghiLog(`[lỗi phiên: ${JSON.stringify(ev.error)}]\n`);
        break;
      case "session.status_idle":
        if (ev.stop_reason.type === "requires_action") break; // đang chờ duyệt, xử lý ở trên
        return ev.stop_reason.type;
      case "session.status_terminated":
        return "terminated";
    }
  }
  return "stream_closed";
}

export interface TrangThai {
  xong: boolean;
  trangThai: string;
  lyDoDung?: string;
  ketQuaCham: string[];
  tinNhanCuoi?: string;
  chiPhiUSD?: string;
}

/**
 * Xem trạng thái mà không cần giữ kết nối (dùng cho connector).
 * Nếu phiên đang chờ duyệt thì từ chối luôn, vì không có người duyệt.
 */
export async function xemTrangThai(client: Anthropic, sessionId: string): Promise<TrangThai> {
  const session = await client.beta.sessions.retrieve(sessionId);
  const ketQuaCham: string[] = [];
  let tinNhanCuoi: string | undefined;
  let lyDoDung: string | undefined;
  let choDuyet: string[] = [];

  for await (const ev of client.beta.sessions.events.list(sessionId)) {
    if (ev.type === "span.outcome_evaluation_end") ketQuaCham.push(ev.result);
    else if (ev.type === "agent.message") {
      const text = ev.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
      if (text) tinNhanCuoi = text;
    } else if (ev.type === "session.status_idle") {
      lyDoDung = ev.stop_reason.type;
      choDuyet = ev.stop_reason.type === "requires_action" ? (ev.stop_reason.event_ids ?? []) : [];
    } else if (ev.type === "session.status_running") {
      lyDoDung = undefined;
      choDuyet = [];
    }
  }

  if (choDuyet.length > 0) {
    await client.beta.sessions.events.send(sessionId, {
      events: choDuyet.map((id) => ({
        type: "user.tool_confirmation" as const,
        tool_use_id: id,
        result: "deny" as const,
        deny_message: LOI_TU_CHOI,
      })),
    });
    lyDoDung = undefined;
  }

  const xong =
    session.status === "terminated" ||
    (session.status === "idle" && lyDoDung !== undefined && lyDoDung !== "requires_action");
  const listCost = session.usage?.list_cost;
  return {
    xong,
    trangThai: session.status,
    lyDoDung,
    ketQuaCham,
    tinNhanCuoi,
    chiPhiUSD: listCost ? (Number(listCost.amount) / 100).toFixed(2) : undefined,
  };
}

export interface KetQuaTep {
  baoCao: string | null;
  tep: { ten: string; id: string; kichThuoc: number }[];
}

/** Lấy báo cáo và danh sách file đầu ra; nếu có thuMucLuu thì tải tất cả về đó. */
export async function layKetQua(client: Anthropic, sessionId: string, thuMucLuu?: string): Promise<KetQuaTep> {
  let ds: Anthropic.Beta.Files.BetaFileMetadata[] = [];
  for (let lan = 0; lan < 4; lan++) {
    ds = [];
    for await (const f of client.beta.files.list({ scope_id: sessionId, betas: ["managed-agents-2026-04-01"] })) {
      ds.push(f);
    }
    if (ds.length > 0) break;
    await new Promise((r) => setTimeout(r, 1500)); // file đầu ra có độ trễ vài giây sau khi phiên xong
  }

  let baoCao: string | null = null;
  if (thuMucLuu) fs.mkdirSync(thuMucLuu, { recursive: true });
  for (const f of ds) {
    const laBaoCao = f.filename === "bao-cao-phan-bien.md";
    if (!laBaoCao && !thuMucLuu) continue;
    const buf = Buffer.from(await (await client.beta.files.download(f.id)).arrayBuffer());
    if (laBaoCao) baoCao = buf.toString("utf8");
    if (thuMucLuu) fs.writeFileSync(path.join(thuMucLuu, tenAnToan(f.filename)), buf);
  }
  return { baoCao, tep: ds.map((f) => ({ ten: f.filename, id: f.id, kichThuoc: f.size_bytes })) };
}
