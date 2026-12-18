import { chromium } from "@playwright/test";
const b = await chromium.launch({ headless: false, args: ["--autoplay-policy=no-user-gesture-required"] });
const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
await p.goto("http://localhost:5173/material/3/pdf", { waitUntil: "networkidle" });
await p.waitForSelector(".react-pdf__Page__canvas", { timeout: 60000 });
await p.waitForTimeout(1000);
await p.locator(".pdf-start-btn").click();
for (let i = 0; i < 40; i++) {
  await p.waitForTimeout(3000);
  const s = await p.evaluate(() => ({
    segs: document.querySelectorAll(".pdf-side-seg").length,
    kq: document.querySelectorAll(".pdf-keyquote").length,
    audio: window.__pdfAudio?.currentTime ?? -1,
    cap: document.querySelector(".pdf-side-caption p")?.textContent?.slice(0, 40) ?? "",
    scope: document.querySelector(".pdf-side-scope")?.textContent ?? "",
  }));
  if (s.audio > 0.3) { console.log("[play]", JSON.stringify(s)); break; }
  if (i % 5 === 0) console.log(`[t+${i*3}s]`, JSON.stringify(s));
}
await b.close();
