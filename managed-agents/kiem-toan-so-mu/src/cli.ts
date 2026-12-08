// Gọi con phản biện từ dòng lệnh.
//
//   npm run phan-bien -- --ket-qua "480 CN, 792.575 cây, 476 kg (A 157, B 158, C 161)" \
//       --ghi-chu "Soát sổ ngày 08/12, tổ 1" "Nhap mu T12.26.xlsx"
//
//   npm run phan-bien -- --ket-qua-file ket-qua.txt du-lieu.csv --ngan-sach 3 --ra ./ket-qua

import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import Anthropic from "@anthropic-ai/sdk";
import { guiYeuCau, layKetQua, linkConsole, NGAN_SACH_MAC_DINH_CENT, taoPhien, theoDoi } from "./phan-bien.js";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    "ket-qua": { type: "string" },
    "ket-qua-file": { type: "string" },
    "ghi-chu": { type: "string" },
    "ngan-sach": { type: "string" }, // USD
    "so-vong": { type: "string" },
    ra: { type: "string" },
    help: { type: "boolean", short: "h" },
  },
});

if (values.help || (!values["ket-qua"] && !values["ket-qua-file"])) {
  console.log(`Cách dùng:
  npm run phan-bien -- --ket-qua "<kết quả của con chính>" [file dữ liệu gốc...]
Tùy chọn:
  --ket-qua-file <tệp>   đọc kết quả từ tệp thay vì --ket-qua
  --ghi-chu "<...>"      việc gì, ngày nào, tổ nào
  --ngan-sach <USD>      hạn mức mỗi lần soát (mặc định ${NGAN_SACH_MAC_DINH_CENT / 100})
  --so-vong <n>          số vòng chấm tối đa (mặc định 3)
  --ra <thư mục>         nơi lưu báo cáo (mặc định ./ket-qua/<mã phiên>)`);
  process.exit(values.help ? 0 : 1);
}

const ketQua = values["ket-qua"] ?? fs.readFileSync(values["ket-qua-file"]!, "utf8");
const tep = positionals.map((p) => ({ ten: path.basename(p), noiDung: fs.readFileSync(p) }));
const nganSachCent = values["ngan-sach"] ? Math.round(Number(values["ngan-sach"]) * 100) : undefined;
const yc = {
  ketQua,
  tep,
  ghiChu: values["ghi-chu"],
  nganSachCent,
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
