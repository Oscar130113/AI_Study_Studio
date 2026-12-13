import ReactMarkdown from "react-markdown";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";

/**
 * Markdown 富渲染的实际实现（重依赖在这里，被 MarkdownContent 懒加载）。
 * KaTeX 渲染失败时降级显示原始文本（throwOnError: false）。
 */
export default function MarkdownHeavy({ text }: { text: string }) {
  // 把 \(...\) / \[...\] 形式的 LaTeX 定界符转成 remark-math 认识的
  // $...$ / $$...$$。要求左右定界符成对出现才转换，避免误伤普通文本。
  const normalized = text
    .replace(/\\\(([\s\S]+?)\\\)/g, (_m, body) => `$${body}$`)
    .replace(/\\\[([\s\S]+?)\\\]/g, (_m, body) => `$$${body}$$`);

  return (
    <div className="md-body">
      <ReactMarkdown
        remarkPlugins={[remarkMath]}
        rehypePlugins={[[rehypeKatex, { throwOnError: false, strict: false }]]}
      >
        {normalized}
      </ReactMarkdown>
    </div>
  );
}
