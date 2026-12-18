import { chromium } from "@playwright/test";
const b = await chromium.launch({ headless: false, args: ["--autoplay-policy=no-user-gesture-required"] });
const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
await p.goto(`http://localhost:5173/material/3/pdf?page=12&title=${encodeURIComponent("13.2 与三角形有关的线段")}`, { waitUntil: "networkidle" });
await p.waitForSelector(".react-pdf__Page__canvas", { timeout: 60000 });
await p.waitForTimeout(1000);
await p.locator(".pdf-start-btn").click();
// 等备课完成
for (let w = 0; w < 50; w++) {
  await p.waitForTimeout(3000);
  const n = await p.evaluate(() => document.querySelectorAll(".pdf-side-seg").length);
  if (n > 0) { console.log("[segs-ready]", n); break; }
}
const pages = new Set();
const caps = new Set();
for (let i = 0; i < 40; i++) {
  await p.waitForTimeout(4000);
  const s = await p.evaluate(() => ({
    page: document.querySelector(".pdf-pager-input")?.value,
    seg: document.querySelector(".pdf-side-seg.active")?.textContent?.slice(0, 20) ?? "",
    kq: document.querySelectorAll(".pdf-keyquote").length,
    audio: window.__pdfAudio?.currentTime ?? -1,
  }));
  pages.add(s.page);
  if (s.seg) caps.add(s.seg);
  if (s.audio < 0) break;
  if (i % 5 === 0) console.log(`[t+${i*4}s]`, JSON.stringify(s));
}
console.log("[pages-visited]", [...pages].join(","));
console.log("[segs-played]", caps.size);
await b.close();
