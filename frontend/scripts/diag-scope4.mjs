import { chromium } from "@playwright/test";
const b = await chromium.launch({ headless: false, args: ["--autoplay-policy=no-user-gesture-required"] });
const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
// 带 title 进伴读 → 应命中知识树范围（13.2 是 12-15 页）
await p.goto(`http://localhost:5173/material/3/pdf?page=12&title=${encodeURIComponent("13.2 与三角形有关的线段")}`, { waitUntil: "networkidle" });
await p.waitForSelector(".react-pdf__Page__canvas", { timeout: 60000 });
await p.waitForTimeout(1200);
await p.locator(".pdf-start-btn").click();
for (let i = 0; i < 30; i++) {
  await p.waitForTimeout(4000);
  const s = await p.evaluate(() => ({
    segs: document.querySelectorAll(".pdf-side-seg").length,
    scope: document.querySelector(".pdf-side-scope")?.textContent?.trim() ?? "",
    cap: document.querySelector(".pdf-side-caption p")?.textContent?.slice(0, 44) ?? "",
    audio: window.__pdfAudio?.currentTime ?? -1,
    page: document.querySelector(".pdf-pager-input")?.value,
  }));
  if (s.audio > 0.3) { console.log("[play]", JSON.stringify(s)); break; }
  if (i % 4 === 0) console.log(`[t+${i*4}s]`, JSON.stringify(s));
}
await p.waitForTimeout(6000);
const pages = await p.evaluate(() => document.querySelector(".pdf-pager-input")?.value);
console.log("[page-after]", pages);
await p.screenshot({ path: "debug-shots/scope-real-node.png" });
await b.close();
