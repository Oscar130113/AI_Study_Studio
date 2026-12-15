/** 路由改造验收：URL 导航 / 后退前进 / 刷新保持 / 核心功能回归。 */
import { chromium } from "@playwright/test";
import { writeFileSync, mkdirSync } from "node:fs";

const SHOT_DIR = "debug-shots";
mkdirSync(SHOT_DIR, { recursive: true });
const log = (...a) => console.log("[router]", ...a);

async function main() {
  const browser = await chromium.launch({ headless: false, args: ["--autoplay-policy=no-user-gesture-required"] });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));

  const results = [];
  const check = (name, ok) => { results.push({ name, ok }); log(ok ? "✅" : "❌", name); };

  // 1. 首页
  await page.goto("http://localhost:5173/", { waitUntil: "networkidle" });
  check("首页 / 渲染欢迎页", await page.locator(".welcome-greeting").count() > 0);

  // 2. 展开侧边栏（首页自动收起）→ 点教材 → /material/:id
  await page.keyboard.press("ControlOrMeta+b");
  await page.waitForTimeout(400);
  await page.locator(".side-material-name").first().click();
  await page.waitForTimeout(1500);
  check("点教材跳 /material/:id", page.url().includes("/material/"));
  check("概览导图渲染", await page.locator(".overview-map").count() > 0);
  await page.screenshot({ path: `${SHOT_DIR}/route-material.png` });

  // 3. 点章节 → 章网格 URL
  await page.locator(".side-chapter").first().click();
  await page.waitForTimeout(1200);
  check("点章跳 chapter 路由", page.url().includes("/chapter/"));
  check("章网格渲染", await page.locator(".chapter-grid").count() > 0);

  // 4. 点节卡片 → 讲解页
  await page.locator(".section-card").first().click();
  await page.waitForTimeout(1500);
  check("点节跳 chat 路由", page.url().includes("/chat?node="));
  check("讲解文档渲染", (await page.locator(".doc-view").count()) > 0);

  // 5. 浏览器后退（→ 章网格 → 概览）
  await page.goBack();
  await page.waitForTimeout(1000);
  check("后退 → 章网格", page.url().includes("/chapter/"));
  await page.goBack();
  await page.waitForTimeout(1000);
  check("后退 → 概览", /\/material\/\d+$/.test(page.url()));
  await page.goForward();
  await page.waitForTimeout(1000);
  check("前进 → 回章网格", page.url().includes("/chapter/"));

  // 6. 直接刷新（URL 状态保持）
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(1200);
  check("刷新后保持章网格", page.url().includes("/chapter/") && (await page.locator(".chapter-grid").count()) > 0);

  // 7. 功能页路由
  for (const [path, marker] of [
    ["/wrongbook", null], ["/plan", null], ["/settings", null], ["/chat", null],
  ]) {
    await page.goto(`http://localhost:5173${path}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(800);
    const ok = page.url().endsWith(path) && errors.length === 0;
    check(`路由 ${path} 直达`, ok);
  }

  // 8. 伴读路由直达
  await page.goto("http://localhost:5173/material/3/pdf", { waitUntil: "networkidle" });
  await page.waitForSelector(".react-pdf__Page__canvas", { timeout: 30000 });
  check("伴读路由直达并渲染", true);
  await page.screenshot({ path: `${SHOT_DIR}/route-pdf.png` });

  // 9. 未知路由回首页
  await page.goto("http://localhost:5173/no-such-page", { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  check("未知路由重定向 /home", page.url().endsWith("/home"));

  const pass = results.every((r) => r.ok);
  writeFileSync(`${SHOT_DIR}/router-report.json`, JSON.stringify({ results, errors }, null, 2));
  log("════ 路由验收:", pass ? "✅ 全部通过" : "❌ 有失败", "════");
  if (!pass) console.log(results.filter((r) => !r.ok));
  await browser.close();
  process.exit(pass ? 0 : 2);
}

main().catch((e) => { console.error("[router-fatal]", e); process.exit(1); });
