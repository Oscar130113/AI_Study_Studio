import { chromium } from "@playwright/test";
const browser = await chromium.launch({ headless: false });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
await page.goto("http://localhost:5173/settings", { waitUntil: "networkidle" });
await page.waitForTimeout(800);
const m = await page.evaluate(() => {
  const groups = document.querySelectorAll(".settings-group");
  const lines = document.querySelectorAll(".settings-line");
  const input = document.querySelector(".settings-line .settings-input");
  const danger = document.querySelector(".settings-danger");
  return {
    groups: groups.length,
    lines: lines.length,
    leftRight: input ? getComputedStyle(input.closest(".settings-line")).justifyContent : "",
    dangerPresent: !!danger,
    dangerTitle: danger?.querySelector(".settings-group-title")?.textContent ?? "",
  };
});
console.log("[settings]", JSON.stringify(m));
await page.screenshot({ path: "debug-shots/settings-groups.png" });
await page.locator(".settings-tab", { hasText: "高级设置" }).click();
await page.waitForTimeout(500);
await page.screenshot({ path: "debug-shots/settings-advanced.png" });
await browser.close();
