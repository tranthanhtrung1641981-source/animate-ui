// Tạo agent Thành Trung và environment MỘT LẦN, không cần `ant` CLI (dùng khi chỉ có hosting, không có máy tính).
// Đọc đúng hai file cấu hình agents/thanh-trung.md và environments/thanh-trung.yaml, rồi ghi ID vào
// thanh-trung-ids.json. Đã có file đó thì không tạo nữa (tránh tạo trùng agent).
//
// Có `ant` CLI thì nên dùng `ant apply` (xem README.md) thay cho file này.
//
// Chạy: node dist/tao-agent.js   (hoặc npm run tao-agent)
// Hoặc qua connector: mở https://<tên-miền>/tao-agent/<MCP_SECRET> (xem src/mcp-server.ts).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { parse } from "yaml";
import { FILE_ID, THU_MUC_DU_AN, type CauHinh } from "./thanh-trung.js";

const FILE_KHOA = path.join(THU_MUC_DU_AN, "thanh-trung-ids.lock");

export interface KetQuaTao extends CauHinh {
  moiTao: boolean;
}

function docCauHinhAgent(): Anthropic.Beta.Agents.AgentCreateParams {
  const raw = fs.readFileSync(path.join(THU_MUC_DU_AN, "agents", "thanh-trung.md"), "utf8").replace(/\r\n/g, "\n");
  const m = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!m) throw new Error("agents/thanh-trung.md thiếu phần đầu (frontmatter) giữa hai dòng ---");
  const dau = parse(m[1]!) as Omit<Anthropic.Beta.Agents.AgentCreateParams, "system">;
  return { ...dau, system: m[2]!.trim() };
}

function docCauHinhEnvironment(): Anthropic.Beta.Environments.EnvironmentCreateParams {
  const raw = fs.readFileSync(path.join(THU_MUC_DU_AN, "environments", "thanh-trung.yaml"), "utf8");
  return parse(raw) as Anthropic.Beta.Environments.EnvironmentCreateParams;
}

/** Tạo environment + agent nếu chưa có. Gọi lại nhiều lần vẫn chỉ tạo một lần. */
export async function taoAgentMotLan(client: Anthropic): Promise<KetQuaTao> {
  if (fs.existsSync(FILE_ID)) {
    const daCo = JSON.parse(fs.readFileSync(FILE_ID, "utf8")) as CauHinh;
    return { ...daCo, moiTao: false };
  }

  // Khóa bằng file: nếu hai lần gọi chạy cùng lúc, chỉ một lần được tạo.
  let khoa: number;
  try {
    khoa = fs.openSync(FILE_KHOA, "wx");
  } catch {
    throw new Error(
      `Đang có một lần tạo agent khác chạy (thấy ${path.basename(FILE_KHOA)}). Chờ 1 phút rồi thử lại. ` +
        "Nếu chắc chắn không còn lần nào chạy, xóa file khóa đó rồi thử lại.",
    );
  }
  try {
    const agentParams = docCauHinhAgent();
    const envParams = docCauHinhEnvironment();
    const env = await client.beta.environments.create(envParams);
    const agent = await client.beta.agents.create(agentParams);
    const ids: CauHinh = { agentId: agent.id, environmentId: env.id };
    fs.writeFileSync(FILE_ID, JSON.stringify(ids, null, 2) + "\n");
    return { ...ids, moiTao: true };
  } finally {
    fs.closeSync(khoa);
    fs.rmSync(FILE_KHOA, { force: true });
  }
}

// Chạy trực tiếp bằng dòng lệnh.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const kq = await taoAgentMotLan(new Anthropic());
  console.log(
    (kq.moiTao ? "Đã tạo Thành Trung." : "Thành Trung đã có từ trước, không tạo thêm.") +
      `\nagent: ${kq.agentId}\nenvironment: ${kq.environmentId}\nĐã lưu trong ${path.basename(FILE_ID)}.`,
  );
}
