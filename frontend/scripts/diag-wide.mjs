import { chromium } from "@playwright/test";
const browser = await chromium.launch({ headless: false });
const page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
await page.goto("http://localhost:5173/material/3/pdf", { waitUntil: "networkidle" });
await page.waitForSelector(".react-pdf__Page__canvas", { timeout: 30000 });
await page.waitForTimeout(900);
const d = await page.evaluate(() => {
  const r = (sel) => { const el = document.querySelector(sel); return el ? el.getBoundingClientRect() : null; };
  const reader = r(".pdf-reader");
  const canvas = r(".react-pdf__Page__canvas");
  const scroll = r(".pdf-scroll");
  return {
    readerW: Math.round(reader.width),
    scrollW: Math.round(scroll.width),
    canvasW: Math.round(canvas.width),
    rightGap: Math.round(window.innerWidth - scroll.right),
    baseWidthCap: 1600,
  };
});
console.log("[wide]", JSON.stringify(d));
await page.screenshot({ path: "debug-shots/diag-wide.png" });
await browser.close();
