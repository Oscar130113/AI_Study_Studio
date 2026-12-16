import { chromium } from "@playwright/test";
const browser = await chromium.launch({ headless: false });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const errs = [];
page.on("pageerror", (e) => errs.push(String(e).slice(0, 120)));
await page.goto("http://localhost:5173/material/3/pdf", { waitUntil: "networkidle" });
await page.waitForSelector(".react-pdf__Page__canvas", { timeout: 30000 });
await page.waitForTimeout(800);
const d = await page.evaluate(() => {
  const q = (s) => document.querySelector(s);
  const btns = Array.from(document.querySelectorAll("button")).map((b) => b.textContent?.trim()).filter(Boolean);
  const side = q(".pdf-side");
  const foot = q(".pdf-side-foot");
  const body = q(".pdf-side-body");
  const reader = q(".pdf-reader");
  return {
    startBtns: btns.filter((t) => t?.includes("开始伴读")).length,
    backBtns: btns.filter((t) => t === "返回讲解" || t === "返回概览").length,
    foot: foot ? { h: Math.round(foot.getBoundingClientRect().height), bottom: Math.round(foot.getBoundingClientRect().bottom), visible: foot.getBoundingClientRect().bottom <= window.innerHeight } : null,
    sideH: Math.round(side?.getBoundingClientRect().height ?? 0),
    bodyH: Math.round(body?.getBoundingClientRect().height ?? 0),
    readerH: Math.round(reader?.getBoundingClientRect().height ?? 0),
    sideDisplay: side ? getComputedStyle(side).display : "",
    overflow: body ? getComputedStyle(body).overflowY : "",
    canvasW: Math.round(q(".react-pdf__Page__canvas")?.getBoundingClientRect().width ?? 0),
    scrollW: Math.round(q(".pdf-scroll")?.getBoundingClientRect().width ?? 0),
    footHTML: foot?.innerHTML.slice(0, 300) ?? "",
    counts: {
      sides: document.querySelectorAll(".pdf-side").length,
      readers: document.querySelectorAll(".pdf-reader").length,
      startBtnsAll: document.querySelectorAll(".pdf-start-btn").length,
    },
  };
  });
  console.log("[counts]", JSON.stringify(d.counts));
  console.log("[diag]", JSON.stringify({ ...d, counts: undefined }));
  console.log("[errs]", errs.length, errs.slice(0, 2));
await page.screenshot({ path: "debug-shots/diag-split-now.png", fullPage: false });
await browser.close();
