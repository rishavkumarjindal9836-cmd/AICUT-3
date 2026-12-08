import { defineConfig } from "@playwright/test";

const cleanPath = (process.env.PATH || process.env.Path || "")
  .split(";")
  .map((entry) => entry.replace(/"/g, "").trim())
  .filter(Boolean)
  .join(";");

export default defineConfig({
  testDir: "./e2e",
  timeout: 180_000,
  expect: {
    timeout: 20_000,
  },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: "http://127.0.0.1:8000",
    headless: true,
    acceptDownloads: true,
    viewport: { width: 1440, height: 920 },
  },
  webServer: {
    command: "python -m uvicorn app.main:app --host 127.0.0.1 --port 8000",
    url: "http://127.0.0.1:8000/api/health",
    reuseExistingServer: true,
    timeout: 60_000,
    env: {
      ...process.env,
      PATH: cleanPath,
    },
  },
});
