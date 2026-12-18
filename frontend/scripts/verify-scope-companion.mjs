/** 整节备课验收：跨页连续讲解、自动翻页、圈画、自学模式无逐页反问。 */
import { chromium } from "@playwright/test";
import { writeFileSync } from "node:fs";
const log = (...a) => console.log("[scope]", ...a);

async function main() {
  const browser = await chromium.launch({ headless: false, args: ["--autoplay-policy=no-user-gesture-required"] });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push(String(e).slice(0, 100)));
  const results = [];
  const check = (n, ok) => { results.push({ n, ok }); log(ok ? "✅" : "❌", n); };

  // ── 后端：整节备课覆盖页码范围 ──
  const scope = await page.evaluate(async () => {
    const r = await fetch("/api/materials/3/companion/scope", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ node_title: "13.2 与三角形有关的线段", study_mode: "self" }),
    });
    return r.json();
  }).catch(() => null);

  if (!scope) {
    // evaluate 前需同源页面
    await page.goto("http://localhost:5173/material/3", { waitUntil: "networkidle" });
    await page.waitForTimeout(800);
  }
  const sc = scope ?? (await page.evaluate(async () => {
    const r = await fetch("/api/materials/3/companion/scope", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ node_title: "13.2 与三角形有关的线段", study_mode: "self" }),
    });
    return r.json();
  }));

  log("备课范围:", sc.page_start, "-", sc.page_end, "| 段数:", sc.segments?.length);
  const segPages = [...new Set((sc.segments || []).map((s) => s.page))].sort((a, b) => a - b);
  check(`一次备课覆盖范围 ${sc.page_start}-${sc.page_end}`, sc.page_end > sc.page_start);
  check(`段落跨多页（涉及 ${segPages.length} 页：${segPages.join(",")}）`, segPages.length >= 2);
  check("每段都标注页码", (sc.segments || []).every((s) => typeof s.page === "number"));
  check("段落数 4-12（整节备课）", sc.segments.length >= 4 && sc.segments.length <= 12);
  const allNarration = (sc.segments || []).map((s) => s.narration).join(" ");
  check("自学模式无逐页指代（无'本页'）", !/本页|这一页|这页/.test(allNarration));
  check("自学模式结尾不强制反问", !/[？?]\s*$/.test((sc.segments?.at(-1)?.narration ?? "").trim()));
  check("含跨页衔接词", /接下来|下面|现在|然后|再看|继续/.test(allNarration));

  // ── 前端：进入伴读自动备课并连续播放 ──
  await page.goto(
    `http://localhost:5173/material/3/pdf?page=12&title=${encodeURIComponent("13.2 与三角形有关的线段")}`,
    { waitUntil: "networkidle" },
  );
  await page.waitForSelector(".react-pdf__Page__canvas", { timeout: 30000 });
  await page.waitForTimeout(800);
  await page.locator(".pdf-start-btn").click();

  // 备课时显示范围提示
  await page.waitForTimeout(2500);
  const loadingCap = await page.evaluate(() => document.querySelector(".pdf-side-caption p")?.textContent ?? "");
  check(`备课时显示范围（${loadingCap.slice(0, 26)}…）`, /正在备课|备课/.test(loadingCap));

  // 等备课完成 + 播放
  let state = null;
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(3000);
    state = await page.evaluate(() => ({
      segs: document.querySelectorAll(".pdf-side-seg").length,
      audio: window.__pdfAudio?.currentTime ?? -1,
      scope: document.querySelector(".pdf-side-scope")?.textContent?.trim() ?? "",
      page: document.querySelector(".pdf-pager-input")?.value,
      kq: document.querySelectorAll(".pdf-keyquote").length,
    }));
    if (state.audio > 0.5) break;
  }
  log("播放状态:", JSON.stringify(state));
  check(`整节备课段数 ${state.segs}（一次备好）`, state.segs >= 4);
  check(`显示整节范围标记（${state.scope}）`, /整节/.test(state.scope));
  check(`语音播放中（${state.audio?.toFixed?.(1)}s）`, (state.audio ?? -1) > 0.5);
  await page.screenshot({ path: "debug-shots/scope-companion.png" });

  // 观察跨页自动跟随：等待若干段后页码是否变化
  const pagesSeen = new Set([state.page]);
  for (let i = 0; i < 24; i++) {
    await page.waitForTimeout(5000);
    const p = await page.evaluate(() => document.querySelector(".pdf-pager-input")?.value);
    if (p) pagesSeen.add(p);
    const done = await page.evaluate(() => document.querySelector(".pdf-side-caption p")?.textContent?.includes("完毕"));
    if (done) break;
  }
  log("播报过程中出现过的页码:", [...pagesSeen].join(","));
  check(`跨页自动跟随（经过 ${pagesSeen.size} 页）`, pagesSeen.size >= 2);

  check(`零 pageerror（${errs.length}）`, errs.length === 0);
  const pass = results.every((r) => r.ok);
  writeFileSync("debug-shots/scope-companion-report.json", JSON.stringify({ results, scope: { start: sc.page_start, end: sc.page_end, segs: sc.segments.length, pages: segPages } }, null, 2));
  log("════ 整节备课验收:", pass ? "✅ 全部通过" : "❌ 有失败", "════");
  await browser.close();
  process.exit(pass ? 0 : 2);
}
main().catch((e) => { console.error("[scope-fatal]", e); process.exit(1); });
