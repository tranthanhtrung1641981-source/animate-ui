// Gọi Thành Trung (con phản biện) từ dòng lệnh.
//
//   npm run thanh-trung -- --cau-hoi "Tính lãi kép 100tr, 7%/năm, 5 năm" \
//       --cau-tra-loi "Sau 5 năm được 140,26 triệu"
//
//   npm run thanh-trung -- --cau-tra-loi-file tra-loi.md --cau-hoi-file hoi.md tai-lieu.pdf du-lieu.xlsx

import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import Anthropic from "@anthropic-ai/sdk";
import { guiYeuCau, layKetQua, linkConsole, NGAN_SACH_MAC_DINH_CENT, taoPhien, theoDoi } from "./thanh-trung.js";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    "cau-tra-loi": { type: "string" },
    "cau-tra-loi-file": { type: "string" },
    "cau-hoi": { type: "string" },
    "cau-hoi-file": { type: "string" },
    "ghi-chu": { type: "string" },
    "ngan-sach": { type: "string" }, // USD
    "so-vong": { type: "string" },
    ra: { type: "string" },
    help: { type: "boolean", short: "h" },
  },
});

if (values.help || (!values["cau-tra-loi"] && !values["cau-tra-loi-file"])) {
  console.log(`Cách dùng:
  npm run thanh-trung -- --cau-tra-loi "<câu trả lời cần phản biện>" [--cau-hoi "<câu hỏi gốc>"] [file tài liệu...]
Tùy chọn:
  --cau-tra-loi-file <tệp>  đọc câu trả lời từ tệp thay vì --cau-tra-loi
  --cau-hoi-file <tệp>      đọc câu hỏi gốc từ tệp thay vì --cau-hoi
  --ghi-chu "<...>"         bối cảnh, phần muốn soát kỹ
  --ngan-sach <USD>         hạn mức mỗi lần phản biện (mặc định ${NGAN_SACH_MAC_DINH_CENT / 100})
  --so-vong <n>             số vòng chấm tối đa (mặc định 3)
  --ra <thư mục>            nơi lưu báo cáo (mặc định ./ket-qua/<mã phiên>)`);
  process.exit(values.help ? 0 : 1);
}

const docTep = (p?: string) => (p ? fs.readFileSync(p, "utf8") : undefined);
const yc = {
  cauTraLoi: values["cau-tra-loi"] ?? docTep(values["cau-tra-loi-file"])!,
  cauHoi: values["cau-hoi"] ?? docTep(values["cau-hoi-file"]),
  tep: positionals.map((p) => ({ ten: path.basename(p), noiDung: fs.readFileSync(p) })),
  ghiChu: values["ghi-chu"],
  nganSachCent: values["ngan-sach"] ? Math.round(Number(values["ngan-sach"]) * 100) : undefined,
  soVongToiDa: values["so-vong"] ? Number(values["so-vong"]) : undefined,
};

const client = new Anthropic();
const session = await taoPhien(client, yc, { guiNgay: false, nguon: "cli" });
console.log(`Phiên: ${session.id}\nXem trực tiếp: ${linkConsole(session.id)}\n`);

// Mở luồng sự kiện trước, rồi mới gửi yêu cầu, để không bỏ sót sự kiện đầu.
const theoDoiXong = theoDoi(client, session.id);
await guiYeuCau(client, session.id, yc);
const lyDo = await theoDoiXong;

const thuMuc = values.ra ?? path.join("ket-qua", session.id);
const { baoCao, tep: ra } = await layKetQua(client, session.id, thuMuc);
console.log(`\n--- Kết thúc (${lyDo}) ---`);
if (lyDo === "budget_reached") console.log("⚠️ Đã chạm hạn mức chi tiêu, báo cáo có thể chưa hoàn chỉnh.");
console.log(`Đã lưu ${ra.length} file vào ${thuMuc}`);
console.log(baoCao ? `\n${baoCao}` : "Không thấy bao-cao-phan-bien.md, hãy mở link phiên ở trên để xem.");
