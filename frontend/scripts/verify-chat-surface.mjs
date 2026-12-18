/** 对话界面重构验收：首页/对话页/讲解页 三屏截图 + 断言。 */
import { chromium } from "@playwright/test";
import { writeFileSync } from "node:fs";
const log = (...a) => console.log("[chat]", ...a);

async function main() {
  const browser = await chromium.launch({ headless: false });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push(String(e).slice(0, 100)));
  const results = [];
  const check = (n, ok) => { results.push({ n, ok }); log(ok ? "✅" : "❌", n); };

  // ── A. 首页 ──
  await page.goto("http://localhost:5173/home", { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  const home = await page.evaluate(() => {
    const vis = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 10 && r.height > 10; };
    const pills = Array.from(document.querySelectorAll(".welcome-pill")).filter(vis);
    const box = document.querySelector(".welcome-box")?.getBoundingClientRect();
    const canvas = document.querySelector(".canvas")?.getBoundingClientRect();
    return {
      pills: pills.map((p) => p.textContent.trim()),
      boxVisible: vis(document.querySelector(".welcome-box")),
      boxW: box ? Math.round(box.width) : 0,
      centered: box && canvas ? Math.abs((box.left - canvas.left) - (canvas.right - box.right)) < 60 : false,
      sendBtn: !!document.querySelector(".chat-send, .welcome-box .btn.primary"),
      innerW: Math.round(document.querySelector(".welcome-inner")?.getBoundingClientRect().width ?? 0),
    };
  });
  check(`首页问候+Logo`, (await page.locator(".welcome-greeting").count()) > 0);
  check(`建议胶囊 ${home.pills.length} 个（${home.pills.slice(0, 2).join("/")}…）`, home.pills.length >= 3);
  check(`大输入框居中可见（宽 ${home.boxW}px）`, home.boxVisible && home.boxW >= 500 && home.centered);
  check("发送按钮可见", home.sendBtn);
  await page.screenshot({ path: "debug-shots/chat-home.png" });

  // 胶囊点击 → 填入输入框
  await page.locator(".welcome-pill", { hasText: "帮我复习全等三角形" }).click();
  await page.waitForTimeout(200);
  const filled = await page.evaluate(() => document.querySelector(".welcome-input")?.value ?? "");
  check("胶囊点击填入输入框", filled.includes("全等三角形"));

  // ── B. 对话页（发一条消息）──
  await page.keyboard.press("Enter");
  // 等真正的 AI 回复（排除"正在思考…"占位气泡）
  await page.waitForFunction(
    () => Array.from(document.querySelectorAll(".global-msg.assistant")).some((m) => !m.querySelector(".typing")),
    { timeout: 120000 },
  ).catch(() => {});
  await page.waitForTimeout(800);
  const chat = await page.evaluate(() => {
    const msgs = Array.from(document.querySelectorAll(".global-msg"));
    const lastAi = msgs.filter((m) => m.classList.contains("assistant") && !m.querySelector(".typing")).pop();
    const r = lastAi?.getBoundingClientRect();
    const user = msgs.find((m) => m.classList.contains("user"))?.getBoundingClientRect();
    const canvas = document.querySelector(".canvas")?.getBoundingClientRect();
    const stream = document.querySelector(".global-chat-stream")?.getBoundingClientRect();
    return {
      count: msgs.length,
      aiHasMd: !!lastAi?.querySelector(".md"),
      aiHasActions: !!lastAi?.querySelector(".chat-msg-actions"),
      userRight: user && canvas ? user.right < canvas.right - 20 : false,
      streamW: stream ? Math.round(stream.width) : 0,
    };
  });
  check(`对话流 ${chat.count} 条消息`, chat.count >= 2);
  check("AI 消息 Markdown 渲染", chat.aiHasMd);
  check("AI 消息含操作栏（复制）", chat.aiHasActions);
  check("用户消息右对齐", chat.userRight);
  check(`消息流居中 840px（实测 ${chat.streamW}px）`, chat.streamW >= 700 && chat.streamW <= 900);
  await page.screenshot({ path: "debug-shots/chat-global.png" });

  // ── C. 讲解页（TutorDoc）──
  await page.goto("http://localhost:5173/material/3/chapter/%E7%BB%BC%E5%90%88%E4%B8%8E%E5%AE%9E%E8%B7%B5", { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  await page.locator(".section-card").first().click();
  await page.waitForSelector(".doc-view", { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(2000);
  const doc = await page.evaluate(() => {
    const composer = document.querySelector(".composer-shell")?.getBoundingClientRect();
    const chips = Array.from(document.querySelectorAll(".composer-chip")).map((c) => c.textContent.trim());
    const send = document.querySelector(".doc-composer .chat-send");
    const ai = document.querySelectorAll(".doc-block.assistant").length;
    const floating = Array.from(document.querySelectorAll(".doc-body .btn.ghost")).filter((b) => {
      const r = b.getBoundingClientRect();
      const sib = b.parentElement?.className ?? "";
      return !sib.includes("composer") && r.width > 0;
    }).length;
    return {
      composerVisible: !!composer && composer.height > 60,
      composerBottom: composer ? Math.round(composer.bottom) : 0,
      winH: window.innerHeight,
      chips, sendOk: !!send, aiBlocks: ai, floating,
    };
  });
  check(`讲解页 composer 底部固定（bottom ${doc.composerBottom} ≤ ${doc.winH}）`, doc.composerVisible && doc.composerBottom <= doc.winH);
  check(`工具胶囊入输入框（${doc.chips.join("、")}）`, doc.chips.length >= 3);
  check("圆形发送按钮", doc.sendOk);
  check(`AI 讲解流渲染（${doc.aiBlocks} 块）`, doc.aiBlocks >= 1);
  check("无孤悬按钮（body 内 ghost 按钮）", doc.floating === 0);
  await page.screenshot({ path: "debug-shots/chat-tutor.png" });

  check(`零 pageerror（${errs.length}）`, errs.length === 0);
  const pass = results.every((r) => r.ok);
  writeFileSync("debug-shots/chat-surface-report.json", JSON.stringify(results, null, 2));
  log("════ 对话界面验收:", pass ? "✅ 全部通过" : "❌ 有失败", "════");
  await browser.close();
  process.exit(pass ? 0 : 2);
}
main().catch((e) => { console.error("[chat-fatal]", e); process.exit(1); });
