const fs = require("node:fs");
const path = require("node:path");

const apiBaseUrl = String(
  process.env.VITE_API_BASE_URL ||
    process.env.NEXT_PUBLIC_API_BASE_URL ||
    process.env.AICUT_API_BASE_URL ||
    ""
)
  .trim()
  .replace(/\/+$/, "");

const outPath = path.resolve(__dirname, "..", "app", "static", "js", "runtime_config.js");
const contents =
  "// Generated at build time by scripts/build_static_config.js\n" +
  `window.__AICUT_CONFIG__ = { apiBaseUrl: ${JSON.stringify(apiBaseUrl)} };\n`;

fs.writeFileSync(outPath, contents, "utf8");
console.log(`[AiCUT build] runtime_config.js apiBaseUrl=${apiBaseUrl || "(same-origin)"}`);
