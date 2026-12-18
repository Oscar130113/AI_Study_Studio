/** 双回答模式验收：后端 prompt 语义 + 前端切换持久化 + UI 胶囊。 */
import { chromium } from "@playwright/test";
import { writeFileSync } from "node:fs";
const log = (...a) => console.log("[mode]", ...a);

async function apiTutor(mode) {
  const r = await fetch("http://127.0.0.1:8000/api/materials/3/tutor", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ node_title: "第十四章 全等三角形", new_message: "", history: [], study_mode: mode }),
  });
  return (await r.json()).answer;
}

async function main() {
  const results = [];
  const check = (n, ok) => { results.push({ n, ok }); log(ok ? "✅" : "❌", n); };

  // ── 后端语义 ──
  const selfAns = await apiTutor("self");
  const tutorAns = await apiTutor("tutor");
  const endsWithQuestion = (t) => /[？?]\s*$/.test(t.trim());
  check(`自学模式字数 ${selfAns.length}（250-600）`, selfAns.length >= 250 && selfAns.length <= 600);
  check("自学模式有编号步骤", /1[.、]|①|步骤/.test(selfAns));
  check("自学模式不强制反问结尾", !endsWithQuestion(selfAns));
  check("自学模式有引用块结论", selfAns.includes(">"));
  check(`辅导模式短回复 ${tutorAns.length}（≤220）`, tutorAns.length <= 220);
  check("辅导模式以问题结尾", endsWithQuestion(tutorAns));

  // ── 前端：设置页 ──
  const browser = await chromium.launch({ headless: false });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push(String(e).slice(0, 100)));

  await page.goto("http://localhost:5173/settings", { waitUntil: "networkidle" });
  await page.waitForTimeout(900);
  const hasMode = await page.locator(".settings-line:has-text('回答模式')").count();
  check("设置页有回答模式控件", hasMode > 0);
  // 切到辅导模式
  await page.locator(".settings-line:has-text('回答模式') .fluid-pill-item", { hasText: "辅导模式" }).click();
  await page.waitForTimeout(400);
  await page.locator(".settings-footer .press-btn").click();
  await page.waitForTimeout(1500);
  const saved = await page.evaluate(async () => {
    const r = await fetch("/api/settings");
    const d = await r.json();
    return { backend: d.settings.study_mode, local: localStorage.getItem("study_mode") };
  });
  check(`切换后持久化（后端 ${saved.backend}）`, saved.backend === "tutor");
  await page.screenshot({ path: "debug-shots/mode-settings.png" });

  // ── 前端：讲解页胶囊 + 切换重新讲解 ──
  await page.goto("http://localhost:5173/material/3/chapter/%E7%BB%BC%E5%90%88%E4%B8%8E%E5%AE%9E%E8%B7%B5", { waitUntil: "networkidle" });
  await page.waitForTimeout(700);
  await page.locator(".section-card").first().click();
  await page.waitForSelector(".doc-view", { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(2000);
  const tutorSwitch = await page.locator(".doc-title-row .fluid-pill-item").count();
  check("讲解页有快速切换胶囊", tutorSwitch === 2);
  await page.screenshot({ path: "debug-shots/mode-tutor-doc.png" });
  // 切到自学 → 出现提示
  await page.locator(".doc-title-row .fluid-pill-item", { hasText: "自学" }).click();
  await page.waitForTimeout(800);
  const notice = await page.locator(".mode-notice").textContent().catch(() => "");
  check(`切换后提示重新讲解（${(notice ?? "").slice(0, 14)}…）`, (notice ?? "").includes("已切换"));

  // ── 前端：首页模式胶囊 ──
  await page.goto("http://localhost:5173/home", { waitUntil: "networkidle" });
  await page.waitForTimeout(700);
  const homeMode = await page.locator(".welcome-mode-row .fluid-pill-item").count();
  check("首页有模式切换胶囊", homeMode === 2);
  await page.screenshot({ path: "debug-shots/mode-home.png" });

  check(`零 pageerror（${errs.length}）`, errs.length === 0);
  const pass = results.every((r) => r.ok);
  writeFileSync("debug-shots/study-mode-report.json", JSON.stringify({ results, selfLen: selfAns.length, tutorLen: tutorAns.length }, null, 2));
  log("════ 双模式验收:", pass ? "✅ 全部通过" : "❌ 有失败", "════");
  await browser.close();
  process.exit(pass ? 0 : 2);
}
main().catch((e) => { console.error("[mode-fatal]", e); process.exit(1); });
