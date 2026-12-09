// File khởi động cho "Setup Node.js App" trên hosting (DirectAdmin/cPanel, CloudLinux, LiteSpeed).
// Trình chạy của hosting nạp file bằng require(), nên file này là CommonJS và nạp connector (ESM) đã biên dịch trong dist/.
import("./dist/mcp-server.js").catch((err) => {
  console.error("Không khởi động được connector Thành Trung:", err);
  process.exit(1);
});
