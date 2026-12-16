import { chromium } from "@playwright/test";
const browser = await chromium.launch({ headless: false });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
await page.goto("http://localhost:5173/home", { waitUntil: "networkidle" });
await page.waitForTimeout(700);
const d = await page.evaluate(() => {
  const pick = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { top: Math.round(r.top), left: Math.round(r.left), h: Math.round(r.height), w: Math.round(r.width) };
  };
  return {
    logo: pick(".sidebar-home-btn"),
    collapse: pick(".sidebar-collapse"),
    newChat: pick(".new-chat-btn"),
    newMaterial: pick(".new-material-btn"),
  };
});
console.log("[pos]", JSON.stringify(d));
await browser.close();
