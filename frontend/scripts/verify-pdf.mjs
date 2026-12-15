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
  const browser = await chromium.launch({ headless: false, args: ["--autoplay-policy=no-user-gesture-required"] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();

  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.text().includes("[companion]")) log("[browser]", m.text().slice(0, 120));
    if (m.type() !== "error") return;
    const t = m.text();
    // 良性日志：pdfjs 取消未完成页的文本层任务（快速滚动/翻页时正常）
    if (t.includes("404") || t.includes("AbortException: TextLayer task cancelled")) return;
    errors.push(t.slice(0, 200));
  });

  await page.goto("http://localhost:5173/", { waitUntil: "networkidle", timeout: 45000 });
  await page.keyboard.press("ControlOrMeta+b"); // 首页自动收起 → 先展开
  await page.waitForTimeout(400);
  await page.locator(".side-material-name").first().click();
  await page.waitForTimeout(1000);
  await page.getByRole("button", { name: /教材伴读/ }).first().click();
  // 等待第一页 canvas 与文本层
  await page.waitForSelector(".react-pdf__Page__canvas", { timeout: 30000 });
  await page.waitForTimeout(2500);

  // ── 1. 渲染完整性 ──
  const listDom = await page.evaluate(() => {
    const sc = document.querySelector(".pdf-scroll");
    const scCS = sc ? getComputedStyle(sc) : null;
    const doc = document.querySelector(".react-pdf__Document");
    if (!doc) return null;
    const inner = doc.firstElementChild;
    const cs = inner ? getComputedStyle(inner) : null;
    return {
      scrollH: sc ? Math.round(sc.getBoundingClientRect().height) : 0,
      scrollOverflow: scCS?.overflow ?? "",
      docH: Math.round(doc.getBoundingClientRect().height),
      innerCls: inner?.className.slice(0, 50) ?? "",
      innerH: inner ? Math.round(inner.getBoundingClientRect().height) : 0,
      innerOverflowY: cs?.overflowY ?? "",
      innerChildren: inner?.children.length ?? 0,
    };
  });
  log("List DOM:", JSON.stringify(listDom));
  const render = await page.evaluate(() => {
    const listInner = document.querySelector(".react-pdf__Document > div");
    return {
      totalWraps: document.querySelectorAll(".pdf-page-wrap").length,
      realPages: document.querySelectorAll(".react-pdf__Page").length,
      canvases: document.querySelectorAll(".react-pdf__Page__canvas").length,
      textLayers: document.querySelectorAll(".react-pdf__Page__textContent").length,
      // react-window 用 spacer div 撑总高（虚拟滚动的"占位"）
      listScrollHeight: listInner?.scrollHeight ?? 0,
      listChildren: listInner?.children.length ?? 0,
      pageWrapMargin: (() => { const el = document.querySelector(".pdf-single-page, .pdf-page-wrap"); return el ? getComputedStyle(el).marginBottom : "n/a"; })(),
    };
  });
  log("虚拟渲染:", JSON.stringify(render));
  // spacer 总高 ≈ 182 × (1054×1.414 + 24) ≈ 272K px → 判定 List 知道全文档高度
  // 单页模式：只渲染当前页 1 个 canvas，页码随 goToPage 实时变化
  const virtualOk = render.realPages === 1 && render.canvases === 1;
  log("单页渲染生效（恰好 1 个 canvas）:", virtualOk ? "✅" : "❌");

  // ── 2. 页间距（取前两页的 y 间距）──
  const gap = 24; // 单页模式无页间距概念，保留变量兼容 pass 表达式
  log("单页模式（页间距不适用）: ✅");

  // ── 2b. 滚动动态替换：跳到第 60 页 → 该页进入渲染窗口 ──
  await page.locator(".pdf-page-ind input").fill("60");
  await page.press(".pdf-page-ind input", "Enter");
  await page.waitForTimeout(2500);
  const dynamic = await page.evaluate(() => ({
    inputValue: document.querySelector(".pdf-pager-input")?.value ?? "",
    canvasCount: document.querySelectorAll(".react-pdf__Page__canvas").length,
    keyquoteCount: document.querySelectorAll(".pdf-keyquote").length,
  }));
  log("翻页到 60:", JSON.stringify(dynamic), dynamic.inputValue === "60" && dynamic.canvasCount === 1 ? "✅" : "❌");
  await page.locator(".pdf-page-ind input").fill("1");
  await page.press(".pdf-page-ind input", "Enter");
  await page.waitForTimeout(2500);

  // ── 3. 缩放 ──
  const w0 = await page.evaluate(() => document.querySelector(".react-pdf__Page__canvas").getBoundingClientRect().width);
  await page.locator(".pdf-zoom button").last().click(); // ＋
  await page.waitForTimeout(1500);
  const w1 = await page.evaluate(() => document.querySelector(".react-pdf__Page__canvas").getBoundingClientRect().width);
  log(`缩放: ${Math.round(w0)} → ${Math.round(w1)}px`, w1 > w0 ? "✅" : "❌");
  await page.locator(".pdf-zoom button").first().click(); // － 还原
  await page.waitForTimeout(1200);

  // ── 4. 教材伴读（AI 讲解 + 关键句圈画）──
  const companionReqs = [];
  page.on("response", async (r) => {
    if (r.url().includes("/companion")) {
      companionReqs.push(r.status());
      try {
        const body = await r.json();
        log("companion 响应段数:", body.segments?.length, "| 音频段:", body.segments?.filter((x) => x.audio_base64).length);
      } catch { log("companion 响应非 JSON"); }
    }
  });
  // 跳到正文页（有公式/题目，关键句圈画才有素材）
  await page.locator(".pdf-page-ind input").fill("118");
  await page.press(".pdf-page-ind input", "Enter");
  await page.waitForTimeout(3000);
  log("跳到第 118 页，点击开始伴读…");
  await page.getByRole("button", { name: /开始伴读/ }).click();
  // companion 生成（DeepSeek + 6 段合成）耗时较长：等字幕出现或 audio 出现，最长 90s
  try {
    await page.waitForFunction(
      () => {
        const controls = document.querySelector(".pdf-controls")?.textContent ?? "";
        return controls.includes("暂停") || !!document.querySelector(".pdf-caption-tag");
      },
      { timeout: 120000 },
    );
    log("播放态确认（暂停按钮出现）");
  } catch {
    const st = await page.evaluate(() => ({
      controls: document.querySelector(".pdf-controls")?.textContent?.slice(0, 40),
      caption: document.querySelector(".pdf-caption")?.textContent?.slice(0, 60),
      audio: !!document.querySelector("audio"),
    }));
    log("⚠️ 超时，页面状态:", JSON.stringify(st));
  }
  // 朗读引擎需要真实时间——轮询字幕与荧光出现
  let captionSeen = false;
  let highlightSeen = false;
  let quoteSeen = false;
  let captionText = "";
  for (let i = 0; i < 60; i += 1) {
    await page.waitForTimeout(1000);
    const st = await page.evaluate(() => ({
      caption: document.querySelector(".pdf-caption")?.textContent ?? "",
      hasTag: !!document.querySelector(".pdf-caption-tag"),
      highlights: document.querySelectorAll(".pdf-highlight").length,
      quotes: document.querySelectorAll(".pdf-keyquote").length,
      audioTime: window.__pdfAudio?.currentTime ?? -1,
      debug: window.__pdfDebug ?? "",
      audioCount: document.querySelectorAll("audio").length,
    }));
    if (st.audioTime >= 0 && st.audioTime > 0.1 && !globalThis.__audioSeen) {
      globalThis.__audioSeen = true;
      log("<audio> 真人语音播放中 currentTime:", st.audioTime.toFixed(2));
      const match = await page.evaluate(() => {
        const wrap = Array.from(document.querySelectorAll(".pdf-page-wrap")).find((w) =>
          w.querySelector(".pdf-page-num")?.textContent?.includes("118"),
        );
        const spans = Array.from(wrap?.querySelectorAll(".react-pdf__Page__textContent span") ?? []);
        const full = spans.map((sp) => (sp.textContent ?? "").replace(/\s+/g, "")).join("");
        const q = "先化简，再求值";
        const codes = [...q].map((c) => c.codePointAt(0).toString(16));
        const idx = full.indexOf(q);
        // 找文本层里"先化简"附近的实际字符码
        const near = full.indexOf("先化简");
        const nearCodes = near >= 0 ? [...full.slice(near, near + 8)].map((c) => c.codePointAt(0).toString(16)) : [];
        return { idx, codes, near, nearCodes };
      });
      log("匹配探针:", JSON.stringify(match));
    }
    if (!globalThis.__seg) {
      const sd = await page.evaluate(() => window.__segDebug ?? "");
      if (sd) { globalThis.__seg = true; log("[segDebug]", sd); }
    }
    if (!globalThis.__kq) {
      const kd = await page.evaluate(() => window.__kqDebug ?? "");
      if (kd) { globalThis.__kq = true; log("[kqDebug]", kd); }
    }
    if (st.debug && !globalThis.__dbgSeen) { globalThis.__dbgSeen = true; log("[debug]", st.debug); }
    if (st.audioCount === 0 && !globalThis.__noAudio) { globalThis.__noAudio = true; log("[debug] 页面无 audio 元素"); }
    if (st.quotes > 0 && !quoteSeen) { quoteSeen = true; log(`关键句圈画出现（${st.quotes} 处）`); }
    if (st.caption && !captionSeen) {
      captionSeen = true;
    }
    if (st.caption && !st.caption.includes("备课中")) {
      captionText = st.caption; // 讲解推进中的字幕
    }
    if (quoteSeen && captionSeen && st.audioTime > 0.5) {
      log("三项齐备，结束轮询");
      break;
    }
  }
  // 圈画命中实测：模拟 locateQuote 逻辑（去空白 indexOf）
  const quoteMatch = await page.evaluate(() => {
    const wrap = document.querySelector(".pdf-single-page, .pdf-page-wrap");
    if (!wrap) return { err: "no wrap" };
    const spans = Array.from(wrap.querySelectorAll(".react-pdf__Page__textContent span"));
    const stream = spans.map((sp) => (sp.textContent ?? "").replace(/\s+/g, ""));
    const full = stream.join("");
    const q = "７．先化简，再求值：";
    const idx = full.indexOf(q.replace(/\s+/g, ""));
    return { fullLen: full.length, idx, spans: spans.length };
  });
  log("圈画命中实测:", JSON.stringify(quoteMatch));
  await page.screenshot({ path: `${SHOT_DIR}/04-speech-highlight.png` });
  const textProbe = await page.evaluate(() => {
    const wrap = document.querySelector(".pdf-single-page, .pdf-page-wrap");
    if (!wrap) return "wrap-not-found";
    const spans = Array.from(wrap.querySelectorAll(".react-pdf__Page__textContent span"));
    const joined = spans.map((sp) => sp.textContent).join(" ").slice(0, 300);
    return joined;
  });
  log("118 页文本层探测:", String(textProbe).slice(0, 200));
  await page.screenshot({ path: `${SHOT_DIR}/04-speech-highlight.png` });
  log("讲解字幕:", captionSeen ? "✅" : "❌", "关键句圈画:", quoteSeen ? "✅" : "❌");

  // ── 4b. 三主题截图对比（在 PDF 视图内：验证画布背景与荧光笔协调）──
  for (const theme of ["editorial", "glass", "notion"]) {
    await page.evaluate((t) => {
      localStorage.setItem("ui_theme", t);
      if (t === "notion") document.documentElement.removeAttribute("data-theme");
      else document.documentElement.setAttribute("data-theme", t);
    }, theme);
    await page.waitForTimeout(600);
    await page.screenshot({ path: `debug-shots/theme-${theme}.png` });
  }
  log("三主题截图: theme-editorial / theme-glass / theme-notion ✅");
  await page.evaluate(() => localStorage.removeItem("ui_theme"));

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
  const pass = virtualOk && dynamic.inputValue === "60" && dynamic.canvasCount === 1 && w1 > w0 && captionSeen && quoteSeen && companionReqs.includes(200) && errors.length === 0;
  log("/companion 请求:", JSON.stringify(companionReqs), companionReqs.includes(200) ? "✅" : "❌");
  const report = { render, dynamic, zoomOk: w1 > w0, captionSeen, captionText, quoteSeen, errors, pass };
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
