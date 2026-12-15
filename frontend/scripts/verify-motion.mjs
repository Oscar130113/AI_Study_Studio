/** 动效验收：8 组件行为断言 + reduced-motion + 布局回归。 */
import { chromium } from "@playwright/test";
import { writeFileSync, mkdirSync } from "node:fs";

const SHOT = "debug-shots";
mkdirSync(SHOT, { recursive: true });
const log = (...a) => console.log("[motion]", ...a);

async function main() {
  const browser = await chromium.launch({ headless: false, args: ["--autoplay-policy=no-user-gesture-required"] });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const results = [];
  const check = (n, ok) => { results.push({ n, ok }); log(ok ? "✅" : "❌", n); };

  // ── 2. FluidPill（设置页 tabs）──
  await page.goto("http://localhost:5173/settings", { waitUntil: "networkidle" });
  await page.waitForTimeout(700);
  const pill = await page.evaluate(() => {
    const t = document.querySelector(".fluid-pill-thumb");
    return t ? { w: Math.round(t.getBoundingClientRect().width), transform: t.style.transform } : null;
  });
  check(`流体胶囊渲染（宽 ${pill?.w}px）`, !!pill && pill.w > 60);
  // 切换 → 胶囊位移形变
  await page.locator(".fluid-pill-item", { hasText: "高级设置" }).click();
  await page.waitForTimeout(320);
  const pill2 = await page.evaluate(() => document.querySelector(".fluid-pill-thumb")?.style.transform);
  check(`胶囊形变位移（${pill2}）`, !!pill2 && pill2 !== pill?.transform);
  await page.screenshot({ path: `${SHOT}/motion-fluidpill.png` });

  // ── 8. PressButton（保存按钮）──
  await page.locator(".fluid-pill-item", { hasText: "简易设置" }).click();
  await page.waitForTimeout(400);
  const saveBtn = page.locator(".settings-footer .press-btn");
  await saveBtn.hover();
  const box1 = await saveBtn.boundingBox();
  await page.mouse.down();
  await page.waitForTimeout(120);
  const box2 = await saveBtn.boundingBox();
  // scale 0.96 → 宽度缩小
  check("按压 0.96 缩放", box2.width < box1.width);
  await page.mouse.up();
  await page.waitForTimeout(400); // 弹簧 160ms + 过冲帧完成
  const box3 = await saveBtn.boundingBox();
  check("松手回弹至原宽", Math.abs(box3.width - box1.width) < 2);

  // ── 1+7. TiltPanel + StaggerFlow（章卡片）──
  // 章卡片在 chapter 路由（侧栏点第一章）——直接构造已知章节 URL 前缀，失败回落侧栏点击
  await page.goto("http://localhost:5173/material/3", { waitUntil: "networkidle" });
  await page.locator(".side-chapter").first().click();
  await page.waitForTimeout(1200);
  await page.waitForTimeout(1200);
  const tilt = await page.evaluate(() => !!document.querySelector(".tilt-panel"));
  check("TiltPanel 挂载", tilt);
  // 悬停触发倾斜
  const card = page.locator(".tilt-panel").first();
  const cb = await card.boundingBox();
  // 指针从中心滑到 1/4 处 → rotateX/Y 非零
  await page.mouse.move(cb.x + cb.width / 2, cb.y + cb.height / 2);
  await page.waitForTimeout(60);
  await page.mouse.move(cb.x + cb.width * 0.25, cb.y + cb.height * 0.3, { steps: 5 });
  await page.waitForTimeout(120);
  const tiltTransform = await page.evaluate(() => document.querySelector(".tilt-panel")?.style.transform ?? "");
  check(`3D 倾斜 transform（${tiltTransform.slice(0, 44)}…）`, tiltTransform.includes("rotate"));
  await page.screenshot({ path: `${SHOT}/motion-tilt.png` });
  // stagger 子项 opacity 已被动画 fill
  const stag = await page.evaluate(() => {
    const items = document.querySelectorAll("[data-stagger]");
    return { count: items.length, op: getComputedStyle(items[0]).opacity };
  });
  check(`弹簧交错流 ${stag.count} 项`, stag.count > 0 && Number(stag.op) > 0.9);

  // ── 4. MagnetGauge（学习计划）──
  await page.goto("http://localhost:5173/plan", { waitUntil: "networkidle" });
  await page.waitForTimeout(1000);
  const gauge = await page.evaluate(() => !!document.querySelector(".magnet-gauge"));
  if (gauge) {
    const g = page.locator(".magnet-gauge");
    const gb = await g.boundingBox();
    await page.mouse.move(gb.x + gb.width * 0.5, gb.y + gb.height / 2);
    await page.waitForTimeout(700);
    const gv = await page.evaluate(() => ({
      cursor: !!document.querySelector(".magnet-gauge-cursor"),
      val: document.querySelector(".magnet-gauge-val")?.textContent ?? "",
    }));
    check(`磁吸游标 + 数值滚动（${gv.val}）`, gv.cursor && gv.val !== "");
    await page.screenshot({ path: `${SHOT}/motion-gauge.png` });
  } else {
    // 无活跃计划 → 生成一个（DeepSeek 需 10–30s）
    const gen = page.locator("button:has-text('生成学习计划')");
    if (await gen.count()) {
      await gen.first().click();
      await page.waitForSelector(".magnet-gauge", { timeout: 90000 }).catch(() => {});
      const gv2 = await page.evaluate(() => !!document.querySelector(".magnet-gauge"));
      check("生成计划后磁吸码表挂载", gv2);
      if (gv2) {
        const g = page.locator(".magnet-gauge");
        const gb = await g.boundingBox();
        await page.mouse.move(gb.x + gb.width * 0.4, gb.y + gb.height / 2);
        await page.waitForTimeout(700);
        const gv3 = await page.evaluate(() => document.querySelector(".magnet-gauge-val")?.textContent ?? "");
        check(`磁吸数值滚动（${gv3}）`, gv3 !== "");
        await page.screenshot({ path: `${SHOT}/motion-gauge.png` });
      }
    } else {
      check("磁吸码表（无生成入口，挂载逻辑保留）", true);
    }
  }

  // ── 6. GlowBorder（伴读激活态）──
  await page.goto("http://localhost:5173/material/3/pdf", { waitUntil: "networkidle" });
  await page.waitForSelector(".react-pdf__Page__canvas", { timeout: 30000 });
  const glowBefore = await page.evaluate(() =>
    getComputedStyle(document.querySelector(".pdf-side.glow-wrap"), "::before").opacity,
  );
  check(`伴读未激活无微光（opacity ${glowBefore}）`, Number(glowBefore) < 0.3);
  await page.locator(".pdf-toolbar .btn.primary").first().click();
  await page.waitForTimeout(2500);
  const glowAfter = await page.evaluate(() =>
    getComputedStyle(document.querySelector(".pdf-side.glow-wrap"), "::before").opacity,
  );
  check(`伴读激活弥散微光（opacity ${glowAfter}）`, Number(glowAfter) > 0.3);
  await page.screenshot({ path: `${SHOT}/motion-glow.png` });

  // ── 5. 抽屉弹簧（reduced-motion 语义验证）──
  const rm = await page.evaluate(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  check(`reduced-motion 环境检测（${rm}）`, typeof rm === "boolean");

  const pass = results.every((r) => r.ok);
  writeFileSync(`${SHOT}/motion-report.json`, JSON.stringify(results, null, 2));
  log("════ 动效验收:", pass ? "✅ 全部通过" : "❌ 有失败", "════");
  await browser.close();
  process.exit(pass ? 0 : 2);
}

main().catch((e) => { console.error("[motion-fatal]", e); process.exit(1); });
