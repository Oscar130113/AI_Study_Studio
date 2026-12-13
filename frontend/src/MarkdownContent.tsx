import { memo, Suspense, lazy } from "react";

// react-markdown + katex 体积较大（含字体），拆到独立 chunk，首次渲染时才加载
const MarkdownHeavy = lazy(() => import("./MarkdownHeavy"));

/**
 * 统一的 Markdown 渲染器（对外接口）：支持 Markdown 文本 + LaTeX 数学公式。
 * - 行内公式：\( ... \) 或 $ ... $
 * - 独立公式：\[ ... \] 或 $$ ... $$
 * chunk 加载完成前先显示纯文本，加载后自动升级为富渲染。
 */
function MarkdownContentImpl({ text }: { text: string }) {
  return (
    <Suspense fallback={<>{text}</>}>
      <MarkdownHeavy text={text} />
    </Suspense>
  );
}

const MarkdownContent = memo(MarkdownContentImpl);
export default MarkdownContent;
