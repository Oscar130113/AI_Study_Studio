import { chromium } from "@playwright/test";
const browser = await chromium.launch({ headless: false });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
await page.goto("http://localhost:5173/settings", { waitUntil: "networkidle" });
await page.waitForTimeout(800);
await page.evaluate(() => {
  const el = document.querySelector(".settings-danger");
  el?.scrollIntoView({ block: "center" });
});
await page.waitForTimeout(400);
await page.screenshot({ path: "debug-shots/settings-danger.png" });
await browser.close();
console.log("[danger] saved");
