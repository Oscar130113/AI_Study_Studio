# AI_Study_Studio

> 把一本教材变成一位随时在线的 AI 老师——上传、解析、讲解、测评、复习，闭环在一个界面里完成。

## 简介

AI_Study_Studio 是一个 AI 驱动的个人学习系统。上传一份教材（TXT / Markdown / PDF / Word），
系统会自动把它拆成章节与知识点，构建成一棵可点击的知识树；点开任一知识点，AI 老师会用
口语化的方式为你讲解、陪你追问、出题检验，并把错题和复习计划串成完整的学习闭环。
所有学习痕迹还会同步生成为一份 Obsidian 双链笔记库，方便长期沉淀。

## 核心功能

### 📖 教材解析
支持 `.txt` / `.md` / `.pdf` / `.docx` 四种格式。PDF 用 `pdfplumber` 逐页提取，
Word 用 `python-docx` 读取段落与表格，纯文本自动尝试 UTF-8 / GBK 解码。
解析在后台线程执行，前端轮询状态，不阻塞界面。

### 🌳 知识树与导图
DeepSeek 把教材拆成「章节 → 知识点」的层级结构，每个节点都带一段摘要。
前端提供两种视图：可折叠的树形列表，以及基于 ECharts 的交互式导图（按层级配色，
点击节点同样可触发讲解）。导图按需加载，不拖慢首屏。

### 🗣️ AI 讲解
点击任意知识点，主画布切换为该知识点的讲解文档。AI 老师的语气经过调校，
像坐在旁边的真人老师一样用「我们来看看…」「你可以这样记…」带你过概念，
而不是输出一份报告式的提纲。支持多轮追问，上下文由前端携带、后端重建，服务本身无状态。
数学公式统一使用 LaTeX，前端经 KaTeX 渲染为排版公式。

### 📝 错题本
「测试我」会围绕当前知识点生成 3 道中学难度选择题，作答后服务端判分（答案从不发送到前端）。
答错的题自动进入错题本，保留完整题干快照，可随时按教材筛选、重做、查看解析。
错题卡片中你的错选标红、正确答案标绿，解析区平滑展开。

### 📅 学习计划
AI 结合知识树结构与错题分布，生成一份按天编排的复习任务表（复习知识点 / 重做错题 / 测评自检）。
逐项打卡，进度条实时反馈，打卡记录同步回写掌握度。

### 🔗 Obsidian 同步
解析完成时，系统会在 `vault/` 下生成一份 Obsidian 文件库：每个知识点一个 `.md` 文件，
带 YAML frontmatter（`mastery` 掌握度、`status` 状态）与 `[[双链]]` 关联。
讲解（+5）、测评（对 +5 / 错 −5）、打卡（+10）都会回写到对应文件，
`mastery` 自动钳位在 0–100 并按区间刷新 `status`（new / learning / reviewing / mastered），
正文末尾自动维护「学习日志」与「错题记录」小节。回写是 fail-soft 的——
文件库缺失或损坏只记日志，不影响主流程。

### 🎧 教材伴读（左右分屏）
点「教材伴读」进入分屏工作台：左侧 38% 是 AI 讲解对话流——逐段讲解、
当前段高亮、毛玻璃字幕条、暂停/语速/自动翻页控制；右侧 62% 是教材单页渲染。
edge-tts 真人音色（晓晓/云希/晓伊/云健，设置页可切换+试听）朗读 AI 讲解，
朗读到哪一句，右侧教材对应句子被淡黄荧光笔**整句**点亮——字符级 Range 定位、
同行矩形合并、随讲解时长从左到右平滑扫过（`mix-blend-mode: multiply`，不遮字）。
单页渲染 + 页码实时联动（按钮/键盘 ←→/直达），182 页教材也只在内存里保留 1 页 canvas。

### 🎨 三主题与设计系统
基于 CSS 变量的三套主题：**默认 Notion**（纸质中性）、**Editorial**（暖米+宋体标题+大圆角）、
**Glassmorphism**（半透明面+毛玻璃+光边），设置页切换、跨页面持久化；
侧栏/画布/卡片/PDF 背景/荧光笔颜色全部随主题适配。
设计系统遵循根目录 `DESIGN.md`（Notion 规范），并通过 hallmark sloplint 审计
（裸色值全 token 化、GPU-only 动画属性、全局 focus-visible、prefers-reduced-motion 降级）。

### 🧩 动效系统（可复用组件库）
`src/motion/` 提供 8 个克制风格的交互动效组件（纯 WAAPI+CSS，零新依赖）：
3D 倾斜光影面板（≤6° 高光跟随）、流体胶囊形变切换、FLIP 共享元素展开、
磁吸游标+滚动码表、阻尼弹性抽屉（橡皮筋 0.3）、AI 激活态弥散微光（12s conic）、
弹簧交错流入场（48ms stagger）、弹性微缩按压反馈（0.96→1.02→1）。
全部 transform/opacity 优先、参数可调、尊重 prefers-reduced-motion。

### 🧭 多路由
React Router v6（`createBrowserRouter` + 持久侧栏 Outlet 布局）：
`/` 首页 · `/chat` 全局对话 · `/material/:id` 概览导图 · `/material/:id/chapter/:title` 章网格 ·
`/material/:id/chat` AI 讲解 · `/material/:id/pdf` 教材伴读 · `/wrongbook` · `/plan` · `/settings`。
URL 是导航唯一真相——前进/后退/刷新天然保持状态，未知路由回首页。

## 界面截图

![首页](frontend/debug-shots/final-01-home.png)
![教材概览](frontend/debug-shots/final-02-overview.png)
![教材伴读分屏](frontend/debug-shots/final-04-companion.png)
![Editorial 主题](frontend/debug-shots/final-05-theme-editorial.png)
![Glassmorphism 主题](frontend/debug-shots/final-06-theme-glass.png)
![学习计划](frontend/debug-shots/final-08-plan.png)

## 技术栈

**后端**

| 技术 | 用途 |
|---|---|
| FastAPI | 纯 REST API，无服务端渲染 |
| SQLAlchemy 2.0 | ORM（`Mapped` / `mapped_column` 风格） |
| SQLite | 单文件数据库，零配置 |
| Pydantic v2 | 请求/响应校验 |
| httpx | 调用 DeepSeek API |
| pdfplumber / python-docx | PDF / Word 文本提取 |

**前端**

| 技术 | 用途 |
|---|---|
| React 18 + TypeScript | UI 框架 |
| Vite 6 | 开发服务器与构建 |
| pnpm | 包管理 |
| ECharts 6 | 知识导图（模块化引入 + 代码分割） |
| react-markdown + KaTeX | Markdown 与 LaTeX 公式渲染 |

**AI**

DeepSeek API —— 负责教材结构化、知识点讲解、题目生成、学习计划编排。

**设计风格**

界面遵循 Notion 风格的文档式布局：米色纸面、墨色文字、1px 细线分隔、
无阴影无动画，交互反馈只做背景色过渡，让界面退到看不见、只剩内容。

## 本地启动

### 环境要求

- Python 3.11+
- Node.js 18+
- pnpm 9+
- 一个 DeepSeek API Key（[获取地址](https://platform.deepseek.com/api_keys)）

### 1. 克隆并配置密钥

```bash
git clone <你的仓库地址>
cd AI_Study_Studio
```

密钥通过环境变量管理，**不会**出现在代码或仓库中：

```bash
cd backend
cp .env.example .env
```

编辑 `backend/.env`，填入你的密钥：

```dotenv
DEEPSEEK_API_KEY=sk-你的密钥
DEEPSEEK_MODEL=deepseek-chat
```

> `.env` 已在 `.gitignore` 中，不会被提交。也可以用系统环境变量覆盖
> （环境变量优先级高于 `.env`）。

### 2. 启动后端

```bash
cd backend

# 创建虚拟环境
python3 -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate

# 安装依赖
pip install -r requirements.txt

# 启动（默认 http://127.0.0.1:8000）
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

首次启动会自动创建 `app.db` 与所需数据表，无需手动迁移。
API 文档可在 http://127.0.0.1:8000/docs 查看。

### 3. 启动前端

另开一个终端：

```bash
cd frontend

pnpm install
pnpm dev
```

打开 http://localhost:5173 即可使用。Vite 已配置 `/api` 代理到后端 8000 端口，
无需额外设置跨域。

### 4. 开始使用

1. 点击左侧「新建 / 上传教材」，选择一份 `.txt` / `.md` / `.pdf` / `.docx` 文件
2. 等待解析完成（侧边栏教材名旁的状态点变绿）
3. 点击教材展开知识树，再点任一知识点 → 主画布显示 AI 讲解
4. 点「测试我」检验掌握程度，错题会自动进错题本
5. 到「学习计划」生成复习安排并逐项打卡

## 项目结构

```
AI_Study_Studio/
├── backend/
│   ├── app/
│   │   ├── main.py            # FastAPI 应用入口、路由挂载、CORS
│   │   ├── config.py          # 配置集中管理（含 .env 加载）
│   │   ├── database.py        # SQLAlchemy 引擎与会话
│   │   ├── models.py          # ORM 模型
│   │   ├── schemas.py         # Pydantic 请求/响应模型
│   │   ├── extractors.py      # TXT/MD/PDF/DOCX 文本提取
│   │   ├── deepseek_client.py # DeepSeek API 客户端
│   │   ├── parser.py          # 教材 → 知识树
│   │   ├── tutor.py           # 知识点讲解（多轮）
│   │   ├── quiz.py            # 出题、判分、错题记录
│   │   ├── plan.py            # 学习计划生成与打卡
│   │   ├── obsidian.py        # Obsidian 文件库生成与回写
│   │   └── routers/           # 各功能域的路由
│   ├── requirements.txt
│   └── .env.example           # 密钥配置模板
├── frontend/
│   ├── src/
│   │   ├── App.tsx            # 入口：MaterialsProvider + RouterProvider
│   │   ├── router.tsx         # React Router v6 路由表（持久侧栏布局）
│   │   ├── MaterialsContext.tsx # 教材全局状态（上传/轮询/刷新）
│   │   ├── motion/            # 8 个动效组件与参数库（WAAPI）
│   │   ├── pages/             # 路由页面组件（概览/章网格/讲解/伴读/对话）
│   │   ├── Sidebar.tsx        # 可折叠侧边栏（教材列表 + 知识树）
│   │   ├── TutorDoc.tsx       # AI 讲解文档视图
│   │   ├── QuizPanel.tsx      # 测评面板
│   │   ├── WrongBookPage.tsx  # 错题本
│   │   ├── PlanPage.tsx       # 学习计划
│   │   ├── KnowledgeTree.tsx  # 树形知识结构
│   │   ├── KnowledgeMap.tsx   # ECharts 导图（懒加载）
│   │   ├── MarkdownContent.tsx# Markdown + KaTeX 渲染
│   │   └── api.ts             # 全部后端通信集中于此
│   └── package.json
├── vault/                     # Obsidian 文件库（生成物，不提交）
└── .gitignore
```

## 设计说明

**设计系统流程**：项目通过四个设计 skill 完成视觉对齐——unslop（去 AI 味：emoji→lucide 图标、
无渐变无发光）、hallmark（sloplint 审计：104→2 FAIL，全部裸色值 token 化、GPU-only 动画）、
emilkowalski review-animations（十条标准：≤300ms、自定义曲线、频率适配）、
awesome-design-md（Notion DESIGN.md 作为规范锚点）。规则文档在 `docs/design-skills/`，
审计命令：`node .agents/skills/hallmark/scripts/sloplint.mjs frontend/src/App.css`。

**动效哲学**：一次只做一件事；transform/opacity 优先；UI ≤300ms；
高频操作（翻页）零动画；所有动效带 prefers-reduced-motion 降级。

**后端无状态**。讲解的多轮对话不存服务端会话，每次请求由前端携带完整历史，
后端据此重建上下文。这样后端可以随时水平扩展，也便于以后接移动端复用同一套接口。

**答案不出服务端**。测评题目生成时把答案存在服务端的 `QuizAttempt` 快照里，
下发给前端的题目不含答案字段；提交时按 `attempt_id` 从快照判分，避免前端作弊。

**文件库是掌握度的唯一真相**。`mastery` 只存在 `.md` 文件里，你在 Obsidian 里手动改过之后，
下次回写会基于你改过的值继续计算，不会被数据库里的旧值覆盖。

## License

MIT
