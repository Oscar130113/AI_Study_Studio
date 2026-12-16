import { chromium } from "@playwright/test";
const browser = await chromium.launch({ headless: false });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const errs = [];
page.on("pageerror", (e) => errs.push(String(e).slice(0, 120)));
await page.goto("http://localhost:5173/material/3/pdf", { waitUntil: "networkidle" });
await page.waitForSelector(".react-pdf__Page__canvas", { timeout: 30000 });
await page.waitForTimeout(800);
const d = await page.evaluate(() => {
  const btn = Array.from(document.querySelectorAll("button")).find((b) => b.textContent?.includes("开始伴读"));
  const r = btn?.getBoundingClientRect();
  const cs = btn ? getComputedStyle(btn) : null;
  return {
    btn: r ? { top: Math.round(r.top), h: Math.round(r.height), w: Math.round(r.width) } : null,
    inViewport: r ? r.top >= 0 && r.bottom <= window.innerHeight : false,
    bg: cs?.backgroundColor, color: cs?.color,
    canvasW: Math.round(document.querySelector(".react-pdf__Page__canvas")?.getBoundingClientRect().width ?? 0),
    scrollW: Math.round(document.querySelector(".pdf-scroll")?.getBoundingClientRect().width ?? 0),
  };
});
console.log("[idle]", JSON.stringify(d));
console.log("[errs]", errs.length);
await page.screenshot({ path: "debug-shots/diag-idle.png" });
await browser.close();
