import { chromium } from "@playwright/test";
const browser = await chromium.launch({ headless: false });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();

// 设置页控件 480
await page.goto("http://localhost:5173/settings", { waitUntil: "networkidle" });
await page.waitForTimeout(600);
const inputW = await page.evaluate(() => {
  const i = document.querySelector(".settings-input");
  return i ? Math.round(i.getBoundingClientRect().width) : 0;
});
console.log("[extra]", inputW >= 400 && inputW <= 480 ? "✅" : "❌", `控件宽 ${inputW}px（400-480 规格区间）`);
await page.screenshot({ path: "debug-shots/final-settings.png" });

// 宣传卡
await page.goto("http://localhost:5173/demo-card", { waitUntil: "networkidle" });
await page.waitForTimeout(600);
const card = await page.evaluate(() => !!document.querySelector(".stage-window"));
console.log("[extra]", card ? "✅" : "❌", "Stageshow 宣传卡渲染");
await page.screenshot({ path: "debug-shots/stageshow-card.png", fullPage: true });
await browser.close();
