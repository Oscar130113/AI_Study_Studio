import { chromium } from "@playwright/test";
const browser = await chromium.launch({ headless: false });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
await page.goto("http://localhost:5173/home", { waitUntil: "networkidle" });
await page.waitForTimeout(700);
const d = await page.evaluate(() => {
  const b = document.querySelector(".sidebar-collapse");
  const r = b.getBoundingClientRect();
  const cs = getComputedStyle(b);
  const logo = document.querySelector(".sidebar-logo").getBoundingClientRect();
  return {
    btn: { top: Math.round(r.top), left: Math.round(r.left), w: Math.round(r.width), h: Math.round(r.height) },
    logoBox: { top: Math.round(logo.top), h: Math.round(logo.height), w: Math.round(logo.width) },
    opacity: cs.opacity, display: cs.display, visibility: cs.visibility,
    parentOverflow: getComputedStyle(b.parentElement).overflow,
  };
});
console.log("[key]", JSON.stringify(d));
await browser.close();
