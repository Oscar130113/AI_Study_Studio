/** 折叠态终验：首页图标唯一性 + 伴读分屏自适应 + 往返稳定。 */
import { chromium } from "@playwright/test";
const browser = await chromium.launch({ headless: false });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();

await page.goto("http://localhost:5173/home", { waitUntil: "networkidle" });
await page.waitForTimeout(700);
await page.screenshot({ path: "debug-shots/final-collapsed-home.png" });
await page.keyboard.press("ControlOrMeta+b");
await page.waitForTimeout(500);
await page.screenshot({ path: "debug-shots/final-expanded-home.png" });

await page.goto("http://localhost:5173/material/3/pdf", { waitUntil: "networkidle" });
await page.waitForSelector(".react-pdf__Page__canvas", { timeout: 30000 });
await page.waitForTimeout(600);
const before = await page.evaluate(() => ({
  side: Math.round(document.querySelector(".sidebar").getBoundingClientRect().width),
  canvas: Math.round(document.querySelector(".react-pdf__Page__canvas").getBoundingClientRect().width),
  scrollW: Math.round(document.querySelector(".pdf-scroll").getBoundingClientRect().width),
}));
await page.keyboard.press("ControlOrMeta+b");
await page.waitForTimeout(900);
const after = await page.evaluate(() => ({
  side: Math.round(document.querySelector(".sidebar").getBoundingClientRect().width),
  canvas: Math.round(document.querySelector(".react-pdf__Page__canvas").getBoundingClientRect().width),
  scrollW: Math.round(document.querySelector(".pdf-scroll").getBoundingClientRect().width),
  collapseBtn: (() => { const b = document.querySelector(".sidebar-collapse"); if (!b) return false; const r = b.getBoundingClientRect(); return r.width > 20 && r.height > 20; })(),
  chatIcon: (() => { const s = document.querySelector(".new-chat-btn .icon-collapsed"); return s ? getComputedStyle(s).display : "none"; })(),
}));
console.log("[before]", JSON.stringify(before));
console.log("[after]", JSON.stringify(after));
await page.screenshot({ path: "debug-shots/final-collapsed-reader.png" });
await page.keyboard.press("ControlOrMeta+b");
await page.waitForTimeout(900);
const expand = await page.evaluate(() => ({
  side: Math.round(document.querySelector(".sidebar").getBoundingClientRect().width),
  canvas: Math.round(document.querySelector(".react-pdf__Page__canvas").getBoundingClientRect().width),
}));
console.log("[expand]", JSON.stringify(expand));
await page.screenshot({ path: "debug-shots/final-expanded-reader.png" });
await browser.close();
