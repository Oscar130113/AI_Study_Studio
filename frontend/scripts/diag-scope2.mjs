import { chromium } from "@playwright/test";
const b = await chromium.launch({ headless: false, args: ["--autoplay-policy=no-user-gesture-required"] });
const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const errs = [];
p.on("pageerror", (e) => errs.push(e.message.slice(0, 100)));

// 从侧栏点一个知识点（13.2 小节）
await p.goto("http://localhost:5173/material/3", { waitUntil: "networkidle" });
await p.waitForTimeout(1000);
await p.locator(".side-chapter", { hasText: "与三角形有关的线段" }).first().click().catch(async () => {
  // 若不在侧栏，点章进入
  await p.locator(".side-chapter").nth(2).click();
});
await p.waitForTimeout(1500);
const url = p.url();
console.log("[url]", url);

// 若进了讲解页，点教材伴读
if (url.includes("/chat")) {
  await p.waitForSelector(".composer-chip", { timeout: 60000 }).catch(() => {});
  await p.waitForTimeout(2000);
  const nodeInfo = await p.evaluate(() => {
    const chips = Array.from(document.querySelectorAll(".composer-chip")).map(c => c.textContent);
    return { chips, title: document.querySelector(".doc-title")?.textContent };
  });
  console.log("[node]", JSON.stringify(nodeInfo));
  await p.locator(".composer-chip", { hasText: "教材伴读" }).click();
  await p.waitForSelector(".react-pdf__Page__canvas", { timeout: 60000 });
  await p.waitForTimeout(1500);
  await p.locator(".pdf-start-btn").click();
  for (let i = 0; i < 30; i++) {
    await p.waitForTimeout(4000);
    const s = await p.evaluate(() => ({
      segs: document.querySelectorAll(".pdf-side-seg").length,
      scope: document.querySelector(".pdf-side-scope")?.textContent?.trim() ?? "",
      cap: document.querySelector(".pdf-side-caption p")?.textContent?.slice(0, 40) ?? "",
      audio: window.__pdfAudio?.currentTime ?? -1,
    }));
    if (s.audio > 0.3) { console.log("[play]", JSON.stringify(s)); break; }
    if (i % 3 === 0) console.log(`[t+${i*4}s]`, JSON.stringify(s));
  }
}
console.log("[errs]", errs.length, errs.slice(0,2));
await b.close();
