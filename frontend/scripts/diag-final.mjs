/** 伴读构图终诊：标题/宽度/空白/返回按钮。 */
import { chromium } from "@playwright/test";
const browser = await chromium.launch({ headless: false });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const errs = [];
page.on("pageerror", (e) => errs.push(String(e).slice(0, 100)));
await page.goto("http://localhost:5173/material/3/pdf", { waitUntil: "networkidle" });
await page.waitForSelector(".react-pdf__Page__canvas", { timeout: 30000 });
await page.waitForTimeout(800);
const d = await page.evaluate(() => {
  const r = (sel) => { const el = document.querySelector(sel); return el ? el.getBoundingClientRect() : null; };
  const reader = r(".pdf-reader");
  const canvas = r(".react-pdf__Page__canvas");
  const scroll = r(".pdf-scroll");
  const back = Array.from(document.querySelectorAll("button")).filter((b) => /返回/.test(b.textContent ?? ""));
  return {
    toolbarTitle: document.querySelector(".pdf-title")?.textContent?.trim() ?? "",
    sideTitle: document.querySelector(".pdf-side-title")?.textContent ?? "",
    reader: { w: Math.round(reader.width), x: Math.round(reader.left) },
    canvas: { w: Math.round(canvas.width), x: Math.round(canvas.left), right: Math.round(canvas.right) },
    scroll: { w: Math.round(scroll.width), right: Math.round(scroll.right) },
    rightGap: Math.round(window.innerWidth - scroll.right),
    backButtons: back.map((b) => b.textContent?.trim()),
    baseWidthPx: canvas.width,
  };
});
console.log("[diag]", JSON.stringify(d));
console.log("[errs]", errs.length);
await page.screenshot({ path: "debug-shots/diag-final.png" });
await browser.close();
