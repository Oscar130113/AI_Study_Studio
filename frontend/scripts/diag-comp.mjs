import { chromium } from "@playwright/test";
const b = await chromium.launch({ headless: false, args: ["--autoplay-policy=no-user-gesture-required"] });
const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
p.on("console", (m) => { if (m.type() === "error") console.log("[console]", m.text().slice(0, 120)); });
await p.goto("http://localhost:5173/material/3/pdf", { waitUntil: "networkidle" });
await p.waitForSelector(".react-pdf__Page__canvas", { timeout: 30000 });
await p.waitForTimeout(600);
const t0 = Date.now();
await p.locator(".pdf-start-btn").click();
for (let i = 0; i < 12; i++) {
  await p.waitForTimeout(5000);
  const s = await p.evaluate(() => ({
    segs: document.querySelectorAll(".pdf-side-seg").length,
    audio: window.__pdfAudio?.currentTime ?? -1,
    kq: document.querySelectorAll(".pdf-keyquote").length,
    state: document.querySelector(".pdf-side-status")?.textContent ?? "",
  }));
  console.log(`[t+${Math.round((Date.now() - t0) / 1000)}s]`, JSON.stringify(s));
  if (s.audio > 0.1) break;
}
await b.close();
