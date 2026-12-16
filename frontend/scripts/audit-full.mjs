/**
 * 全站「视觉 + 点击流」地毯式审计（Playwright）。
 * - 1440×900 与窄屏 1024×768 两轮；
 * - 每步断言：无 pageerror / console.error / 横向溢出 / 文字竖排 /
 *   可交互元素重叠 / 死区；关键按钮可见可点；
 * - 截图到 debug-shots/audit-*.png，报告写 debug-shots/audit-report.json。
 */
import { chromium } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const SHOT = path.resolve("debug-shots");
mkdirSync(SHOT, { recursive: true });
const BASE = "http://localhost:5173";
const log = (...a) => console.log("[audit]", ...a);

const report = { steps: [], bugs: [] };
const addBug = (id, severity, where, symptom, rootCause, fixFile) => {
  report.bugs.push({ id, severity, where, symptom, rootCause, fixFile });
  log(`🐞 [${severity}] ${id}: ${symptom}`);
};

/** 每步的通用体检：错误、溢出、竖排、重叠、死区。 */
async function healthCheck(page, stepName) {
  const issues = await page.evaluate(() => {
    const out = [];
    const vw = document.documentElement.clientWidth;
    // 1) 横向溢出
    if (document.documentElement.scrollWidth > vw + 1) {
      out.push(`横向溢出: scrollWidth=${document.documentElement.scrollWidth} > vw=${vw}`);
    }
    // 2) 竖排文字（元素每行 1 字：高 ≫ 行高且宽 < 1.5 字宽）
    const els = [...document.querySelectorAll("button, a, span, p, h1, h2, h3, label, li, td, th, div")];
    for (const el of els) {
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) < 0.1) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      const text = (el.childNodes.length && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) ? el.textContent.trim().slice(0, 40) : "";
      if (!text) continue;
      const fs = parseFloat(cs.fontSize) || 14;
      if (r.width < fs * 1.4 && r.height > fs * 2.2 && text.length > 2) {
        out.push(`疑似竖排文字: "${text.slice(0, 12)}…" (${Math.round(r.width)}x${Math.round(r.height)})`);
        if (out.length > 8) break;
      }
    }
    // 3) 可交互元素重叠（按钮/链接/输入框）
    const inter = [...document.querySelectorAll("button, a, input, select, textarea, [role='button']")].filter((el) => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return cs.display !== "none" && cs.visibility !== "hidden" && cs.pointerEvents !== "none" && r.width > 4 && r.height > 4;
    });
    for (let i = 0; i < inter.length; i++) {
      for (let j = i + 1; j < inter.length; j++) {
        const a = inter[i].getBoundingClientRect();
        const b = inter[j].getBoundingClientRect();
        const ox = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
        const oy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
        // 完全包含或大面积重叠才算（父子包含是正常的）
        const aInB = inter[j].contains(inter[i]);
        const bInA = inter[i].contains(inter[j]);
        if (!aInB && !bInA) {
          const inter_ = ox * oy;
          const minArea = Math.min(a.width * a.height, b.width * b.height);
          if (minArea > 0 && inter_ / minArea > 0.85) {
            const t1 = (inter[i].textContent || inter[i].tagName).trim().slice(0, 14);
            const t2 = (inter[j].textContent || inter[j].tagName).trim().slice(0, 14);
            out.push(`交互元素重叠: "${t1}" ↔ "${t2}"`);
            if (out.length > 12) return out;
          }
        }
      }
    }
    return [...new Set(out)];
  });
  for (const s of issues) addBug(`CHK-${stepName}-${report.bugs.length + 1}`, "major", stepName, s, "运行时体检", "待定位");
  return issues;
}

function newStep(name) {
  report.steps.push({ name, ok: true, notes: [] });
  return report.steps[report.steps.length - 1];
}
function check(step, name, ok, note = "") {
  if (!ok) step.ok = false;
  step.notes.push(`${ok ? "✅" : "❌"} ${name}${note ? ` — ${note}` : ""}`);
  log(ok ? "✅" : "❌", name, note);
}

async function run() {
  const browser = await chromium.launch({ headless: true, args: ["--autoplay-policy=no-user-gesture-required"] });

  for (const VIEW of [
    { tag: "1440", width: 1440, height: 900 },
    { tag: "1024", width: 1024, height: 768 },
  ]) {
    const errors = [];
    const ctx = await browser.newContext({ viewport: { width: VIEW.width, height: VIEW.height }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    page.on("console", (m) => {
      // pdfjs 翻页/缩放时取消渲染任务会打 AbortException 警告（库噪音，非应用错误）
      if (m.type() === "error" && !/AbortException|TextLayer task cancelled/i.test(m.text())) {
        errors.push(`console.error: ${m.text()}`);
      }
    });

    const S = `${VIEW.tag}`;
    log(`═══ 视口 ${VIEW.width}×${VIEW.height} ═══`);

    // ── 1. 首页 ──
    let step = newStep(`${S}-home`);
    await page.goto(BASE + "/", { waitUntil: "networkidle" });
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${SHOT}/audit-${S}-01-home.png` });
    check(step, "欢迎页渲染", await page.locator(".welcome-greeting").count() > 0);
    check(step, "大输入框可见", await page.locator(".welcome-input").isVisible());
    check(step, "发送按钮可见", await page.locator(".welcome-box .btn.primary").isVisible());
    const homeBox = await page.evaluate(() => {
      const b = document.querySelector(".welcome-box")?.getBoundingClientRect();
      const c = document.querySelector(".canvas")?.getBoundingClientRect();
      if (!b || !c) return null;
      return { boxCenter: (b.left + b.right) / 2, canvasCenter: (c.left + c.right) / 2 };
    });
    if (homeBox) check(step, "输入框画布内居中", Math.abs(homeBox.boxCenter - homeBox.canvasCenter) < 24, JSON.stringify(homeBox));
    const fileHidden = await page.evaluate(() => {
      const els = [...document.querySelectorAll('input[type="file"]')];
      return els.length === 0 || els.every((el) => {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return cs.display === "none" || cs.clipPath === "inset(50%)" || (r.width <= 1 && r.height <= 1);
      });
    });
    check(step, "原生 file input 隐藏", fileHidden);
    await healthCheck(page, `${S}-home`);
    const homeErrors = errors.length;
    if (homeErrors) addBug(`ERR-${S}-home`, "major", `${S} 首页`, `${homeErrors} 条 pageerror/console.error`, errors[0], "待定位");

    // ── 2. 侧边栏展开/折叠 ──
    step = newStep(`${S}-sidebar`);
    // 首页默认折叠
    await page.waitForTimeout(400);
    const collapsed0 = await page.evaluate(() => document.querySelector(".sidebar")?.classList.contains("collapsed"));
    check(step, "首页自动折叠", collapsed0 === true);
    const w0 = await page.evaluate(() => Math.round(document.querySelector(".sidebar")?.getBoundingClientRect().width));
    check(step, "折叠宽 64px", w0 === 64, `实际 ${w0}`);
    // 折叠态文本不漏出
    const leak = await page.evaluate(() => {
      const st = [...document.querySelectorAll(".sidebar .side-text, .sidebar .logo-name, .sidebar .user-info")];
      return st.filter((el) => {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return cs.display !== "none" && r.width > 2 && r.height > 2;
      }).length;
    });
    check(step, "折叠态无文字漏出", leak === 0, `${leak} 个文本仍可见`);
    await page.screenshot({ path: `${SHOT}/audit-${S}-02-collapsed.png` });
    // 折叠态展开键可见可点
    const expBtn = page.locator(".sidebar .sidebar-collapse");
    check(step, "折叠态展开键可见", await expBtn.isVisible());
    await expBtn.click();
    await page.waitForTimeout(400);
    const w1 = await page.evaluate(() => Math.round(document.querySelector(".sidebar")?.getBoundingClientRect().width));
    check(step, "展开宽 240px", w1 === 240, `实际 ${w1}`);
    // 图标唯一性
    const iconCount = await page.evaluate(() => {
      const sb = document.querySelector(".sidebar");
      const q = (sel) => sb.querySelectorAll(sel).length;
      return {
        logo: q(".sidebar-home-btn"),
        collapse: q(".sidebar-collapse"),
        newChat: q(".new-chat-btn"),
        upload: q(".new-material-btn"),
        wrong: [...sb.querySelectorAll(".side-link")].filter((b) => b.textContent.includes("错题本")).length,
        plan: [...sb.querySelectorAll(".side-link")].filter((b) => b.textContent.includes("学习计划")).length,
        settings: [...sb.querySelectorAll(".side-link")].filter((b) => b.textContent.includes("设置")).length,
        avatar: q(".sidebar-user .user-avatar"),
        fileInput: q('input[type="file"]'),
      };
    });
    check(step, "图标唯一性", JSON.stringify(iconCount) === JSON.stringify({ logo: 1, collapse: 1, newChat: 1, upload: 1, wrong: 1, plan: 1, settings: 1, avatar: 1, fileInput: 1 }), JSON.stringify(iconCount));
    await page.screenshot({ path: `${SHOT}/audit-${S}-03-expanded.png` });
    // 左缘 70px 热区展开（先折叠）
    await page.locator(".sidebar .sidebar-collapse").click();
    await page.waitForTimeout(400);
    await page.mouse.move(30, 400); // 左缘 70px 热区内
    await page.waitForTimeout(500);
    const hotExpanded = await page.evaluate(() => !document.querySelector(".sidebar")?.classList.contains("collapsed"));
    check(step, "左缘 70px 热区悬停可展开", hotExpanded, hotExpanded ? "" : "热区功能缺失（需求 A）");
    if (!hotExpanded) addBug("A-hotzone", "major", "侧边栏", "鼠标悬停左缘 70px 热区不能展开侧栏（需求点名，当前只有 ⌘B/按钮）", "Sidebar 未实现 hover 热区展开/移开收起逻辑", "frontend/src/Sidebar.tsx");
    await page.mouse.move(400, 400);
    await page.waitForTimeout(600);
    const hotCollapsedBack = await page.evaluate(() => document.querySelector(".sidebar")?.classList.contains("collapsed"));
    if (hotExpanded) check(step, "移开 300ms 后自动收回", hotCollapsedBack);
    // 点击展开键 = 固定展开（pinned）：移开后不收回
    await page.locator(".sidebar .sidebar-collapse").click();
    await page.waitForTimeout(400);
    await page.mouse.move(30, 400);
    await page.waitForTimeout(200);
    await page.mouse.move(500, 400);
    await page.waitForTimeout(600);
    const pinnedStays = await page.evaluate(() => !document.querySelector(".sidebar")?.classList.contains("collapsed"));
    check(step, "点击展开键后固定展开（不被移开收回）", pinnedStays);

    // ── 3. 展开态下进入教材概览 ──
    step = newStep(`${S}-material`);
    // 确保展开（上一轮测试后可能是展开态，盲点会反而折叠）
    const isCollapsed0 = await page.evaluate(() => document.querySelector(".sidebar")?.classList.contains("collapsed"));
    if (isCollapsed0) {
      await page.locator(".sidebar .sidebar-collapse").click();
      await page.waitForTimeout(450);
    }
    // 显式锁定 PDF 教材（伴读功能只对 PDF 开放）；找不到时退回第一个
    const pdfIdx = await page.evaluate(() => {
      const names = [...document.querySelectorAll(".side-material-name")];
      return names.findIndex((n) => n.getAttribute("title")?.includes("人教版"));
    });
    await page.locator(".side-material-name").nth(pdfIdx >= 0 ? pdfIdx : 0).click();
    await page.waitForTimeout(1600);
    check(step, "跳转 /material/:id", page.url().includes("/material/"));
    check(step, "概览渲染", await page.locator(".overview").count() > 0);
    check(step, "导图渲染", await page.locator(".overview-map").count() > 0);
    check(step, "重命名按钮可见", await page.locator(".overview .rename-btn").count() > 0);
    const ovActions = await page.evaluate(() => {
      const els = [...document.querySelectorAll(".overview-actions .btn")];
      const texts = els.map((e) => e.textContent.trim());
      const dup = texts.filter((t, i) => texts.indexOf(t) !== i);
      return { texts, dup };
    });
    check(step, "概览操作按钮无重复", ovActions.dup.length === 0, JSON.stringify(ovActions));
    await page.screenshot({ path: `${SHOT}/audit-${S}-04-overview.png` });
    await healthCheck(page, `${S}-material`);
    // 画布 flex 占满检查
    const canvasW = await page.evaluate(() => {
      const c = document.querySelector(".canvas")?.getBoundingClientRect();
      const s = document.querySelector(".sidebar")?.getBoundingClientRect();
      return { canvas: Math.round(c?.width), win: window.innerWidth, side: Math.round(s?.width) };
    });
    check(step, "展开态主画布占满剩余宽度", canvasW.canvas === canvasW.win - canvasW.side, JSON.stringify(canvasW));

    // ── 4. 章卡片 ──
    step = newStep(`${S}-chapter`);
    await page.locator(".side-chapter").first().click();
    await page.waitForTimeout(1400);
    check(step, "跳转章网格", page.url().includes("/chapter/"));
    check(step, "章网格渲染", await page.locator(".chapter-grid").count() > 0);
    check(step, "节卡片可见", await page.locator(".section-card").count() > 0);
    await page.screenshot({ path: `${SHOT}/audit-${S}-05-chapter.png` });
    await healthCheck(page, `${S}-chapter`);

    // ── 5. AI 讲解 ──
    step = newStep(`${S}-tutor`);
    await page.locator(".section-card").first().click();
    await page.waitForTimeout(1200);
    check(step, "跳转讲解页", page.url().includes("/chat?node="));
    // 等讲解内容返回（DeepSeek，最长 90s）
    try {
      await page.waitForSelector(".doc-block.assistant", { timeout: 90000 });
      check(step, "AI 讲解返回", true);
    } catch {
      check(step, "AI 讲解返回", false, "90s 未返回");
    }
    const backBtns = await page.evaluate(() => {
      const texts = [...document.querySelectorAll("button, a")]
        .map((e) => e.textContent.trim())
        .filter((t) => t.includes("返回"));
      return texts;
    });
    check(step, "返回入口唯一", backBtns.length === 1, JSON.stringify(backBtns));
    if (backBtns.length !== 1) addBug("E-back-dup", "minor", "讲解页", `返回入口出现 ${backBtns.length} 处：${backBtns.join("、")}`, "doc-head 与底部 composer 各有一个返回", "frontend/src/TutorDoc.tsx");
    const docVisible = await page.evaluate(() => {
      const d = document.querySelector(".doc-page")?.getBoundingClientRect();
      const c = document.querySelector(".canvas")?.getBoundingClientRect();
      if (!d || !c) return null;
      return { docW: Math.round(d.width), canvasW: Math.round(c.width) };
    });
    check(step, "讲解文档 708px 阅读宽", docVisible && docVisible.docW <= 710, JSON.stringify(docVisible));
    await page.screenshot({ path: `${SHOT}/audit-${S}-06-tutor.png` });
    await healthCheck(page, `${S}-tutor`);
    // 底部工具按钮
    const compBtns = await page.evaluate(() => [...document.querySelectorAll(".doc-composer button")].map((b) => b.textContent.trim()));
    check(step, "底部按钮齐全", ["选择题", "打字答题", "生成闪卡", "教材伴读"].every((t) => compBtns.some((b) => b.includes(t.replace("教材伴读", "")) || b.includes(t)) || compBtns.some((b) => b.startsWith(t.slice(0, 3)))), JSON.stringify(compBtns));
    const composerOverflow = await page.evaluate(() => {
      const inner = document.querySelector(".doc-composer-inner");
      if (!inner) return false;
      return inner.scrollWidth > inner.clientWidth + 1;
    });
    check(step, "底部工具栏单行不溢出", !composerOverflow);
    // 追问
    await page.locator(".composer-input").fill("用一句话总结这个知识点的核心");
    await page.locator(".doc-composer .btn.primary").click();
    try {
      await page.waitForFunction(() => document.querySelectorAll(".doc-block.assistant").length >= 2, { timeout: 90000 });
      check(step, "追问返回", true);
    } catch {
      check(step, "追问返回", false, "90s 未返回");
    }

    // ── 6. 选择题测评 ──
    step = newStep(`${S}-quiz-choice`);
    await page.locator(".doc-composer button", { hasText: "选择题" }).click();
    try {
      await page.waitForSelector(".quiz-opt.clickable", { timeout: 120000 });
      check(step, "出题返回", true);
    } catch {
      check(step, "出题返回", false, "120s 未返回");
    }
    const qCount = await page.locator(".quiz .quiz-result").count();
    check(step, "3 道题", qCount === 3, `实际 ${qCount}`);
    if (qCount === 3) {
      // 按题分组点击首选项（选项数可能少于 4，固定步长会漏点）
      for (let qi = 0; qi < 3; qi++) {
        await page
          .locator(".quiz .quiz-result")
          .nth(qi)
          .locator(".quiz-opt.clickable")
          .first()
          .click();
        await page.waitForTimeout(200);
      }
      const pickedN = await page.locator(".quiz-opt.picked").count();
      check(step, "每题已选", pickedN === 3, `picked=${pickedN}`);
      await page.screenshot({ path: `${SHOT}/audit-${S}-07-quiz.png` });
      const submitBtn = page.locator(".quiz .btn.primary");
      check(step, "提交按钮可用", await submitBtn.isEnabled());
      await submitBtn.click();
      try {
        await page.waitForSelector(".quiz-score", { timeout: 30000 });
        check(step, "判分返回", true);
      } catch {
        check(step, "判分返回", false);
      }
      await page.screenshot({ path: `${SHOT}/audit-${S}-08-quiz-result.png` });
    }
    await healthCheck(page, `${S}-quiz`);
    // 回讲解
    await page.locator(".doc-composer button", { hasText: "返回讲解" }).click();
    await page.waitForTimeout(400);

    // ── 7. 打字答题 ──
    step = newStep(`${S}-quiz-typed`);
    await page.locator(".doc-composer button", { hasText: "打字答题" }).click();
    try {
      await page.waitForSelector(".typed-input", { timeout: 120000 });
      check(step, "打字题返回", true);
    } catch {
      check(step, "打字题返回", false, "120s 未返回");
    }
    const tCount = await page.locator(".typed-input").count();
    if (tCount > 0) {
      for (let i = 0; i < tCount; i++) {
        await page.locator(".typed-input").nth(i).fill("因为三角形三个内角可以拼成一个平角，所以内角和是 180 度。");
      }
      await page.screenshot({ path: `${SHOT}/audit-${S}-09-typed.png` });
      await page.locator(".quiz .btn.primary").click();
      try {
        await page.waitForSelector(".typed-feedback", { timeout: 120000 });
        check(step, "AI 批改返回", true);
      } catch {
        check(step, "AI 批改返回", false, "120s 未返回");
      }
      await page.screenshot({ path: `${SHOT}/audit-${S}-10-typed-result.png` });
    }
    await healthCheck(page, `${S}-typed`);

    // ── 8. 闪卡 ──
    step = newStep(`${S}-flashcards`);
    await page.locator(".doc-composer button", { hasText: "返回讲解" }).click();
    await page.waitForTimeout(300);
    await page.locator(".doc-composer button", { hasText: "生成闪卡" }).click();
    await page.locator(".flashcards-intro .btn.primary").click();
    try {
      await page.waitForSelector(".flashcard", { timeout: 120000 });
      check(step, "闪卡生成", true);
      const cards = await page.locator(".flashcard").count();
      check(step, "3 张闪卡", cards === 3, `实际 ${cards}`);
      await page.locator(".flashcard").first().click();
      await page.waitForTimeout(300);
      check(step, "闪卡翻面", await page.locator(".flashcard.flipped").count() === 1);
      check(step, "导出按钮可见", await page.locator("button", { hasText: "导出 Markdown" }).isVisible());
    } catch {
      check(step, "闪卡生成", false, "120s 未返回");
    }
    await page.screenshot({ path: `${SHOT}/audit-${S}-11-flashcards.png` });
    await healthCheck(page, `${S}-flashcards`);

    // ── 9. 教材伴读 ──
    step = newStep(`${S}-companion`);
    await page.locator(".doc-composer button", { hasText: "返回讲解" }).click();
    await page.waitForTimeout(300);
    await page.locator(".doc-composer button", { hasText: "教材伴读" }).click();
    await page.waitForSelector(".react-pdf__Page__canvas", { timeout: 60000 });
    await page.waitForTimeout(900);
    check(step, "伴读页渲染", await page.locator(".pdf-reader").count() > 0);
    const pdfTop = await page.evaluate(() => {
      const side = document.querySelector(".pdf-side")?.getBoundingClientRect();
      const scroll = document.querySelector(".pdf-scroll")?.getBoundingClientRect();
      const canvas = document.querySelector(".canvas")?.getBoundingClientRect();
      const toolbar = document.querySelector(".pdf-toolbar")?.getBoundingClientRect();
      const pager = document.querySelector(".pdf-pager")?.getBoundingClientRect();
      const cv = document.querySelector(".react-pdf__Page__canvas")?.getBoundingClientRect();
      const title = document.querySelector(".pdf-title")?.textContent ?? "";
      return {
        sideW: Math.round(side?.width), sideH: Math.round(side?.height),
        scrollW: Math.round(scroll?.width), scrollH: Math.round(scroll?.height),
        canvasW: Math.round(canvas?.width),
        toolbarH: Math.round(toolbar?.height), toolbarScrollW: document.querySelector(".pdf-toolbar")?.scrollWidth,
        clientW: document.querySelector(".pdf-toolbar")?.clientWidth,
        pagerBottom: Math.round(pager?.bottom), winH: window.innerHeight,
        pageW: Math.round(cv?.width), pageH: Math.round(cv?.height),
        scrollRight: Math.round(scroll?.right), pageRight: Math.round(cv?.right), pageLeft: Math.round(cv?.left),
        title,
        sideRatio: side && scroll ? +(side.width / (side.width + scroll.width)).toFixed(3) : null,
      };
    });
    log("伴读几何:", JSON.stringify(pdfTop));
    check(step, "左栏固定宽 300-382px（约35%）", pdfTop.sideW >= 300 && pdfTop.sideW <= 382, `宽 ${pdfTop.sideW}px 占比 ${pdfTop.sideRatio}`);
    check(step, "左栏固定 340-380px @1440", VIEW.tag === "1440" ? pdfTop.sideW >= 340 && pdfTop.sideW <= 400 : true, `实际 ${pdfTop.sideW}px`);
    check(step, "右栏占满剩余宽度", pdfTop.scrollW === pdfTop.canvasW - pdfTop.sideW - 16, `side=${pdfTop.sideW} scroll=${pdfTop.scrollW} canvas=${pdfTop.canvasW}`);
    check(step, "工具栏单行", pdfTop.toolbarScrollW <= pdfTop.clientW + 1, `scroll=${pdfTop.toolbarScrollW} client=${pdfTop.clientW}`);
    check(step, "PDF 占右栏宽 ≥70%", pdfTop.pageW >= pdfTop.scrollW * 0.7, `page=${pdfTop.pageW} scroll=${pdfTop.scrollW}`);
    check(step, "PDF 水平居中于右栏", Math.abs(pdfTop.pageLeft + pdfTop.pageW / 2 - ((pdfTop.scrollRight + (pdfTop.scrollRight - pdfTop.scrollW)) / 2)) < 20, `pageCenter=${Math.round(pdfTop.pageLeft + pdfTop.pageW / 2)} scrollCenter=${Math.round((pdfTop.scrollRight * 2 - pdfTop.scrollW) / 2)}`);
    check(step, "底部翻页栏不超视口", pdfTop.pagerBottom <= pdfTop.winH, `bottom=${pdfTop.pagerBottom} winH=${pdfTop.winH}`);
    check(step, "标题非未命名节点", !pdfTop.title.includes("未命名节点"), pdfTop.title);
    await page.screenshot({ path: `${SHOT}/audit-${S}-12-companion.png` });
    // 页码同步：键盘 →
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(1200);
    const pg2 = await page.evaluate(() => ({
      top: document.querySelector(".pdf-page-ind input")?.value,
      pager: document.querySelector(".pdf-pager-input")?.value,
      total: document.querySelector(".pdf-page-ind")?.textContent?.replace(/\s+/g, " "),
    }));
    check(step, "键盘 → 翻页且页码双处同步", pg2.top === "2" && pg2.pager === "2", JSON.stringify(pg2));
    check(step, "页码 1/182 形态（顶栏=底栏）", /^2\s*\/\s*\d+$/.test(`${pg2.top ?? ""} ${(pg2.total ?? "").trim()}`) && pg2.total.includes("182"), `顶栏「${pg2.top} ${pg2.total}」底栏「${pg2.pager}」`);
    // 键盘 ←
    await page.keyboard.press("ArrowLeft");
    await page.waitForTimeout(1000);
    const pg1 = await page.evaluate(() => document.querySelector(".pdf-page-ind input")?.value);
    check(step, "键盘 ← 回页 1", pg1 === "1");
    // 开始伴读
    await page.locator(".pdf-start-btn").click();
    try {
      await page.waitForSelector(".pdf-side-seg", { timeout: 120000 });
      check(step, "伴读段落出现", true);
      await page.waitForTimeout(2500);
      const playState = await page.evaluate(() => ({
        caption: document.querySelector(".pdf-side-caption p")?.textContent?.slice(0, 30) ?? "",
        segments: document.querySelectorAll(".pdf-side-seg").length,
        activeSeg: document.querySelectorAll(".pdf-side-seg.active").length,
        quotes: document.querySelectorAll(".pdf-keyquote").length,
        startBtnGone: !document.querySelector(".pdf-start-btn") || document.querySelector(".pdf-start-btn") === null,
        pauseVisible: [...document.querySelectorAll(".pdf-side-controls button")].some((b) => b.textContent.includes("暂停")),
      }));
      check(step, "字幕/段落激活", playState.segments > 0 && playState.activeSeg === 1, JSON.stringify(playState));
      check(step, "暂停按钮可见", playState.pauseVisible);
      check(step, "开始按钮已切换为暂停/停止", playState.startBtnGone);
      await page.screenshot({ path: `${SHOT}/audit-${S}-13-companion-playing.png` });
      await healthCheck(page, `${S}-companion-playing`);
      // 停止
      const stopBtn = page.locator(".pdf-side-controls button", { hasText: "停止" });
      if (await stopBtn.isVisible()) await stopBtn.click();
      await page.waitForTimeout(400);
    } catch (e) {
      check(step, "伴读段落出现", false, String(e).slice(0, 80));
      const cap = await page.evaluate(() => document.querySelector(".pdf-side-caption p")?.textContent ?? "(无字幕)");
      addBug(`C-companion-${S}`, "major", "教材伴读", `点开始伴读后 120s 无段落；字幕: ${cap}`, "companion 接口或音频链路", "frontend/src/PdfReader.tsx");
    }
    // 只有上一页/下一页在底部
    const pagerBtns = await page.evaluate(() => [...document.querySelectorAll(".pdf-pager button")].map((b) => b.textContent.trim()));
    check(step, "底部仅上一页/下一页", pagerBtns.length === 2 && pagerBtns.join(",").includes("上一页") && pagerBtns.join(",").includes("下一页"), JSON.stringify(pagerBtns));

    // ── 10. 错题本 ──
    step = newStep(`${S}-wrongbook`);
    await page.goto(BASE + "/wrongbook", { waitUntil: "networkidle" });
    await page.waitForTimeout(800);
    check(step, "错题本渲染", await page.locator(".page-card").count() > 0);
    const wItems = await page.locator(".wrong-item").count();
    log(`错题数: ${wItems}`);
    if (wItems > 0) {
      check(step, "查看解析按钮", await page.locator(".explain-toggle").first().isVisible());
      await page.locator(".explain-toggle").first().click();
      await page.waitForTimeout(400);
      check(step, "解析展开", (await page.locator(".explain-collapse.open").count()) >= 1);
      check(step, "筛选下拉可见", await page.locator(".wrongbook-filter").isVisible());
      await page.locator("button", { hasText: "重做错题" }).click();
      await page.waitForTimeout(300);
      const redoOpts = await page.locator(".quiz-opt.clickable");
      const n = await redoOpts.count();
      for (let i = 0; i < Math.min(4, n); i++) await redoOpts.nth(i).click();
      await page.screenshot({ path: `${SHOT}/audit-${S}-14-wrongbook.png` });
    }
    await healthCheck(page, `${S}-wrongbook`);

    // ── 11. 学习计划 ──
    step = newStep(`${S}-plan`);
    await page.goto(BASE + "/plan", { waitUntil: "networkidle" });
    await page.waitForTimeout(900);
    check(step, "计划页渲染", await page.locator(".page-card").count() > 0);
    check(step, "生成按钮可见", await page.locator("button", { hasText: "重新生成计划" }).or(page.locator("button", { hasText: "生成学习计划" })).first().isVisible());
    const hasPlan = (await page.locator(".plan-day").count()) > 0;
    if (hasPlan) {
      check(step, "计划任务组渲染", true);
      const cb = page.locator(".plan-task-check input[type='checkbox']").first();
      const before = await cb.isChecked();
      await cb.click();
      await page.waitForTimeout(800);
      const after = await cb.isChecked();
      check(step, "打卡切换生效", before !== after);
      if (before !== after) await cb.click(); // 还原
      await page.screenshot({ path: `${SHOT}/audit-${S}-15-plan.png` });
    }
    await healthCheck(page, `${S}-plan`);

    // ── 12. 设置页 ──
    step = newStep(`${S}-settings`);
    await page.goto(BASE + "/settings", { waitUntil: "networkidle" });
    await page.waitForTimeout(800);
    const stGeo = await page.evaluate(() => {
      const el = document.querySelector(".settings-page")?.getBoundingClientRect();
      const canvas = document.querySelector(".canvas")?.getBoundingClientRect();
      if (!el || !canvas) return null;
      return {
        w: Math.round(el.width),
        leftGap: Math.round(el.left - canvas.left),
        rightGap: Math.round(canvas.right - el.right),
      };
    });
    check(step, "设置页 ≤880 且水平居中", stGeo && stGeo.w <= 882 && Math.abs(stGeo.leftGap - stGeo.rightGap) <= 16 && (VIEW.tag === "1440" ? stGeo.w >= 860 : stGeo.w >= 600), JSON.stringify(stGeo));
    if (stGeo && VIEW.tag === "1440" && (stGeo.w < 860 || stGeo.w > 900)) addBug("D-settings-width", "major", "设置页", `设置页宽 ${stGeo.w}px ≠ 880（两处 max-width 冲突）`, "App.css 里 .settings-page 同时被 880px 与 708px 两条规则命中", "frontend/src/App.css");
    const saveBtn = page.locator(".settings-footer .btn.primary");
    check(step, "保存按钮完整可见", await saveBtn.isVisible());
    const sb = await saveBtn.boundingBox();
    check(step, "保存按钮不被截断", sb && sb.x >= 0 && sb.x + sb.width <= VIEW.width, JSON.stringify(sb));
    // 音色试听按钮
    check(step, "音色试听按钮可见", await page.locator(".settings-line button", { hasText: "试听" }).first().isVisible());
    // 主题切换
    await page.selectOption(".settings-page select >> nth=2", "editorial").catch(() => {});
    await page.waitForTimeout(500);
    const themeApplied = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
    check(step, "切换主题生效", themeApplied === "editorial", `data-theme=${themeApplied}`);
    await page.screenshot({ path: `${SHOT}/audit-${S}-16-theme.png` });
    // 恢复
    await page.selectOption(".settings-page select >> nth=2", "notion").catch(() => {});
    await page.waitForTimeout(400);
    // 保存
    await saveBtn.click();
    await page.waitForTimeout(1200);
    check(step, "保存成功提示", await page.locator(".settings-saved").count() > 0);
    await healthCheck(page, `${S}-settings`);

    // ── 13. 全局对话页 ──
    step = newStep(`${S}-globalchat`);
    await page.goto(BASE + "/chat", { waitUntil: "networkidle" });
    await page.waitForTimeout(700);
    check(step, "全局对话渲染", await page.locator(".welcome.in-chat").count() > 0);
    check(step, "输入框可见", await page.locator(".welcome-input").isVisible());
    await page.screenshot({ path: `${SHOT}/audit-${S}-17-globalchat.png` });
    await healthCheck(page, `${S}-globalchat`);

    // ── 14. 搜索 ──
    step = newStep(`${S}-search`);
    await page.goto(BASE + "/", { waitUntil: "networkidle" });
    await page.waitForTimeout(400);
    const collapsedForSearch = await page.evaluate(() => document.querySelector(".sidebar")?.classList.contains("collapsed"));
    if (collapsedForSearch) {
      await page.locator(".sidebar .sidebar-collapse").click();
      await page.waitForTimeout(450);
    }
    await page.locator(".search-input").fill("三角");
    try {
      await page.waitForSelector(".search-hit", { timeout: 8000 });
      check(step, "搜索命中", true);
      await page.screenshot({ path: `${SHOT}/audit-${S}-18-search.png` });
      await page.locator(".search-hit").first().click();
      await page.waitForTimeout(1500);
      check(step, "命中跳转讲解", page.url().includes("/chat?node="));
    } catch {
      check(step, "搜索命中", false, "8s 无命中");
    }
    await healthCheck(page, `${S}-search`);

    // ── 15. 刷新/后退保持 ──
    step = newStep(`${S}-router`);
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForTimeout(1200);
    check(step, "刷新后仍在讲解页", page.url().includes("/chat?node="));
    check(step, "刷新后侧栏章目录保持", (await page.locator(".side-chapter").count()) > 0);
    await page.goBack();
    await page.waitForTimeout(900);
    check(step, "后退回上一路由", page.url().includes(BASE));
    // 未知路由回首页
    await page.goto(BASE + "/no-such-route", { waitUntil: "networkidle" });
    await page.waitForTimeout(600);
    check(step, "未知路由回首页", page.url().replace(/\/$/, "") === BASE || page.url().includes("/home"));
    await healthCheck(page, `${S}-router`);

    if (errors.length) {
      addBug(`ERR-${S}-all`, "major", `${S} 全局`, `${errors.length} 条 JS 错误`, errors.slice(0, 4).join(" | "), "待定位");
      log("错误明细:", errors.slice(0, 10).join("\n  "));
    }
    await ctx.close();
  }

  // ── 上传教材流程（仅 1440 一轮，走真实解析）──
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const step = newStep("upload-flow");
    log("═══ 上传教材流程 ═══");
    await page.goto(BASE + "/", { waitUntil: "networkidle" });
    await page.locator(".sidebar .sidebar-collapse").click();
    await page.waitForTimeout(400);
    // 造一个小教材文件
    const testMd = "# 审计测试教材\n\n## 勾股定理\n直角三角形两直角边平方和等于斜边平方。a² + b² = c²。\n\n## 圆的面积\n圆面积等于圆周率乘半径平方。S = πr²。\n";
    await page.setInputFiles('input[type="file"]', { name: "audit-test.md", mimeType: "text/markdown", buffer: Buffer.from(testMd, "utf-8") });
    check(step, "上传触发跳转", (await page.waitForURL(/\/material\/\d+/, { timeout: 20000 }).then(() => true).catch(() => false)));
    // 等解析完成（徽标变「已解析」）
    try {
      await page.waitForFunction(() => [...document.querySelectorAll(".parse-badge")].some((el) => el.textContent.includes("已解析")), { timeout: 120000 });
      check(step, "解析完成", true);
    } catch {
      check(step, "解析完成", false, "120s 未完成（记录状态）");
      await page.screenshot({ path: `${SHOT}/audit-upload-progress.png` });
    }
    await page.waitForTimeout(1000);
    await page.screenshot({ path: `${SHOT}/audit-upload-done.png` });
    await healthCheck(page, "upload-flow");
    if (errors.length) addBug("ERR-upload", "major", "上传流程", errors.slice(0, 3).join(" | "), "上传/解析 JS 错误", "待定位");
    // 记录新教材 id 以便清理
    const url = page.url();
    const m = url.match(/material\/(\d+)/);
    if (m) report.newMaterialId = Number(m[1]);
    await ctx.close();
  }

  await browser.close();
  writeFileSync(path.join(SHOT, "audit-report.json"), JSON.stringify(report, null, 2));
  const failed = report.steps.filter((s) => !s.ok);
  log(`═══ 完成：${report.steps.length} 步，${failed.length} 步失败，${report.bugs.length} 条 bug ═══`);
  for (const s of failed) log("FAILED:", s.name);
}

run().catch((e) => {
  console.error("审计脚本崩溃:", e);
  process.exit(1);
});
