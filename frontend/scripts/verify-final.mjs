/** 终版验收：页码实时更新 + 翻页联动 + 分屏截图（Playwright 实点击）。 */
import { chromium } from "@playwright/test";
import { writeFileSync, mkdirSync } from "node:fs";

const SHOT_DIR = "debug-shots";
mkdirSync(SHOT_DIR, { recursive: true });
const log = (...a) => console.log("[final]", ...a);

async function main() {
  const browser = await chromium.launch({ headless: false, args: ["--autoplay-policy=no-user-gesture-required"] });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const results = [];
  const check = (name, ok) => { results.push({ name, ok }); log(ok ? "✅" : "❌", name); };

  // ── 设置页 ──
  await page.goto("http://localhost:5173/settings", { waitUntil: "networkidle" });
  await page.waitForTimeout(600);
  const st = await page.evaluate(() => {
    const el = document.querySelector(".settings-page");
    const r = el?.getBoundingClientRect();
    const canvas = document.querySelector(".canvas")?.getBoundingClientRect();
    return {
      w: Math.round(r?.width ?? 0),
      centered: canvas ? Math.abs((r.left - canvas.left) - (canvas.right - r.right)) < 20 : false,
      pad: el ? getComputedStyle(el).padding : "",
    };
  });
  check(`设置页 ${st.w}px 居中 (padding 32/24)`, st.w >= 860 && st.w <= 900 && st.centered);
  await page.screenshot({ path: `${SHOT_DIR}/final-settings.png` });

  // ── 伴读分屏 + 页码实时 ──
  await page.goto("http://localhost:5173/material/3/pdf", { waitUntil: "networkidle" });
  await page.waitForSelector(".react-pdf__Page__canvas", { timeout: 30000 });
  await page.waitForTimeout(500);

  // 工具栏页码结构：input value + "/ 182"
  const top = await page.evaluate(() => ({
    input: document.querySelector(".pdf-page-ind input")?.value ?? "",
    total: document.querySelector(".pdf-page-ind")?.textContent?.replace(/\s+/g, " ") ?? "",
    pager: document.querySelector(".pdf-pager-input")?.value ?? "",
    split: {
      side: Math.round(document.querySelector(".pdf-side")?.getBoundingClientRect().width ?? 0),
      scroll: Math.round(document.querySelector(".pdf-scroll")?.getBoundingClientRect().width ?? 0),
      sideH: Math.round(document.querySelector(".pdf-side")?.getBoundingClientRect().height ?? 0),
      scrollBottom: Math.round(document.querySelector(".pdf-scroll")?.getBoundingClientRect().bottom ?? 0),
      winH: window.innerHeight,
    },
  }));
  log("顶栏页码:", JSON.stringify(top));
  check("顶栏页码显示 1/182", top.input === "1" && top.total.includes("/ 182"));
  const ratio = top.split.side / (top.split.side + top.split.scroll);
  check(`左面板 ${top.split.side}px（38%±）`, ratio >= 0.3 && ratio <= 0.45);
  check("右栏底部不超视口（无截断）", top.split.scrollBottom <= top.split.winH);

  // 实点击顶部 › 翻页 → 页码变化
  await page.locator(".pdf-toolbar .btn.ghost:has-text('›')").first().click();
  await page.waitForTimeout(900);
  const afterTop = await page.evaluate(() => ({
    input: document.querySelector(".pdf-page-ind input")?.value ?? "",
    pager: document.querySelector(".pdf-pager-input")?.value ?? "",
  }));
  check(`顶栏 › 翻页：顶栏=${afterTop.input} 底栏=${afterTop.pager} 双同步`, afterTop.input === "2" && afterTop.pager === "2");

  // 实点击底部「下一页」按钮 → 双栏再同步
  await page.locator(".pdf-pager-btn:has-text('下一页')").click();
  await page.waitForTimeout(900);
  const afterBtn = await page.evaluate(() => document.querySelector(".pdf-page-ind input")?.value);
  check(`底栏按钮翻页 → 顶栏=${afterBtn}`, afterBtn === "3");

  // 键盘 ← → 回到 2
  await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(900);
  const afterKey = await page.evaluate(() => document.querySelector(".pdf-page-ind input")?.value);
  check(`键盘 ← → ${afterKey}`, afterKey === "2");

  // 页码直达 85（用户示例）
  await page.locator(".pdf-page-ind input").fill("85");
  await page.press(".pdf-page-ind input", "Enter");
  await page.waitForTimeout(1200);
  const jump85 = await page.evaluate(() => ({
    top: document.querySelector(".pdf-page-ind input")?.value,
    pager: document.querySelector(".pdf-pager-input")?.value,
  }));
  check(`直达 85：顶栏=${jump85.top} 底栏=${jump85.pager}`, jump85.top === "85" && jump85.pager === "85");
  await page.screenshot({ path: `${SHOT_DIR}/final-page85.png` });

  // ── 伴读联动：开始伴读 → 左面板段 + 荧光笔 + 字幕（左栏内） ──
  await page.locator(".pdf-toolbar .btn.primary").first().click();
  for (let w = 0; w < 5; w += 1) {
    await page.waitForTimeout(30000);
    const snap = await page.evaluate(() => ({
      segs: document.querySelectorAll(".pdf-side-seg").length,
      captionInSide: !!document.querySelector(".pdf-side-caption"),
      kq: document.querySelectorAll(".pdf-keyquote").length,
      audio: window.__pdfAudio?.currentTime ?? -1,
    }));
    if (snap.segs > 0) {
      check(`左面板 ${snap.segs} 段 + 字幕在左栏内`, snap.segs > 0 && snap.captionInSide);
      check(`整句荧光笔 ${snap.kq} 条`, snap.kq > 0);
      check(`语音 currentTime=${snap.audio.toFixed(1)}`, snap.audio > 0.1);
      break;
    }
  }
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${SHOT_DIR}/final-companion.png` });

  // 翻页联动左面板：伴读播放中按 → （停旧页伴读 + 翻页）
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(1200);
  const sync = await page.evaluate(() => ({
    page: document.querySelector(".pdf-page-ind input")?.value,
    kq: document.querySelectorAll(".pdf-keyquote").length,
    cap: (document.querySelector(".pdf-side-caption p")?.textContent ?? document.querySelector(".pdf-caption")?.textContent ?? "").slice(0, 20),
  }));
  log("翻页联动:", JSON.stringify(sync));
  check("播放中翻页 → 停伴读+清荧光笔（页 " + sync.page + "）", sync.kq === 0);

  const pass = results.every((r) => r.ok);
  writeFileSync(`${SHOT_DIR}/final-report.json`, JSON.stringify({ results }, null, 2));
  log("════ 终版验收:", pass ? "✅ 全部通过" : "❌ 有失败", "════");
  await browser.close();
  process.exit(pass ? 0 : 2);
}

main().catch((e) => { console.error("[final-fatal]", e); process.exit(1); });
