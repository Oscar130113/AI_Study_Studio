/** 知识点→教材页码定位验收：不同节点进伴读，起始页码正确。 */
import { chromium } from "@playwright/test";
import { writeFileSync } from "node:fs";
const log = (...a) => console.log("[page]", ...a);

async function main() {
  const browser = await chromium.launch({ headless: false });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push(String(e).slice(0, 100)));
  const results = [];
  const check = (n, ok) => { results.push({ n, ok }); log(ok ? "✅" : "❌", n); };

  // 先打开页面（evaluate 内 fetch 相对路径需要同源上下文）
  await page.goto("http://localhost:5173/material/3", { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  const nodes = await page.evaluate(async () => {
    const r = await fetch("/api/materials");
    const d = await r.json();
    const ms = Array.isArray(d) ? d : d.materials;
    const m = ms.find((x) => x.id === 3);
    const chapters = m?.knowledge_tree?.children || [];
    return chapters.map((c) => ({
      title: c.title,
      page: c.page,
      kids: (c.children || []).map((k) => ({ title: k.title, page: k.page })),
    }));
  });
  log("章节页码:", JSON.stringify(nodes.map((n) => [n.title.slice(0, 10), n.page])));

  // ── A. 侧栏点节点 → 讲解页 → 教材伴读 → 页码正确 ──
  await page.goto("http://localhost:5173/material/3", { waitUntil: "networkidle" });
  await page.waitForTimeout(1200);

  // 找一个有 page 的知识点（非章）
  const target = nodes.flatMap((c) => c.kids.map((k) => ({ ...k, chap: c.title }))).find((k) => k.page && k.page > 10);
  log("目标知识点:", JSON.stringify(target));

  if (target) {
    // 直接构造 URL 验证（等效于点击后跳转）
    await page.goto(
      `http://localhost:5173/material/3/chat?node=${encodeURIComponent(target.title)}&page=${target.page}`,
      { waitUntil: "networkidle" },
    );
    await page.waitForSelector(".doc-view", { timeout: 60000 }).catch(() => {});
    await page.waitForTimeout(2500);
    // 点教材伴读
    await page.locator(".composer-chip", { hasText: "教材伴读" }).click();
    await page.waitForSelector(".react-pdf__Page__canvas", { timeout: 60000 });
    await page.waitForTimeout(2000);
    const got = await page.evaluate(() => ({
      pager: document.querySelector(".pdf-pager-input")?.value,
      toolbar: document.querySelector(".pdf-page-ind input")?.value,
      title: document.querySelector(".pdf-title")?.textContent?.trim(),
      hint: document.querySelector(".pdf-page-hint")?.textContent ?? null,
    }));
    check(`伴读起始页 = ${target.page}（实测 pager=${got.pager} toolbar=${got.toolbar}）`,
      String(target.page) === got.pager && String(target.page) === got.toolbar);
    check(`标题含知识点名（${(got.title ?? "").slice(0, 20)}…）`, (got.title ?? "").includes(target.title.slice(0, 6)));
    check("有页码时不显示未定位提示", got.hint === null);
    await page.screenshot({ path: "debug-shots/page-jump-tutor.png" });
  }

  // ── B. 第十四章（page 35）进入伴读 ──
  const chap14 = nodes.find((n) => n.title.includes("第十四章"));
  if (chap14) {
    await page.goto(`http://localhost:5173/material/3/pdf?page=${chap14.page}`, { waitUntil: "networkidle" });
    await page.waitForSelector(".react-pdf__Page__canvas", { timeout: 60000 });
    await page.waitForTimeout(2000);
    const p = await page.evaluate(() => document.querySelector(".pdf-pager-input")?.value);
    check(`第十四章伴读起始页 = ${chap14.page}（实测 ${p}）`, String(chap14.page) === p);
    await page.screenshot({ path: "debug-shots/page-jump-chap14.png" });
  }

  // ── C. 无 page 节点 → 提示从第 1 页 ──
  await page.goto("http://localhost:5173/material/3/pdf", { waitUntil: "networkidle" });
  await page.waitForSelector(".react-pdf__Page__canvas", { timeout: 60000 });
  await page.waitForTimeout(1500);
  const noPage = await page.evaluate(() => ({
    pager: document.querySelector(".pdf-pager-input")?.value,
    hint: document.querySelector(".pdf-page-hint")?.textContent?.trim() ?? null,
  }));
  check(`无页码从第 1 页（实测 ${noPage.pager}）`, noPage.pager === "1");
  check(`显示未定位提示（${(noPage.hint ?? "").slice(0, 18)}…）`, (noPage.hint ?? "").includes("未定位到原书页码"));

  // ── D. 翻页/键盘仍正常 ──
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(800);
  const after = await page.evaluate(() => document.querySelector(".pdf-pager-input")?.value);
  check(`键盘翻页正常（→ ${after}）`, after === "2");

  check(`零 pageerror（${errs.length}）`, errs.length === 0);
  const pass = results.every((r) => r.ok);
  writeFileSync("debug-shots/page-jump-report.json", JSON.stringify({ results, nodes }, null, 2));
  log("════ 页码定位验收:", pass ? "✅ 全部通过" : "❌ 有失败", "════");
  await browser.close();
  process.exit(pass ? 0 : 2);
}
main().catch((e) => { console.error("[page-fatal]", e); process.exit(1); });
