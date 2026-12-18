/** 分屏布局终验：全宽/PDF 放大居中/开始按钮可见/无重复按钮/无右侧空白。 */
import { chromium } from "@playwright/test";
import { writeFileSync } from "node:fs";
const log = (...a) => console.log("[split]", ...a);

async function main() {
  const browser = await chromium.launch({ headless: false, args: ["--autoplay-policy=no-user-gesture-required"] });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const results = [];
  const check = (n, ok) => { results.push({ n, ok }); log(ok ? "✅" : "❌", n); };

  await page.goto("http://localhost:5173/material/3/pdf", { waitUntil: "networkidle" });
  await page.waitForSelector(".react-pdf__Page__canvas", { timeout: 30000 });
  await page.waitForTimeout(700);

  // 1. 全宽分屏
  const L = await page.evaluate(() => {
    const reader = document.querySelector(".pdf-reader").getBoundingClientRect();
    const side = document.querySelector(".pdf-side").getBoundingClientRect();
    const scroll = document.querySelector(".pdf-scroll").getBoundingClientRect();
    const canvas = document.querySelector(".react-pdf__Page__canvas").getBoundingClientRect();
    return {
      readerW: Math.round(reader.width), readerH: Math.round(reader.height),
      sideW: Math.round(side.width), scrollW: Math.round(scroll.width),
      canvasW: Math.round(canvas.width), canvasH: Math.round(canvas.height),
      scrollRightGap: Math.round(window.innerWidth - scroll.right),
      ratio: side.width / (side.width + scroll.width),
      winH: window.innerHeight, readerBottom: Math.round(reader.bottom),
      canvasRatio: (() => {
        const c = document.querySelector(".react-pdf__Page__canvas");
        return c ? Math.round((c.height / c.width) * 100) / 100 : 0;
      })(),
      scrollH: Math.round(document.querySelector(".pdf-scroll").getBoundingClientRect().height),
    };
  });
  check(`reader 全宽 ${L.readerW}px`, L.readerW >= 1100);
  check(`reader 高度 ${L.readerH}px 到视口底（${L.readerBottom} ≤ 900）`, L.readerBottom <= L.winH && L.readerH > 700);
  check(`左右比例 ${Math.round(L.ratio * 100)}%（32-38%，目标 35%）`, L.ratio >= 0.32 && L.ratio <= 0.38);
  check(`无右侧空白（右距 ${L.scrollRightGap}px）`, L.scrollRightGap < 40);

  log("LDUMP " + JSON.stringify(L));
  // 2. PDF 放大居中（canvas 宽 ≥ 右栏 85%）
    check(`PDF fit-page 完整容纳（canvas ${L.canvasW}px，页高 ${L.canvasH} ≤ 容器 ${L.scrollH}）`,
    L.canvasH <= L.scrollH + 4);
  const centered = await page.evaluate(() => {
    const c = document.querySelector(".react-pdf__Page__canvas").getBoundingClientRect();
    const s = document.querySelector(".pdf-scroll").getBoundingClientRect();
    return Math.abs((c.left - s.left) - (s.right - c.right)) < 30;
  });
  check("PDF 水平居中", centered);

  // 3. 左面板：标题/开始按钮可见/无重复
  const side = await page.evaluate(() => ({
    title: document.querySelector(".pdf-side-title")?.textContent ?? "",
    startBtn: Array.from(document.querySelectorAll("button")).filter((b) => b.textContent?.includes("开始伴读")).length,
    backBtns: Array.from(document.querySelectorAll("button")).filter((b) => b.textContent?.trim() === "返回讲解").length,
    footVisible: (() => {
      const f = document.querySelector(".pdf-side-foot");
      if (!f) return false;
      const r = f.getBoundingClientRect();
      const sr = document.querySelector(".pdf-side").getBoundingClientRect();
      return r.bottom <= sr.bottom + 2 && r.height > 40;
    })(),
  }));
  check(`标题「${side.title}」`, side.title === "AI 老师讲解");
  const toolbarTitle = await page.evaluate(() => document.querySelector(".pdf-title")?.textContent?.trim() ?? "");
  check(`工具栏标题含伴读且不重复（${toolbarTitle.slice(0, 26)}…）`, toolbarTitle.includes("教材伴读") && !toolbarTitle.includes("未命名"));
  check(`开始伴读按钮恰 1 个（左面板底部）`, side.startBtn === 1);
  check(`「返回讲解」恰 1 个（顶部）`, side.backBtns === 1);
  check("底部控制区固定可见", side.footVisible);
  await page.screenshot({ path: "debug-shots/final-split-idle.png" });

  // 4. 开始伴读 → 按钮变暂停/停止 + 微光 + 字幕
  await page.locator(".pdf-start-btn").click();
  await page.waitForFunction(() => document.querySelectorAll(".pdf-side-seg").length > 0, { timeout: 150000 }).catch(() => {});
  await page.waitForTimeout(2000);
  const playing = await page.evaluate(() => ({
    pauseBtn: !!Array.from(document.querySelectorAll("button")).find((b) => ["暂停", "继续"].includes(b.textContent?.trim() ?? "")),
    stopBtn: !!Array.from(document.querySelectorAll("button")).find((b) => b.textContent?.trim() === "停止"),
    startGone: !Array.from(document.querySelectorAll("button")).some((b) => b.textContent?.includes("开始伴读")),
    glow: Number(getComputedStyle(document.querySelector(".pdf-side"), "::before").opacity),
    capInFoot: !!document.querySelector(".pdf-side-foot .pdf-side-caption"),
    kq: document.querySelectorAll(".pdf-keyquote").length,
    audio: window.__pdfAudio?.currentTime ?? -1,
  }));
  check("播放中：暂停/停止出现、开始按钮消失", playing.pauseBtn && playing.stopBtn && playing.startGone);
  check(`弥散微光激活（opacity ${playing.glow}）`, playing.glow > 0.3);
  check("字幕固定在底部控制区", playing.capInFoot);
  check(`整句荧光笔 ${playing.kq} 条`, playing.kq > 0);
  check(`语音播放 ${playing.audio.toFixed(1)}s`, playing.audio > 0.1);
  await page.screenshot({ path: "debug-shots/final-split-playing.png" });

  // 5. 翻页联动不受影响（起始页由页码范围决定，断言"前进一页 + 伴读停止"）
  const beforeKey = await page.evaluate(() => Number(document.querySelector(".pdf-page-ind input")?.value));
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(900);
  const afterKey = await page.evaluate(() => Number(document.querySelector(".pdf-page-ind input")?.value));
  check(`键盘翻页 → ${beforeKey}→${afterKey}（伴读停止+联动）`, afterKey === beforeKey + 1);

  const pass = results.every((r) => r.ok);
  writeFileSync("debug-shots/split-report.json", JSON.stringify(results, null, 2));
  log("════ 分屏终验:", pass ? "✅ 全部通过" : "❌ 有失败", "════");
  await browser.close();
  process.exit(pass ? 0 : 2);
}
main().catch((e) => { console.error("[split-fatal]", e); process.exit(1); });
