/** Fit-Page 缩放终验：1440/1280 双视口，无横向滚动、整页容纳、缩放 100% 稳定、标题正确。 */
import { chromium } from "@playwright/test";
import { writeFileSync } from "node:fs";
const log = (...a) => console.log("[fit]", ...a);

async function testViewport(browser, W, H) {
  const page = await (await browser.newContext({ viewport: { width: W, height: H } })).newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push(String(e).slice(0, 100)));
  await page.goto("http://localhost:5173/material/3/pdf", { waitUntil: "networkidle" });
  await page.waitForSelector(".react-pdf__Page__canvas", { timeout: 30000 });
  await page.waitForTimeout(900);
  const d = await page.evaluate(() => {
    const sc = document.querySelector(".pdf-scroll");
    const c = document.querySelector(".react-pdf__Page__canvas").getBoundingClientRect();
    const sr = sc.getBoundingClientRect();
    return {
      canvasW: Math.round(c.width), canvasH: Math.round(c.height),
      scrollW: Math.round(sr.width), scrollH: Math.round(sr.height),
      hasHScroll: sc.scrollWidth > sc.clientWidth + 2,
      pageFits: c.height <= sr.height + 4,      // 整页完整容纳（fit-page）
      zoomText: document.querySelector(".pdf-zoom-val")?.textContent ?? "",
      title: document.querySelector(".pdf-title")?.textContent?.trim() ?? "",
      centered: Math.abs((c.left - sr.left) - (sr.right - c.right)) < 20,
    };
  });
  // 缩放稳定性：等 1.5s 再量一次，宽度不变（无反复横跳）
  await page.waitForTimeout(1500);
  const c2 = await page.evaluate(() => Math.round(document.querySelector(".react-pdf__Page__canvas").getBoundingClientRect().width));
  const stable = Math.abs(c2 - d.canvasW) <= 1;
  const pass = !d.hasHScroll && d.pageFits && d.zoomText === "100%" && stable && errs.length === 0 && !d.title.includes("未命名");
  log(`${W}×${H}:`, JSON.stringify(d), "| 稳定:", stable, "| pageerror:", errs.length, pass ? "✅" : "❌");
  await page.screenshot({ path: `debug-shots/fitpage-${W}.png` });
  await page.close();
  return pass;
}

const browser = await chromium.launch({ headless: false, args: ["--autoplay-policy=no-user-gesture-required"] });
const r1 = await testViewport(browser, 1440, 900);
const r2 = await testViewport(browser, 1280, 800);
await browser.close();
writeFileSync("debug-shots/fitpage-report.json", JSON.stringify({ r1, r2 }, null, 2));
log("════ Fit-Page 终验:", r1 && r2 ? "✅ 双视口全部通过" : "❌ 有失败", "════");
process.exit(r1 && r2 ? 0 : 2);
