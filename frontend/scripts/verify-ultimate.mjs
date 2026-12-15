/**
 * 阶段6 终极全量验收：所有页面真实操作 + 控制台零 pageerror + 终版截图。
 * 通过 → frontend/debug-shots/final-*.png（覆盖 brief 全场景）。
 */
import { chromium } from "@playwright/test";
import { writeFileSync, mkdirSync, existsSync, copyFileSync } from "node:fs";

const SHOT = "debug-shots";
mkdirSync(SHOT, { recursive: true });
const log = (...a) => console.log("[ultimate]", ...a);

async function main() {
  const browser = await chromium.launch({ headless: false, args: ["--autoplay-policy=no-user-gesture-required"] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 160)));
  const results = [];
  const check = (n, ok) => { results.push({ n, ok }); log(ok ? "✅" : "❌", n); };

  // ── A. 首页 + 上传入口 ──
  await page.goto("http://localhost:5173/", { waitUntil: "networkidle" });
  await page.waitForTimeout(700);
  check("首页欢迎渲染", (await page.locator(".welcome-greeting").count()) > 0);
  check("上传入口存在", (await page.locator("input[type=file]").count()) > 0);
  await page.screenshot({ path: `${SHOT}/final-01-home.png` });

  // ── B. 解析进度（已有教材）→ 概览：章节/搜索/导图 ──
  await page.keyboard.press("ControlOrMeta+b"); // 首页自动收起 → 先展开
  await page.waitForTimeout(400);
  await page.locator(".side-material-name").first().click();
  await page.waitForTimeout(1500);
  check("概览导图渲染", (await page.locator(".overview-map, .overview").count()) > 0);
  const parseBadge = await page.locator(".parse-badge").first().textContent().catch(() => "");
  check(`解析状态徽章（${parseBadge?.trim()}）`, (parseBadge ?? "").length > 0);
  await page.screenshot({ path: `${SHOT}/final-02-overview.png` });

  // ── C. 章节目录 → 章网格 → 讲解 ──
  await page.locator(".side-chapter").first().click();
  await page.waitForTimeout(1200);
  check("章网格 URL", page.url().includes("/chapter/"));
  await page.screenshot({ path: `${SHOT}/final-03-chapter.png` });
  await page.locator(".section-card").first().click();
  await page.waitForTimeout(1500);
  check("讲解文档渲染", (await page.locator(".doc-view, .explain-panel, .doc-block").count()) > 0);
  await page.goBack();
  await page.waitForTimeout(1000);
  check("后退回章网格", page.url().includes("/chapter/"));

  // ── D. 搜索 ──
  await page.locator(".sidebar-search input").first().fill("三角形");
  await page.waitForTimeout(1600);
  const hits = await page.locator(".search-dropdown, .search-hits").count();
  check("侧栏搜索命中", hits > 0);
  await page.locator(".sidebar-search input").first().fill("");

  // ── E. 教材伴读全链路（分屏/单页/页码/荧光笔/字幕/语音/自动翻页）──
  await page.goto("http://localhost:5173/material/3/pdf", { waitUntil: "networkidle" });
  await page.waitForSelector(".react-pdf__Page__canvas", { timeout: 30000 });
  await page.waitForTimeout(600);
  check("分屏渲染（1 canvas）", (await page.evaluate(() => document.querySelectorAll(".react-pdf__Page__canvas").length)) === 1);
  check("左面板存在", (await page.locator(".pdf-side").count()) > 0);
  // 键盘翻页 → 页码实时
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(900);
  const p2 = await page.evaluate(() => document.querySelector(".pdf-page-ind input")?.value);
  check("键盘翻页 → 页码 2", p2 === "2");
  // 滚动不破布局（单页模式右栏 overflow auto）
  const scrollOk = await page.evaluate(() => {
    const el = document.querySelector(".pdf-scroll");
    return el && getComputedStyle(el).overflow !== "visible";
  });
  check("右栏滚动容器正常", scrollOk);
  // 伴读
  await page.locator(".pdf-pager-input").fill("118");
  await page.press(".pdf-pager-input", "Enter");
  await page.waitForTimeout(1400);
  check("直达 118", (await page.evaluate(() => document.querySelector(".pdf-pager-input")?.value)) === "118");
  await page.locator(".pdf-toolbar .btn.primary").first().click();
  let audioSeen = false, kqSeen = false, capSeen = false;
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(30000);
    const snap = await page.evaluate(() => ({
      segs: document.querySelectorAll(".pdf-side-seg").length,
      kq: document.querySelectorAll(".pdf-keyquote").length,
      audio: window.__pdfAudio?.currentTime ?? -1,
      cap: (document.querySelector(".pdf-side-caption p")?.textContent ?? "").length,
    }));
    if (snap.segs > 0) {
      capSeen = snap.cap > 0;
      kqSeen = snap.kq > 0;
      audioSeen = snap.audio > 0.1;
      break;
    }
  }
  check("字幕在左栏", capSeen);
  check("整句荧光笔", kqSeen);
  check("edge-tts 语音播放", audioSeen);
  await page.screenshot({ path: `${SHOT}/final-04-companion.png` });
  // 自动翻页开关存在
  check("自动翻页开关", (await page.locator(".pdf-auto-toggle input").count()) > 0);

  // ── F. 设置页：居中/音色/主题 ──
  await page.goto("http://localhost:5173/settings", { waitUntil: "networkidle" });
  await page.waitForTimeout(700);
  const set = await page.evaluate(() => {
    const el = document.querySelector(".settings-page");
    const r = el.getBoundingClientRect();
    const c = document.querySelector(".canvas").getBoundingClientRect();
    return { w: Math.round(r.width), centered: Math.abs((r.left - c.left) - (c.right - r.right)) < 20 };
  });
  check("设置页 880 居中", set.w >= 860 && set.w <= 900 && set.centered);
  // 音色试听按钮
  check("音色试听按钮", (await page.locator("button:has-text('试听')").count()) > 0);
  // 主题切换 → data-theme
  await page.locator(".settings-line:has-text('界面主题') select").selectOption("editorial");
  await page.waitForTimeout(500);
  const themeApplied = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
  check("主题切换 editorial", themeApplied === "editorial");
  await page.screenshot({ path: `${SHOT}/final-05-theme-editorial.png` });
  await page.locator(".settings-line:has-text('界面主题') select").selectOption("glass");
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOT}/final-06-theme-glass.png` });
  await page.locator(".settings-line:has-text('界面主题') select").selectOption("notion");
  await page.waitForTimeout(500);

  // ── G. 错题本 / 学习计划 / 闪卡 / 打字答题 ──
  await page.goto("http://localhost:5173/wrongbook", { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  check("错题本渲染", (await page.locator(".page-card, .wrongbook, main").count()) > 0);
  await page.screenshot({ path: `${SHOT}/final-07-wrongbook.png` });
  await page.goto("http://localhost:5173/plan", { waitUntil: "networkidle" });
  await page.waitForTimeout(900);
  const planGauge = await page.locator(".magnet-gauge").count();
  check(`学习计划渲染（磁吸码表 ${planGauge}）`, (await page.locator(".page-card, .plan-days, .magnet-gauge").count()) > 0);
  await page.screenshot({ path: `${SHOT}/final-08-plan.png` });

  // ── H. 路由刷新/后退保持 ──
  await page.goto("http://localhost:5173/material/3/chapter/%E7%BB%BC%E5%90%88%E4%B8%8E%E5%AE%9E%E8%B7%B5", { waitUntil: "networkidle" });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(900);
  check("刷新后保持章网格", page.url().includes("/chapter/"));
  await page.goto("http://localhost:5173/no-such", { waitUntil: "networkidle" });
  await page.waitForTimeout(600);
  check("404 重定向 home", page.url().endsWith("/home") || page.url().endsWith("/"));

  // ── 终判：控制台零 pageerror ──
  check(`控制台零 pageerror（${pageErrors.length} 个）`, pageErrors.length === 0);
  if (pageErrors.length) log("pageerrors:", pageErrors.slice(0, 3));

  const pass = results.every((r) => r.ok);
  writeFileSync(`${SHOT}/ultimate-report.json`, JSON.stringify({ results, pageErrors }, null, 2));
  log("════ 终极验收:", pass ? "✅ 全部通过" : "❌ 有失败", "════");
  await browser.close();
  process.exit(pass ? 0 : 2);
}

main().catch((e) => { console.error("[ultimate-fatal]", e); process.exit(1); });
