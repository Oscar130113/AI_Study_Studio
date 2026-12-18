/** 自定义指令验收：设置页保存/示例/清空 + 真实讲解生效 + 清空后恢复默认。 */
import { chromium } from "@playwright/test";
import { writeFileSync } from "node:fs";
const log = (...a) => console.log("[ci]", ...a);

const MARK = "回答开头必须称呼我为“小同学”，并至少举一个生活中的例子。";

async function tutorAnswer() {
  const r = await fetch("http://127.0.0.1:8000/api/materials/3/tutor", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ node_title: "勾股定理", new_message: "", history: [], study_mode: "self" }),
  });
  return (await r.json()).answer;
}

async function setCI(text) {
  await fetch("http://127.0.0.1:8000/api/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ custom_instructions: text }),
  });
}

async function main() {
  const results = [];
  const check = (n, ok) => { results.push({ n, ok }); log(ok ? "✅" : "❌", n); };

  await setCI("");

  const browser = await chromium.launch({ headless: false });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push(String(e).slice(0, 100)));

  // ── 设置页 UI ──
  await page.goto("http://localhost:5173/settings", { waitUntil: "networkidle" });
  await page.waitForTimeout(900);
  const area = page.locator(".settings-textarea");
  check("设置页有自定义指令文本框", (await area.count()) === 1);
  check("提示语正确", (await page.locator(".settings-line:has-text('自定义指令') .settings-hint").textContent()).includes("学习偏好"));
  check("字数上限 500", (await area.getAttribute("maxlength")) === "500");

  // 示例填入
  await page.locator("button:has-text('填入示例指令')").click();
  await page.waitForTimeout(300);
  const exampleVal = await area.inputValue();
  check(`示例指令填入（${exampleVal.length} 字）`, exampleVal.includes("初二学生"));
  check("计数器同步", (await page.locator(".settings-counter").textContent()).trim().startsWith(String(exampleVal.length)));

  // 写入标记指令并保存
  await area.fill(MARK);
  await page.waitForTimeout(200);
  await page.locator(".settings-footer .press-btn").click();
  await page.waitForTimeout(1800);
  const saved = await page.evaluate(async () => (await (await fetch("/api/settings")).json()).settings.custom_instructions);
  check("保存到后端持久化", saved === MARK);
  await page.screenshot({ path: "debug-shots/ci-settings.png" });

  // ── 真实讲解生效 ──
  const withCI = await tutorAnswer();
  check(`讲解体现自定义指令（${withCI.length} 字）`, withCI.includes("小同学"));

  // ── 清空后恢复默认 ──
  await page.locator("button:has-text('清空')").click();
  await page.waitForTimeout(300);
  check("清空按钮生效", (await area.inputValue()) === "");
  await page.locator(".settings-footer .press-btn").click();
  await page.waitForTimeout(1800);
  const cleared = await page.evaluate(async () => (await (await fetch("/api/settings")).json()).settings.custom_instructions);
  check("清空后后端为空", cleared === "");
  const withoutCI = await tutorAnswer();
  check("清空后讲解不再带称呼", !withoutCI.includes("小同学"));

  check(`零 pageerror（${errs.length}）`, errs.length === 0);
  const pass = results.every((r) => r.ok);
  writeFileSync("debug-shots/custom-instructions-report.json", JSON.stringify({ results, withCI: withCI.slice(0, 80), withoutCI: withoutCI.slice(0, 80) }, null, 2));
  log("════ 自定义指令验收:", pass ? "✅ 全部通过" : "❌ 有失败", "════");
  await browser.close();
  process.exit(pass ? 0 : 2);
}
main().catch((e) => { console.error("[ci-fatal]", e); process.exit(1); });
