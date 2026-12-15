/**
 * PDF 伴读白屏诊断战役 · 第一步：复现 + 全量证据捕获
 *
 * 自动启动前端 dev server（如未运行）+ 后端（如未运行），
 * 打开浏览器 → 首页 → 打开教材 → 点"PDF 原书伴读" → 截图 +
 * 捕获控制台消息 / 页面报错 / 网络请求 / DOM 结构探针。
 */
import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const ROOT = "/Users/a1234/Desktop/Oscar/项目/AI-study-studio";
const SHOT_DIR = `${ROOT}/frontend/debug-shots`;
mkdirSync(SHOT_DIR, { recursive: true });

const log = (...a) => console.log("[diag]", ...a);

/** 等待一个 TCP 端口出现。 */
function waitPort(port, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const tick = async () => {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/`, { method: "GET" });
        if (r.status < 500) return resolve(true);
      } catch {
        /* 未就绪 */
      }
      if (Date.now() - t0 > timeoutMs) return reject(new Error(`端口 ${port} 等待超时`));
      setTimeout(tick, 500);
    };
    tick();
  });
}

async function main() {
  // ---- 服务编排：后端 8000 / 前端 5173 ----
  const procs = [];
  try {
    await fetch("http://127.0.0.1:8000/api/health", { method: "GET" }).catch(() => {
      throw new Error("no-backend");
    });
    log("后端已在运行");
  } catch {
    log("启动后端…");
    const b = spawn("bash", ["-lc", "cd backend && nohup .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000 > /tmp/backend.log 2>&1 & disown"], { cwd: ROOT });
    procs.push(b);
    await waitPort(8000);
    log("后端就绪");
  }

  let feProc = null;
  try {
    const r = await fetch("http://localhost:5173/");
    log("前端已在运行", r.status);
  } catch {
    log("启动前端 dev server…");
    feProc = spawn("pnpm", ["dev"], { cwd: `${ROOT}/frontend`, stdio: "ignore", detached: true });
    procs.push(feProc);
    await waitPort(5173);
    log("前端就绪");
  }

  // ---- 浏览器 ----
  const browser = await chromium.launch({ headless: false }); // headless_shell 未装完，用完整 chromium
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();

  const consoleMsgs = [];
  const pageErrors = [];
  const failedRequests = [];
  const pdfRequests = [];

  page.on("console", (m) => {
    const entry = { type: m.type(), text: m.text().slice(0, 500) };
    consoleMsgs.push(entry);
    if (m.type() === "error") console.log("[console.error]", entry.text.slice(0, 200));
  });
  page.on("pageerror", (e) => {
    pageErrors.push(e.message);
    console.log("[pageerror]", e.message.slice(0, 300));
  });
  page.on("requestfailed", (r) => {
    failedRequests.push({ url: r.url(), failure: r.failure()?.errorText });
    console.log("[requestfailed]", r.url().slice(0, 120), r.failure()?.errorText);
  });
  page.on("response", (r) => {
    const u = r.url();
    if (u.includes("/download") || u.includes("worker") || u.includes(".mjs")) {
      pdfRequests.push({ url: u.slice(0, 140), status: r.status(), type: r.headers()["content-type"] ?? "?" });
    }
  });

  // ---- 操作序列 ----
  log("打开首页…");
  await page.goto("http://localhost:5173/", { waitUntil: "networkidle", timeout: 45000 });
  await page.screenshot({ path: `${SHOT_DIR}/01-home.png`, fullPage: false });

  // 进入教材：欢迎页可能没有教材入口 → 用侧边栏"我的教材"第一项
  log("进入第一本教材…");
  const matBtn = page.locator(".side-material-name").first();
  if (await matBtn.count()) {
    await matBtn.click();
    await page.waitForTimeout(1200);
  } else {
    log("⚠️ 侧边栏无教材项（materials 为空？）");
  }
  await page.screenshot({ path: `${SHOT_DIR}/02-overview.png` });

  // 点"PDF 原书伴读"
  log("点击 PDF 原书伴读…");
  const pdfBtn = page.getByRole("button", { name: /PDF 原书伴读/ }).first();
  if (!(await pdfBtn.count())) {
    log("❌ 找不到伴读按钮——检查 overview-actions");
    await page.screenshot({ path: `${SHOT_DIR}/err-no-button.png`, fullPage: true });
  } else {
    await pdfBtn.click();
    // 给懒加载 chunk + react-pdf 渲染时间
    await page.waitForTimeout(5000);
    await page.screenshot({ path: `${SHOT_DIR}/03-pdf-reader.png`, fullPage: false });
  }

  // ---- DOM 结构探针 ----
  const probe = await page.evaluate(() => {
    const q = (sel) => document.querySelectorAll(sel).length;
    const info = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        w: Math.round(r.width),
        h: Math.round(r.height),
        display: cs.display,
        overflow: cs.overflow,
        position: cs.position,
        childCount: el.children.length,
      };
    };
    return {
      // react-pdf 挂载标记
      pdfDocument: q(".react-pdf__Document"),
      listEl: (() => {
        const d = document.querySelector(".react-pdf__Document > div");
        if (!d) return null;
        const cs = getComputedStyle(d);
        return { cls: d.className.slice(0, 40), h: Math.round(d.getBoundingClientRect().height), overflow: cs.overflowY, childCount: d.children.length };
      })(),
      docEl: (() => {
        const d = document.querySelector(".react-pdf__Document");
        if (!d) return null;
        const cs = getComputedStyle(d);
        return { h: Math.round(d.getBoundingClientRect().height), overflow: cs.overflowY, display: cs.display };
      })(),
      realPages: q(".react-pdf__Page"),
      placeholders: q(".pdf-page-placeholder"),
      pdfPage: q(".react-pdf__Page"),
      canvas: q(".react-pdf__Page__canvas"),
      textLayer: q(".react-pdf__Page__textContent, .react-pdf__textLayer"),
      toolbar: q(".pdf-toolbar"),
      scroll: info(".pdf-scroll"),
      reader: info(".pdf-reader"),
      bodyChildren: document.body.children.length,
      rootChildCount: (document.getElementById("root")?.children.length) ?? -1,
      rootFirstChildHTML: (document.getElementById("root")?.firstElementChild?.tagName) ?? "none",
    };
  });

  // ---- 报告 ----
  const report = {
    consoleErrors: consoleMsgs.filter((m) => m.type === "error"),
    consoleWarns: consoleMsgs.filter((m) => m.type === "warning").slice(0, 10),
    pageErrors,
    failedRequests,
    pdfRequests,
    probe,
  };
  writeFileSync(`${SHOT_DIR}/diag-report.json`, JSON.stringify(report, null, 2));
  log("════ 诊断报告 ════");
  console.log(JSON.stringify(report, null, 2).slice(0, 4000));
  log("截图与报告 →", SHOT_DIR);

  await browser.close();
  procs.forEach((p) => { try { p.kill(); } catch {} });
}

main().catch((e) => {
  console.error("[diag-fatal]", e);
  process.exit(1);
});
