import { chromium } from "@playwright/test";
const browser = await chromium.launch({ headless: false });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
await page.goto("http://localhost:5173/home", { waitUntil: "networkidle" });
await page.waitForTimeout(700);
await page.locator(".sidebar-collapse").screenshot({ path: "debug-shots/key-only.png" });
const logo = await page.locator(".sidebar-logo").screenshot({ path: "debug-shots/head-only.png" });
await browser.close();
console.log("[done]");
