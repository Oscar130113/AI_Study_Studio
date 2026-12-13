"""健壮的 JSON 解析工具。

DeepSeek 在 JSON 模式下仍可能在字符串值里输出 LaTeX 记号 \\( \\) \\[ \\]，
这些是非法的 JSON 转义序列，json.loads 会直接报
"Invalid \\escape" 错误。本模块在标准解析失败时自动修复：
把字符串内部的非法转义 \\X 改写成 \\\\X 后重试。

难点：\\f、\\b、\\n 等在 JSON 里是合法转义，但作为 LaTeX 命令
（\\frac、\\begin、\\nabla……）时模型的本意是字面量反斜杠。
修复时结合启发式判断：JSON 合法转义 + 后续内容不像 JSON 控制字符
本意的，按 LaTeX 字面量处理。
"""
from __future__ import annotations

import json
from typing import Any

# JSON 合法的转义后缀字符
_VALID_ESCAPES = set('"\\/bfnrtu')

# 这些单字符 JSON 转义后，如果紧跟的字符像 LaTeX 命令的延续
# （字母），几乎可以肯定模型想表达的是字面量反斜杠（\frac、\begin...）
_LATEX_SUSPECTS = set("bfnrtv")


def _fix_invalid_escapes(raw: str) -> str:
    """把字符串值内部的非法转义 \\X 改写为 \\\\X。

    非法转义（\\(、\\[ 等）直接改写。对 \\f \\b \\n \\r \\t \\v 这类
    "双重身份"转义，结合上下文判断：后一字符是字母或另一个反斜杠，
    则几乎可以肯定是 LaTeX 命令（\\frac、\\begin、\\nabla），按字面量处理；
    否则保留 JSON 转义本义（真换行等）。

    已知取舍：\t 后跟 ASCII 字母（如 \times、\theta）按 LaTeX 处理，
    这会把极罕见的"字面 tab+字母"显示成 \\t——无害；反之 \times
    被吞成 "imes" 是内容损坏，所以宁可误伤 tab。
    """
    out: list[str] = []
    i = 0
    in_string = False
    n = len(raw)
    while i < n:
        ch = raw[i]
        if ch == '"' and (i == 0 or raw[i - 1] != "\\"):
            in_string = not in_string
            out.append(ch)
            i += 1
        elif in_string and ch == "\\" and i + 1 < n:
            nxt = raw[i + 1]
            if nxt in _VALID_ESCAPES:
                after = raw[i + 2] if i + 2 < n else ""
                if nxt in _LATEX_SUSPECTS and ((after.isascii() and after.isalpha()) or after == "\\"):
                    # \frac / \begin / \not 等 LaTeX 命令 → 字面量
                    out.append("\\\\")
                    out.append(nxt)
                else:
                    out.append(ch)
                    out.append(nxt)
            else:
                # 非法转义：补一个反斜杠，让它成为字面量 \X
                out.append("\\\\")
                out.append(nxt)
            i += 2
        else:
            out.append(ch)
            i += 1
    return "".join(out)


def safe_loads(raw: str, strict: bool = False) -> Any:
    """解析模型输出的 JSON，容错 LaTeX 反斜杠与输出截断。

    参数：
        strict: True 时只做直解 + 提取（不修转义、不补截断），
                对应设置里的"严格"模式；False 为"宽松"（完整四级管线）。

    解析管线（按严重程度递进）：
    1. 标准 json.loads；
    2. 提取首尾大括号之间的 JSON（去掉模型套话/代码块围栏）；
    3.（宽松）修复非法转义（LaTeX \\( \\frac 等）后重试；
    4.（宽松）截断修复：补齐未闭合的字符串/括号后重试——max_tokens
       截断时 "Unterminated string" 的救星，宁可拿到部分结果也不整体失败；
    5. 全部失败才抛 JSONDecodeError。
    """
    errors: list[str] = []

    # ---- 1. 原样直解 ----
    candidates = [raw.strip()]

    # ---- 2. 提取首 { 到尾 }（去废话/代码围栏）----
    extracted = _extract_json_block(raw.strip())
    if extracted and extracted != raw.strip():
        candidates.append(extracted)

    for candidate in candidates:
        try:
            return json.loads(candidate)
        except json.JSONDecodeError as exc:
            errors.append(f"直解失败: {exc}")

        if strict:
            continue  # 严格模式：只做 1、2 两级

        # ---- 3. 转义修复 ----
        try:
            return json.loads(_fix_invalid_escapes(candidate))
        except json.JSONDecodeError as exc:
            errors.append(f"转义修复后失败: {exc}")

        # ---- 4. 截断修复（先转义修复再补齐，顺序很重要）----
        try:
            return json.loads(_complete_truncated(_fix_invalid_escapes(candidate)))
        except json.JSONDecodeError as exc:
            errors.append(f"截断补齐后失败: {exc}")

    raise json.JSONDecodeError(
        "JSON 解析失败（已尝试直解/提取/转义修复/截断补齐）",
        raw,
        0,
    ) if errors else json.loads(raw)


def _extract_json_block(raw: str) -> str | None:
    """提取第一个 { 到最后一个 } 之间的内容，忽略前后废话/代码围栏。

    模型偶尔会输出 ```json ... ``` 围栏或解释文字；定位真正
    的 JSON 主体。无大括号时返回 None。
    """
    first = raw.find("{")
    if first < 0:
        return None
    last = raw.rfind("}")
    if last <= first:
        return None
    return raw[first : last + 1]


def _complete_truncated(fixed: str) -> str:
    """补齐被 max_tokens 截断的 JSON：闭合未闭合的字符串与括号。

    策略：逐字符扫描，跟踪栈状态（字符串内 / 括号栈）。
    扫描到末尾后：
    - 若处于字符串内：补一个收尾引号；
    - 若刚补完引号前是逗号/冒号：清掉悬空标点，必要时丢掉残缺的
     最后一个键值对；
    - 按栈逆序补齐所有右括号。

    注意：输入应已通过 _fix_invalid_escapes 处理（否则 \\ 会让
    字符串边界判定出错）。
    """
    stack: list[str] = []
    in_string = False
    i = 0
    n = len(fixed)
    while i < n:
        ch = fixed[i]
        if in_string:
            if ch == "\\":
                i += 2  # 跳过转义对
                continue
            if ch == '"':
                in_string = False
        elif ch == '"':
            in_string = True
        elif ch in "{[":
            stack.append(ch)
        elif ch in "}]":
            if stack:
                stack.pop()
        i += 1

    # 末尾悬空的 key（如 '"question": "未写完'）或值（'"answer": '）
    tail = fixed.rstrip()
    if in_string:
        # 补字符串收尾引号
        tail += '"'
    # 若以冒号结尾（有 key 无值），补 null；以逗号结尾（残缺键值对），去掉逗号
    stripped = tail.rstrip()
    if stripped.endswith(":"):
        tail = stripped + " null"
    elif stripped.endswith(","):
        tail = stripped[:-1]
    elif in_string:
        # 字符串补引号后可能仍缺值（形如 "key": "残文），补成完整字符串值即可
        pass

    for bracket in reversed(stack):
        tail += "}" if bracket == "{" else "]"
    return tail


def _has_swallowed_latex(raw: str) -> bool:
    """检测原文里是否有 \\f \\b 等后跟字母的 LaTeX 命令模式。

    例如 \\frac：JSON 解析不报错（\\f 是合法转义），但语义被破坏。
    """
    i = 0
    n = len(raw)
    while i < n - 2:
        if raw[i] == "\\" and raw[i + 1] in _LATEX_SUSPECTS:
            after = raw[i + 2]
            if after.isascii() and after.isalpha():
                return True
            # \t 后跟 { 也可疑（\text{...}），但真制表符极少后跟 {
            if raw[i + 1] == "t" and after == "{":
                return True
        i += 1
    return False
