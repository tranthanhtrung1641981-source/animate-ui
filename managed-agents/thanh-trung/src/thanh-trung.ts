// Lõi gọi agent "Thành Trung" (Claude Managed Agents): phản biện mọi loại câu trả lời.
// Dùng cho lệnh CLI (src/cli.ts) hoặc gọi thẳng từ code của bạn.
//
// Agent và environment được tạo MỘT LẦN bằng `ant apply` (xem README.md).
// File này chỉ tạo session cho mỗi lần phản biện, không bao giờ tạo agent.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic, { toFile } from "@anthropic-ai/sdk";

/** Thư mục managed-agents/thanh-trung (chạy từ src/ bằng tsx hay từ dist/ bằng node đều đúng). */
export const THU_MUC_DU_AN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
/** ID do src/tao-agent.ts ghi khi tạo agent không qua `ant apply`. */
export const FILE_ID = path.join(THU_MUC_DU_AN, "thanh-trung-ids.json");
const DIR_DAU_VAO = "/workspace/dau-vao";

/** Hạn mức mặc định cho mỗi lần phản biện: 300 cent = 3 USD. */
export const NGAN_SACH_MAC_DINH_CENT = 300;

/** Bộ tiêu chí chấm điểm (outcome rubric). Bản khởi đầu: chỉnh dần theo thực tế. */
export const RUBRIC = `# Tiêu chí chấm báo cáo phản biện (bản khởi đầu, chỉnh dần)
- Có file /mnt/session/outputs/bao-cao-phan-bien.md, dòng đầu là "KẾT LUẬN:" với một trong ✅ ĐẠT / ⚠️ CẦN XEM LẠI / ❌ SAI, kèm dòng "Loại câu trả lời:" và "Tài liệu gốc:".
- Có "Bảng kiểm chứng" liệt kê MỌI khẳng định quan trọng trong câu trả lời của con chính (mọi con số, kết luận, bước lập luận chính, đoạn code, trích dẫn), mỗi dòng có kết quả Đúng / Sai / Chưa kiểm chứng được và bằng chứng cụ thể.
- Số liệu và phép tính được TỰ TÍNH LẠI bằng code; code trong câu trả lời được chạy thử nếu chạy được (không chạy được thì nói rõ vì sao). Khi đã tính lại hoặc chạy thử, có file kiểm chứng (ví dụ /mnt/session/outputs/kiem-chung.py) chạy lại được.
- Trích dẫn hoặc tóm tắt tài liệu được đối chiếu với file gốc trong /workspace/dau-vao/ nếu có, ghi rõ vị trí.
- Mỗi mục trong phần "Lỗi" có mức (NGHIÊM TRỌNG / VỪA / NHỎ), vị trí, điều con chính nói, điều đúng và lý do. Không có lỗi nào thiếu bằng chứng.
- Điểm chưa chắc chắn nằm ở "Nghi vấn", không lẫn vào "Lỗi". Khẳng định về sự kiện không có nguồn để đối chiếu được ghi "Chưa kiểm chứng được"; chỉ được kết luận Sai khi chứng minh được bằng tính toán, logic, hoặc tài liệu gửi kèm.
- Nếu có câu hỏi gốc: có mục "Thiếu sót so với câu hỏi" soát việc trả lời đúng và đủ mọi ý, mọi ràng buộc được hỏi.
- Mục "Phản biện lập luận" nêu giả định ngầm, chỗ suy diễn, và phản biện mạnh nhất đối với kết luận chính.
- KẾT LUẬN theo đúng quy tắc: có lỗi NGHIÊM TRỌNG → ❌ SAI; có lỗi VỪA, hoặc khẳng định quan trọng chưa kiểm chứng được → ⚠️ CẦN XEM LẠI; chỉ có lỗi NHỎ hoặc không có lỗi → ✅ ĐẠT.
- Báo cáo viết bằng ngôn ngữ của câu hỏi gốc (mặc định tiếng Việt), không còn chỗ để trống hay ghi chú tạm.
`;

export interface TepDauVao {
  /** Tên file, ví dụ "Nhap mu T12.xlsx" hoặc "du-lieu.csv". */
  ten: string;
  noiDung: Buffer | string;
}

export interface YeuCauPhanBien {
  /** Câu trả lời cần phản biện, dạng chữ (markdown được). */
  cauTraLoi: string;
  /** Câu hỏi hoặc yêu cầu gốc mà con chính đã trả lời (không bắt buộc, nhưng nên có). */
  cauHoi?: string;
  /** Tài liệu, dữ liệu, code gốc để đối chiếu (không bắt buộc). */
  tep?: TepDauVao[];
  /** Ghi chú thêm cho agent: muốn soát kỹ phần nào, bối cảnh… */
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

/**
 * Lấy ID agent/environment theo thứ tự: biến môi trường, thanh-trung-ids.json (do tao-agent ghi),
 * rồi claude-lock.json do `ant apply` ghi.
 * `ant apply` dùng lockfile gần nhất tính từ thư mục hiện tại trở lên, nên ở đây cũng tìm ngược lên các thư mục cha.
 */
export function layCauHinh(): CauHinh {
  let agentId = process.env.THANH_TRUNG_AGENT_ID;
  let environmentId = process.env.THANH_TRUNG_ENVIRONMENT_ID;
  if ((!agentId || !environmentId) && fs.existsSync(FILE_ID)) {
    const ids = JSON.parse(fs.readFileSync(FILE_ID, "utf8")) as Partial<CauHinh>;
    agentId ||= ids.agentId;
    environmentId ||= ids.environmentId;
  }
  for (let dir = THU_MUC_DU_AN; !(agentId && environmentId); dir = path.dirname(dir)) {
    const lockPath = path.join(dir, "claude-lock.json");
    if (fs.existsSync(lockPath)) {
      const lock = JSON.parse(fs.readFileSync(lockPath, "utf8")) as {
        resources?: Record<string, { id?: string }>;
      };
      const tim = (duoi: string) =>
        Object.entries(lock.resources ?? {}).find(([k]) => k.endsWith(duoi))?.[1]?.id;
      agentId ??= tim("agents/thanh-trung.md");
      environmentId ??= tim("environments/thanh-trung.yaml");
    }
    if (path.dirname(dir) === dir) break;
  }
  if (!agentId || !environmentId) {
    throw new Error(
      "Chưa có ID agent/environment. Chạy `ant apply` hoặc tao-agent trước (xem README.md), " +
        "hoặc đặt THANH_TRUNG_AGENT_ID và THANH_TRUNG_ENVIRONMENT_ID.",
    );
  }
  return { agentId, environmentId };
}

/** Tên file luôn dành cho câu trả lời và câu hỏi gốc; file gửi kèm trùng tên sẽ được đổi tên. */
const TEN_DANH_RIENG = ["cau-tra-loi.md", "cau-hoi.md"];

function tenAnToan(ten: string): string {
  const goc = path.basename(ten).replace(/[^\p{L}\p{N}._ -]/gu, "_").trim();
  // "." và ".." sẽ trỏ ra ngoài thư mục đầu vào; tên chỉ gồm dấu chấm cũng không dùng được.
  return !goc || /^\.+$/.test(goc) ? "tep" : goc;
}

export function linkConsole(sessionId: string): string {
  const ws = process.env.ANTHROPIC_WORKSPACE_SLUG ?? "default";
  return `https://platform.claude.com/workspaces/${ws}/sessions/${sessionId}`;
}

function suKienKhoiDong(yc: YeuCauPhanBien) {
  const moTa =
    "Phản biện câu trả lời của con chính trong /workspace/dau-vao/cau-tra-loi.md" +
    (yc.cauHoi?.trim() ? " (câu hỏi gốc trong /workspace/dau-vao/cau-hoi.md)" : " (không có câu hỏi gốc)") +
    ", tự kiểm chứng từng khẳng định, đối chiếu tài liệu trong /workspace/dau-vao/ (nếu có), " +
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
 * guiNgay = true: gửi luôn yêu cầu lúc tạo (khi không cần theo dõi luồng sự kiện).
 * guiNgay = false: chỉ tạo, rồi gọi guiYeuCau() sau khi đã mở luồng sự kiện (dùng cho CLI).
 */
export async function taoPhien(
  client: Anthropic,
  yc: YeuCauPhanBien,
  { guiNgay, nguon }: { guiNgay: boolean; nguon: string },
) {
  if (!yc.cauTraLoi?.trim()) throw new Error("Thiếu câu trả lời cần phản biện (cauTraLoi).");
  const { agentId, environmentId } = layCauHinh();

  // Kiểm tra hạn mức TRƯỚC khi tải file lên, để lỗi không bỏ lại file thừa.
  const cent = Math.round(yc.nganSachCent ?? NGAN_SACH_MAC_DINH_CENT);
  if (!(cent >= 1)) throw new Error("Hạn mức phải từ 1 cent (0,01 USD) trở lên.");

  const coCauHoi = Boolean(yc.cauHoi?.trim());
  const tep: { ten: string; noiDung: Buffer | string }[] = [
    { ten: "cau-tra-loi.md", noiDung: yc.cauTraLoi },
    ...(coCauHoi ? [{ ten: "cau-hoi.md", noiDung: yc.cauHoi! }] : []),
  ];
  const daDung = new Set<string>(TEN_DANH_RIENG);
  for (const t of yc.tep ?? []) {
    let ten = tenAnToan(t.ten);
    while (daDung.has(ten)) ten = `1-${ten}`;
    daDung.add(ten);
    tep.push({ ten, noiDung: t.noiDung });
  }

  const resources: Anthropic.Beta.Sessions.BetaManagedAgentsFileResourceParams[] = [];
  const fileIds: string[] = [];
  try {
    for (const t of tep) {
      const noiDung = typeof t.noiDung === "string" ? Buffer.from(t.noiDung, "utf8") : t.noiDung;
      const up = await client.files.upload({ file: await toFile(noiDung, t.ten) });
      fileIds.push(up.id);
      resources.push({ type: "file", file_id: up.id, mount_path: `${DIR_DAU_VAO}/${t.ten}` });
    }

    return await client.beta.sessions.create({
      agent: agentId,
      environment_id: environmentId,
      title: `Thành Trung phản biện ${new Date().toISOString().slice(0, 16).replace("T", " ")}`,
      metadata: { nguon },
      resources,
      budget: { type: "limit", max_list_cost: { amount: String(cent), currency: "USD" } },
      ...(guiNgay ? { initial_events: [suKienKhoiDong(yc)] } : {}),
    });
  } finally {
    // Thành công: file đã được sao chép vào session. Lỗi: file không còn dùng tới. Cả hai trường hợp đều xóa bản tải lên.
    await Promise.allSettled(fileIds.map((id) => client.files.delete(id)));
  }
}

export async function guiYeuCau(client: Anthropic, sessionId: string, yc: YeuCauPhanBien) {
  await client.beta.sessions.events.send(sessionId, { events: [suKienKhoiDong(yc)] });
}

const LOI_TU_CHOI =
  "Phiên phản biện chạy tự động, không có người duyệt thao tác này. Hãy làm cách khác không cần quyền này.";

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
 * Xem trạng thái mà không cần giữ kết nối (ví dụ để hỏi lại sau vài phút).
 * Nếu phiên đang chờ duyệt thì từ chối luôn, vì không có người duyệt.
 */
export async function xemTrangThai(client: Anthropic, sessionId: string): Promise<TrangThai> {
  const session = await layPhienCuaThanhTrung(client, sessionId);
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

/**
 * Lấy session và chắc chắn nó thuộc agent Thành Trung. Cùng một API key có thể có phiên của agent khác
 * (ví dụ kiem-toan-so-mu); không được đụng tới chúng, nhất là không tự từ chối thao tác đang chờ duyệt của chúng.
 */
export async function layPhienCuaThanhTrung(client: Anthropic, sessionId: string) {
  const session = await client.beta.sessions.retrieve(sessionId);
  if (session.agent?.id !== layCauHinh().agentId) {
    throw new Error(`Phiên ${sessionId} không phải phiên của Thành Trung.`);
  }
  return session;
}

export interface KetQuaTep {
  baoCao: string | null;
  tep: { ten: string; id: string; kichThuoc: number }[];
}

/** Lấy báo cáo và danh sách file đầu ra; nếu có thuMucLuu thì tải tất cả về đó. */
export async function layKetQua(client: Anthropic, sessionId: string, thuMucLuu?: string): Promise<KetQuaTep> {
  await layPhienCuaThanhTrung(client, sessionId);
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
