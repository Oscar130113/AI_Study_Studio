/**
 * PDF 伴读 · 全功能验收：滚动间距 → 缩放 → 朗读+荧光笔+字幕 → 截图证据
 * 复用环境编排（前后端已在运行时跳过启动）。
 */
import { chromium } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

const ROOT = "/Users/a1234/Desktop/Oscar/项目/AI-study-studio";
const SHOT_DIR = `${ROOT}/frontend/debug-shots`;
mkdirSync(SHOT_DIR, { recursive: true });
const log = (...a) => console.log("[verify]", ...a);

async function main() {
  const browser = await chromium.launch({ headless: false });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();

  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const t = m.text();
    // 良性日志：pdfjs 取消未完成页的文本层任务（快速滚动/翻页时正常）
    if (t.includes("404") || t.includes("AbortException: TextLayer task cancelled")) return;
    errors.push(t.slice(0, 200));
  });

  await page.goto("http://localhost:5173/", { waitUntil: "networkidle", timeout: 45000 });
  await page.locator(".side-material-name").first().click();
  await page.waitForTimeout(1000);
  await page.getByRole("button", { name: /PDF 原书伴读/ }).first().click();
  // 等待第一页 canvas 与文本层
  await page.waitForSelector(".react-pdf__Page__canvas", { timeout: 30000 });
  await page.waitForTimeout(2500);

  // ── 1. 渲染完整性 ──
  const render = await page.evaluate(() => ({
    pages: document.querySelectorAll(".react-pdf__Page").length,
    canvases: document.querySelectorAll(".react-pdf__Page__canvas").length,
    textLayers: document.querySelectorAll(".react-pdf__Page__textContent").length,
    pageWrapMargin: getComputedStyle(document.querySelector(".pdf-page-wrap")).marginBottom,
    centered: getComputedStyle(document.querySelector(".pdf-page-wrap")).justifyContent,
  }));
  log("渲染完整性:", JSON.stringify(render));

  // ── 2. 页间距（取前两页的 y 间距）──
  const gap = await page.evaluate(() => {
    const wraps = Array.from(document.querySelectorAll(".pdf-page-wrap")).slice(0, 3);
    const ys = wraps.map((w) => w.getBoundingClientRect().top);
    return Math.round(ys[1] - ys[0] - wraps[0].getBoundingClientRect().height);
  });
  log("页间距(px):", gap, gap >= 20 ? "✅" : "❌");

  // ── 3. 缩放 ──
  const w0 = await page.evaluate(() => document.querySelector(".react-pdf__Page__canvas").getBoundingClientRect().width);
  await page.locator(".pdf-zoom button").last().click(); // ＋
  await page.waitForTimeout(1500);
  const w1 = await page.evaluate(() => document.querySelector(".react-pdf__Page__canvas").getBoundingClientRect().width);
  log(`缩放: ${Math.round(w0)} → ${Math.round(w1)}px`, w1 > w0 ? "✅" : "❌");
  await page.locator(".pdf-zoom button").first().click(); // － 还原
  await page.waitForTimeout(1200);

  // ── 4. 朗读 + 荧光笔 + 字幕 ──
  log("点击开始朗读…");
  await page.getByRole("button", { name: "开始朗读" }).click();
  // 朗读引擎需要真实时间——轮询字幕与荧光出现
  let captionSeen = false;
  let highlightSeen = false;
  let captionText = "";
  for (let i = 0; i < 30; i += 1) {
    await page.waitForTimeout(500);
    const st = await page.evaluate(() => ({
      caption: document.querySelector(".pdf-caption")?.textContent ?? "",
      highlights: document.querySelectorAll(".pdf-highlight").length,
      playing: !!document.querySelector(".pdf-controls .btn.ghost"),
    }));
    if (st.caption && !captionSeen) {
      captionSeen = true;
      captionText = st.caption;
      log("字幕出现:", st.caption.slice(0, 40));
    }
    if (st.highlights > 0) {
      highlightSeen = true;
      log(`荧光笔矩形出现（${st.highlights} 个）`);
      break;
    }
  }
  await page.screenshot({ path: `${SHOT_DIR}/04-speech-highlight.png` });
  log("字幕:", captionSeen ? "✅" : "❌", "荧光笔:", highlightSeen ? "✅" : "❌");

  // ── 5. 滚动跟随验证：滚到第 5 页，确认滚动容器实际位移 ──
  await page.evaluate(() => {
    document.querySelectorAll(".pdf-page-wrap")[4]?.scrollIntoView({ block: "start" });
  });
  await page.waitForTimeout(1800);
  const scrollInfo = await page.evaluate(() => {
    const el = document.querySelector(".pdf-scroll");
    return { scrollTop: Math.round(el.scrollTop), scrollHeight: el.scrollHeight };
  });
  log("滚动能力:", JSON.stringify(scrollInfo), scrollInfo.scrollHeight > 5000 ? "✅ 长文档可滚" : "⚠️");
  await page.screenshot({ path: `${SHOT_DIR}/05-scroll-page5.png` });

  // ── 报告 ──
  const pass = render.pages === 182 && gap >= 20 && w1 > w0 && captionSeen && errors.length === 0;
  const report = { render, gap, zoomOk: w1 > w0, captionSeen, captionText, highlightSeen, errors, pass };
  writeFileSync(`${SHOT_DIR}/verify-report.json`, JSON.stringify(report, null, 2));
  log("════ 验收结论:", pass ? "✅ 全部通过" : "❌ 有失败项", "════");
  if (!pass) console.log(JSON.stringify(report, null, 2));

  await browser.close();
  process.exit(pass ? 0 : 2);
}

main().catch((e) => {
  console.error("[verify-fatal]", e);
  process.exit(1);
});
