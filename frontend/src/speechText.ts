/**
 * 把 AI 回复的 Markdown/LaTeX 文本清洗成适合朗读的纯文本。
 *
 * 处理规则：
 * - 剥离代码围栏与行内代码（代码不适合朗读）；
 * - 剥离图片；链接保留文字部分；
 * - 独立公式 \[...\] 与行内公式 \(...\)：提取 LaTeX 内容并转为
 *   可读的说法（分数读作"几分之几"这类能转的转，不能转的丢符号）；
 * - 兼容 $...$ / $$...$$ 形式；
 * - 剥离 Markdown 标记：标题#、加粗**、斜体*、引用>、列表符、表格分隔；
 * - 压缩空白，保留标点停顿。
 */
export function cleanForSpeech(raw: string): string {
  let text = raw ?? "";

  // 代码块 → 略过提示（或直接删除，删除更自然）
  text = text.replace(/```[\s\S]*?```/g, " ");
  text = text.replace(/`([^`]*)`/g, "$1");

  // 图片删除，链接只留文字
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, " ");
  text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");

  // 独立公式 $$...$$ / \[...\]：整体转简单读法
  text = text.replace(/\$\$([\s\S]*?)\$\$/g, (_m, body) => latexToSpeech(body));
  text = text.replace(/\\\[([\s\S]*?)\\\]/g, (_m, body) => latexToSpeech(body));

  // 行内公式 $...$ / \(...\)
  text = text.replace(/\$([^$\n]+)\$/g, (_m, body) => latexToSpeech(body));
  text = text.replace(/\\\(([\s\S]*?)\\\)/g, (_m, body) => latexToSpeech(body));

  // 残余 LaTeX 命令：\triangle → 三角形 等常见符号映射
  text = text.replace(/\\triangle/g, " 三角形 ");
  text = text.replace(/\\cong/g, " 全等于 ");
  text = text.replace(/\\circ/g, " 度 ");
  text = text.replace(/\\times/g, " 乘 ");
  text = text.replace(/\\div/g, " 除以 ");
  text = text.replace(/\\pm/g, " 正负 ");
  text = text.replace(/\\neq/g, " 不等于 ");
  text = text.replace(/\\approx/g, " 约等于 ");
  text = text.replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, "$1分之$2");

  // 剥离 Markdown 标记
  text = text.replace(/^#{1,6}\s+/gm, ""); // 标题
  text = text.replace(/\*\*([^*]+)\*\*/g, "$1"); // 加粗
  text = text.replace(/\*([^*]+)\*/g, "$1"); // 斜体
  text = text.replace(/^>\s?/gm, ""); // 引用
  text = text.replace(/(?<![->=>])>(?![->=>])/g, " "); // 句中孤立 >（非箭头/比较符）
  text = text.replace(/^\s*[-*+]\s+/gm, ""); // 无序列表
  text = text.replace(/^\s*\d+[.、]\s+/gm, ""); // 有序列表
  text = text.replace(/\|/g, " "); // 表格分隔符

  // 清理残余反斜杠命令与花括号（LaTeX 残渣）
  text = text.replace(/\\[a-zA-Z]+/g, " ");
  text = text.replace(/[{}]/g, " ");

  // 压缩空白；标点后保留自然停顿感
  text = text.replace(/[ \t]+/g, " ");
  text = text.replace(/\n{2,}/g, "\n");
  text = text.replace(/ ?\n ?/g, "，");
  text = text.replace(/，+/g, "，");
  text = text.replace(/、，/g, "、");

  return text.trim();
}

/** 简单 LaTeX 片段转口语：能转分数/上标就转，其余去符号留数字字母。 */
function latexToSpeech(body: string): string {
  let s = ` ${body} `;
  // 常见命令
  s = s.replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, "$1分之$2");
  s = s.replace(/\\times/g, " 乘 ");
  s = s.replace(/\\div/g, " 除以 ");
  s = s.replace(/\\pm/g, " 正负 ");
  s = s.replace(/\\circ/g, " 度 ");
  s = s.replace(/\\triangle/g, " 三角形 ");
  s = s.replace(/\\cong/g, " 全等于 ");
  // 上标 ^{2} 或 ^2 → 的平方（常见指数口语化）
  s = s.replace(/\^\{?(\d)\}?/g, (_m, d) => SUPERSCRIPT_CN[Number(d)] ?? `的${d}次方`);
  // 字母与数字之间补"乘"太激进，仅去掉残余命令与括号
  s = s.replace(/\\[a-zA-Z]+/g, " ");
  s = s.replace(/[{}^_]/g, " ");
  return ` ${s.replace(/\s+/g, " ").trim()} `;
}

const SUPERSCRIPT_CN: Record<number, string> = {
  2: "的平方",
  3: "的立方",
  4: "的四次方",
};
