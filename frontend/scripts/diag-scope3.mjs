import { chromium } from "@playwright/test";
const b = await chromium.launch({ headless: false, args: ["--autoplay-policy=no-user-gesture-required"] });
const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const errs = [];
p.on("pageerror", (e) => errs.push(e.message.slice(0, 100)));

// 直接进 13.2 章网格 → 点第一个子卡片
await p.goto("http://localhost:5173/material/3/chapter/" + encodeURIComponent("第十三章 三角形"), { waitUntil: "networkidle" });
await p.waitForTimeout(1200);
const cards = await p.evaluate(() => Array.from(document.querySelectorAll(".section-card-title")).map(c => c.textContent));
console.log("[cards]", JSON.stringify(cards));
await p.locator(".section-card").first().click();
await p.waitForTimeout(2500);
console.log("[url2]", p.url());
const info = await p.evaluate(() => ({
  title: document.querySelector(".doc-title")?.textContent,
  chips: Array.from(document.querySelectorAll(".composer-chip")).map(c => c.textContent),
}));
console.log("[node]", JSON.stringify(info));
await p.locator(".composer-chip", { hasText: "教材伴读" }).click();
await p.waitForSelector(".react-pdf__Page__canvas", { timeout: 60000 });
await p.waitForTimeout(1200);
await p.locator(".pdf-start-btn").click();
for (let i = 0; i < 30; i++) {
  await p.waitForTimeout(4000);
  const s = await p.evaluate(() => ({
    segs: document.querySelectorAll(".pdf-side-seg").length,
    scope: document.querySelector(".pdf-side-scope")?.textContent?.trim() ?? "",
    cap: document.querySelector(".pdf-side-caption p")?.textContent?.slice(0, 46) ?? "",
    audio: window.__pdfAudio?.currentTime ?? -1,
  }));
  if (s.audio > 0.3) { console.log("[play]", JSON.stringify(s)); break; }
  if (i % 3 === 0) console.log(`[t+${i*4}s]`, JSON.stringify(s));
}
console.log("[errs]", errs.length, errs.slice(0, 2));
await p.screenshot({ path: "debug-shots/scope-from-tutor.png" });
await b.close();
