/** 布局专项验收：设置页居中、分屏伴读、键盘翻页、翻页栏。 */
import { chromium } from "@playwright/test";
import { writeFileSync, mkdirSync } from "node:fs";

const SHOT_DIR = "debug-shots";
mkdirSync(SHOT_DIR, { recursive: true });
const log = (...a) => console.log("[layout]", ...a);

async function main() {
  const browser = await chromium.launch({ headless: false, args: ["--autoplay-policy=no-user-gesture-required"] });
  const page0 = null;
  void page0;
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on("console", (m) => { if (m.text().includes("[companion]") || m.type() === "error") log("[browser]", m.text().slice(0, 100)); });
  page.on("request", (r) => { if (r.url().includes("/companion")) log("[req]", r.method(), r.url().slice(0, 80)); });
  page.on("response", (r) => { if (r.url().includes("/companion")) log("[res]", r.status(), r.url().slice(0, 80)); });
  const results = [];
  const check = (name, ok) => { results.push({ name, ok }); log(ok ? "✅" : "❌", name); };

  // ── 1. 设置页布局 ──
  await page.goto("http://localhost:5173/settings", { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  const st = await page.evaluate(() => {
    const page_ = document.querySelector(".settings-page");
    const input = document.querySelector(".settings-input");
    const footer = document.querySelector(".settings-footer");
    if (!page_) return { err: "no page" };
    const pr = page_.getBoundingClientRect();
    const leftGap = Math.round(pr.left);
    const rightGap = Math.round(window.innerWidth - pr.right);
    const canvas = document.querySelector(".canvas");
    const cr2 = canvas?.getBoundingClientRect();
    const canvasCentered = cr2 ? Math.abs((pr.left - cr2.left) - (cr2.right - pr.right)) < 20 : false;
    return {
      width: Math.round(pr.width),
      centered: canvasCentered,
      inputW: input ? Math.round(input.getBoundingClientRect().width) : 0,
      footerVisible: footer ? footer.getBoundingClientRect().bottom <= window.innerHeight + 1 : false,
    };
  });
  check(`设置页宽 ${st.width}px 左右均衡`, st.width >= 800 && st.centered);
  const footDetail = await page.evaluate(() => {
    const f = document.querySelector(".settings-footer");
    if (!f) return { err: "no footer" };
    const fr = f.getBoundingClientRect();
    const docH = document.documentElement.scrollHeight;
    return { footerBottom: Math.round(fr.bottom), winH: window.innerHeight, docH, inView: fr.top >= 0 && fr.bottom <= window.innerHeight };
  });
  log("footer 详情:", JSON.stringify(footDetail));
  check(`控件宽 ${st.inputW}px（380-420）`, st.inputW >= 380 && st.inputW <= 420);
  check("保存按钮完整可见", st.footerVisible);
  await page.screenshot({ path: `${SHOT_DIR}/layout-settings.png` });

  // ── 2. 分屏伴读 ──
  await page.goto("http://localhost:5173/material/3/pdf", { waitUntil: "networkidle" });
  await page.waitForSelector(".react-pdf__Page__canvas", { timeout: 30000 });
  await page.waitForTimeout(600);
  const sp = await page.evaluate(() => {
    const side = document.querySelector(".pdf-side");
    const scroll = document.querySelector(".pdf-scroll");
    if (!side || !scroll) return { err: "no split" };
    const sr = side.getBoundingClientRect();
    const cr = scroll.getBoundingClientRect();
    return {
      sideW: Math.round(sr.width),
      sideLeft: Math.round(sr.left),
      pdfLeft: Math.round(cr.left),
      sideBySide: sr.right <= cr.left + 4,
      canvasCount: document.querySelectorAll(".react-pdf__Page__canvas").length,
      pager: !!document.querySelector(".pdf-pager"),
    };
  });
  check(`左面板 ${sp.sideW}px 与右侧教材并排`, sp.sideW >= 300 && sp.sideBySide);
  check("单页渲染（1 个 canvas）", sp.canvasCount === 1);
  check("底部翻页栏存在", sp.pager);
  await page.screenshot({ path: `${SHOT_DIR}/layout-split.png` });

  // ── 3. 键盘翻页 ──
  const before = await page.evaluate(() => document.querySelector(".pdf-pager-input")?.value);
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(900);
  const after1 = await page.evaluate(() => document.querySelector(".pdf-pager-input")?.value);
  check(`→ 键翻页（${before} → ${after1}）`, Number(after1) === Number(before) + 1);
  await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(900);
  const after2 = await page.evaluate(() => document.querySelector(".pdf-pager-input")?.value);
  check(`← 键返回（${after1} → ${after2}）`, Number(after2) === Number(before));

  // ── 4. 翻页栏按钮 ──
  await page.locator(".pdf-pager-btn").last().click();
  await page.waitForTimeout(900);
  const after3 = await page.evaluate(() => document.querySelector(".pdf-pager-input")?.value);
  check(`按钮翻页（${after2} → ${after3}）`, Number(after3) === Number(after2) + 1);
  // 页码直达
  await page.locator(".pdf-pager-input").fill("118");
  await page.press(".pdf-pager-input", "Enter");
  await page.waitForTimeout(1500);
  const jump = await page.evaluate(() => document.querySelector(".pdf-pager-input")?.value);
  check(`页码直达 118（显示 ${jump}）`, jump === "118");

  // ── 5. 伴读全链路（分屏下）──
  const btnTexts = await page.evaluate(() =>
    Array.from(document.querySelectorAll(".pdf-toolbar button")).map((b) => b.textContent?.trim()),
  );
  log("工具栏按钮:", JSON.stringify(btnTexts));
  await page.locator(".pdf-toolbar .btn.primary").first().click();
  const clicked = await page.evaluate(() => {
    const cap = document.querySelector(".pdf-caption")?.textContent ?? "";
    return { cap, segs: document.querySelectorAll(".pdf-side-seg").length };
  });
  log("点击后即时状态:", JSON.stringify(clicked));
  for (let w = 0; w < 6; w += 1) {
    await page.waitForTimeout(30000);
    const snap = await page.evaluate(() => ({
      segs: document.querySelectorAll(".pdf-side-seg").length,
      cap: (document.querySelector(".pdf-caption")?.textContent ?? "").slice(0, 30),
      audio: window.__pdfAudio?.currentTime ?? -1,
    }));
    log(`+${(w + 1) * 30}s:`, JSON.stringify(snap));
    if (snap.segs > 0) break;
  }
  await page.waitForTimeout(2000);
  const comp = await page.evaluate(() => ({
    segs: document.querySelectorAll(".pdf-side-seg").length,
    active: !!document.querySelector(".pdf-side-seg.active"),
    keyquotes: document.querySelectorAll(".pdf-keyquote").length,
    audio: window.__pdfAudio?.currentTime ?? -1,
  }));
  check(`讲解面板 ${comp.segs} 段 + 当段高亮`, comp.segs > 0 && comp.active);
  check(`整句荧光笔 ${comp.keyquotes} 条`, comp.keyquotes > 0);
  check(`语音播放 currentTime=${comp.audio.toFixed(2)}`, comp.audio > 0.1);
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${SHOT_DIR}/layout-companion.png` });

  const pass = results.every((r) => r.ok);
  writeFileSync(`${SHOT_DIR}/layout-report.json`, JSON.stringify({ results }, null, 2));
  log("════ 布局验收:", pass ? "✅ 全部通过" : "❌ 有失败", "════");
  await browser.close();
  process.exit(pass ? 0 : 2);
}

main().catch((e) => { console.error("[layout-fatal]", e); process.exit(1); });
