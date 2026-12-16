/** 折叠态诊断：展开键/重复图标/头像/伴读分屏宽度。 */
import { chromium } from "@playwright/test";
const browser = await chromium.launch({ headless: false });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const errs = [];
page.on("pageerror", (e) => errs.push(String(e).slice(0, 100)));

// 首页折叠
await page.goto("http://localhost:5173/home", { waitUntil: "networkidle" });
await page.waitForTimeout(700);
const home = await page.evaluate(() => {
  const vis = (el) => { if (!el) return 0; const r = el.getBoundingClientRect(); return (r.width > 2 && r.height > 2 && getComputedStyle(el).visibility !== "hidden") ? 1 : 0; };
  return {
    collapseBtns: document.querySelectorAll(".sidebar-collapse").length,
    collapseVisible: vis(document.querySelector(".sidebar-collapse")),
    newChatBtns: vis(document.querySelector(".new-chat-btn")),
    uploadBtns: vis(document.querySelector(".new-material-btn")),
    logos: vis(document.querySelector(".logo-mark")),
    avatars: vis(document.querySelector(".user-avatar")),
    navLinks: Array.from(document.querySelectorAll(".side-link")).filter((el) => vis(el)).length,
    sideW: Math.round(document.querySelector(".sidebar")?.getBoundingClientRect().width ?? 0),
    icons: Array.from(document.querySelectorAll(".sidebar svg")).filter((s) => vis(s)).length,
  };
});
console.log("[home]", JSON.stringify(home));
await page.screenshot({ path: "debug-shots/diag-home-collapsed.png" });

// 伴读页折叠
await page.goto("http://localhost:5173/material/3/pdf", { waitUntil: "networkidle" });
await page.waitForSelector(".react-pdf__Page__canvas", { timeout: 30000 });
await page.waitForTimeout(600);
const reader = await page.evaluate(() => {
  const r = document.querySelector(".pdf-reader")?.getBoundingClientRect();
  const c = document.querySelector(".react-pdf__Page__canvas")?.getBoundingClientRect();
  const s = document.querySelector(".pdf-scroll")?.getBoundingClientRect();
  const side = document.querySelector(".sidebar")?.getBoundingClientRect();
  return {
    sideW: Math.round(side?.width ?? 0),
    readerW: Math.round(r?.width ?? 0),
    canvasW: Math.round(c?.width ?? 0),
    scrollW: Math.round(s?.width ?? 0),
    rightGap: Math.round(window.innerWidth - (s?.right ?? 0)),
    canvasCentered: c && s ? Math.abs((c.left - s.left) - (s.right - c.right)) < 40 : false,
  };
});
console.log("[reader]", JSON.stringify(reader));
await page.screenshot({ path: "debug-shots/diag-reader-collapsed.png" });
console.log("[errs]", errs.length, errs.slice(0, 2));
await browser.close();
