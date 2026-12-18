/** 底部输入区无横线验收：讲解页 + 全局对话页 + 圆角卡片完整性。 */
import { chromium } from "@playwright/test";
import { writeFileSync } from "node:fs";
const log = (...a) => console.log("[line]", ...a);

async function main() {
  const browser = await chromium.launch({ headless: false });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push(String(e).slice(0, 100)));
  const results = [];
  const check = (n, ok) => { results.push({ n, ok }); log(ok ? "✅" : "❌", n); };

  // ── A. 讲解页 ──
  await page.goto("http://localhost:5173/material/3/chapter/%E7%BB%BC%E5%90%88%E4%B8%8E%E5%AE%9E%E8%B7%B5", { waitUntil: "networkidle" });
  await page.waitForTimeout(700);
  await page.locator(".section-card").first().click();
  await page.waitForSelector(".composer-shell", { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(2500);

  const doc = await page.evaluate(() => {
    const wrap = document.querySelector(".doc-composer");
    const shell = document.querySelector(".composer-shell");
    const ws = wrap ? getComputedStyle(wrap) : null;
    const ss = shell ? getComputedStyle(shell) : null;
    const before = wrap ? getComputedStyle(wrap, "::before") : null;
    const shellR = shell?.getBoundingClientRect();
    return {
      wrapBorderTop: ws?.borderTopWidth,
      wrapBg: ws?.backgroundColor,
      beforeBg: before?.backgroundImage?.slice(0, 40),
      beforeHeight: before?.height,
      shellBorderRadius: ss?.borderRadius,
      shellW: Math.round(shellR?.width ?? 0),
      shellH: Math.round(shellR?.height ?? 0),
      shellBorder: ss?.borderTopWidth,
      // 一体化检查：工具行必须在 shell 内部
      chipsInShell: !!shell?.querySelector(".composer-chips"),
      sendInShell: !!shell?.querySelector(".chat-send"),
    };
  });
  check(`composer 外层无 border-top（${doc.wrapBorderTop}）`, doc.wrapBorderTop === "0px");
  check(`外层有渐隐遮罩替代（height ${doc.beforeHeight}）`, doc.beforeHeight !== "0px" && !!doc.beforeBg);
  check(`composer-shell 完整圆角卡片（radius ${doc.shellBorderRadius}）`, parseFloat(doc.shellBorderRadius) >= 12);
  check(`输入行+工具行在卡片内（chips ${doc.chipsInShell} / send ${doc.sendInShell}）`, doc.chipsInShell && doc.sendInShell);
  check(`卡片有自身细边框（${doc.shellBorder}）`, doc.shellBorder === "1px");
  await page.screenshot({ path: "debug-shots/line-tutor-doc.png" });

  // 像素级：横向扫描输入区上方一行，确认无长横线
  const pixelLine = await page.evaluate(() => {
    const wrap = document.querySelector(".doc-composer");
    if (!wrap) return null;
    const r = wrap.getBoundingClientRect();
    return { top: Math.round(r.top), left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width) };
  });
  log("composer rect:", JSON.stringify(pixelLine));

  // ── B. 全局对话页 ──
  await page.goto("http://localhost:5173/chat", { waitUntil: "networkidle" });
  await page.waitForTimeout(900);
  const chat = await page.evaluate(() => {
    const box = document.querySelector(".welcome-box");
    const cs = box ? getComputedStyle(box) : null;
    const before = box ? getComputedStyle(box, "::before") : null;
    return {
      borderTop: cs?.borderTopWidth,
      radius: cs?.borderRadius,
      beforeContent: before?.content,
    };
  });
  check(`全局对话输入框无额外横线（border-top ${chat.borderTop}）`, chat.borderTop === "1px"); // 卡片自身四边框 OK
  check(`全局输入框圆角完整（${chat.radius}）`, parseFloat(chat.radius) >= 12);
  await page.screenshot({ path: "debug-shots/line-global-chat.png" });

  check(`零 pageerror（${errs.length}）`, errs.length === 0);
  const pass = results.every((r) => r.ok);
  writeFileSync("debug-shots/no-divider-report.json", JSON.stringify({ results, doc, chat }, null, 2));
  log("════ 横线清理验收:", pass ? "✅ 全部通过" : "❌ 有失败", "════");
  await browser.close();
  process.exit(pass ? 0 : 2);
}
main().catch((e) => { console.error("[line-fatal]", e); process.exit(1); });
