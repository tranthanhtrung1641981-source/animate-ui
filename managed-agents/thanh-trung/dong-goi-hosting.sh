#!/usr/bin/env bash
# Đóng gói connector Thành Trung để tải lên hosting có "Setup Node.js App" (DirectAdmin/cPanel).
# Kết quả: goi-hosting/thanh-trung-hosting.zip (không chứa node_modules, không chứa bí mật).
set -euo pipefail
cd "$(dirname "$0")"
rm -rf dist goi-hosting
npx tsc -p tsconfig.build.json
mkdir -p goi-hosting/thanh-trung
cp -r app.cjs dist agents environments HUONG-DAN-HOSTING.md goi-hosting/thanh-trung/
rm -f goi-hosting/thanh-trung/dist/cli.js
# package.json gọn cho hosting: chỉ thư viện cần khi chạy, lệnh chạy bằng node (không cần tsx/typescript).
node -e '
const p = require("./package.json");
const giu = ["@anthropic-ai/sdk", "@modelcontextprotocol/sdk", "zod", "yaml"];
const out = {
  name: p.name, private: true, type: "module", engines: p.engines,
  main: "app.cjs",
  scripts: { start: "node app.cjs", "tao-agent": "node dist/tao-agent.js" },
  dependencies: Object.fromEntries(giu.map((k) => [k, p.dependencies[k]])),
};
require("fs").writeFileSync("goi-hosting/thanh-trung/package.json", JSON.stringify(out, null, 2) + "\n");
'
(cd goi-hosting && python3 -c "
import os, zipfile
with zipfile.ZipFile('thanh-trung-hosting.zip', 'w', zipfile.ZIP_DEFLATED) as z:
    for root, _, files in os.walk('thanh-trung'):
        for f in files:
            z.write(os.path.join(root, f))
")
echo "Đã tạo goi-hosting/thanh-trung-hosting.zip"
