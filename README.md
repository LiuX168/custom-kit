# custom-kit

[English](README.en.md) · [使用指南](docs/user-guide.md) · [架构](docs/architecture.md)

**本地优先、隐私优先的 AI 求职工作台，面向希望用真实工程成果说明能力的开发者。**

从一组职位描述（JD）找出高频要求，回到本地仓库查证个人贡献，再把同一组证据用于简历和模拟面试。
数据默认存入本机 SQLite，无需模型密钥即可试用。

## 核心能力

### JD 收件箱与 Chrome JD Clipper

- 剪藏单条职位或从 Boss直聘当前页批量拉取，提取城市和薪资。批量模式自动去重，默认过滤疑似外包和人力派遣岗位。
- 按岗位和城市查看技能频率与七维工程能力矩阵，确定哪些要求最值得准备。

### 多仓库代码发现 Agent

- 在 [Discovery](http://localhost:5173/#discovery) 中与 Python Agent 对话，跨 1–10 个本地仓库查找实现、测试和提交记录。
- 只读工具沙箱限制文件访问范围，SSE 实时显示工具调用。白名单测试命令默认逐条请求人工批准。
- 每个会话可选 `cloud_direct`、`cloud_redacted` 或 `local_only`。确认发现后，一键将草稿转入证据库待审。

### 证据库与三层隐私防线

1. 按作者扫描 Git 历史或导入文本，用本地规则和自定义别名脱敏。
2. 人工核对事实与指标，选择 `approved_sanitized` 或仅本地保留的 `local_only`。
3. 简历模型只接收已批准证据中的白名单字段，原始元数据和来源路径留在本机。

### Resume V3 简历工作室

- 复用本地候选人档案，针对 JD 改写项目经历。系统校验证据 ID 和数字出处，拦截缺乏依据的量化表述。
- 风格示例库提供内置指南，也可从文本或受限的 GitHub 链接提取写法。导入时会检查来源并脱敏。
- 按已满足、表述不足、术语错位、真实缺口四种状态检查匹配度，可启用第二轮招聘官审稿（Recruiter Reviewer）。
- 在线编辑并在沙箱内按 1:1 A4 布局预览。三款 ATS 友好单栏主题 `classic`、`latex`、`modern` 均支持 `standard` 和 `compact` 密度。
- 导出 HTML、Markdown 或文本可选取的 PDF。

### 面试工作室

围绕简历要点练习 3–5 层追问，按 STAR 结构评估模拟回答。将复盘中补充的事实转回证据库，供下次改写使用。

### 本地与云端模型路由

默认使用免密钥的 `mock`，本地任务可接入 Ollama。云端可同时配置 DeepSeek 和 OpenAI。
支持 OpenAI 2026 Responses API（`/v1/responses`），Web 端可按请求切换服务商、模型和支持的推理强度。

## 快速开始

克隆 [custom-kit](https://github.com/LiuX168/custom-kit) 后，从仓库根目录选择一种启动方式。

### Docker Compose

```sh
docker compose up --build
```

Compose 自动迁移数据库。默认未挂载宿主机代码仓库，扫描本地项目建议直接运行 API。

### 本地开发

准备 Git、Python 3.12+、uv、Node.js 22.13+ 和 npm。以下命令适用于 Windows PowerShell 5.1+。
macOS/Linux 将 `Set-Location` 换成 `cd`，`npm.cmd` 换成 `npm`。

在第一个终端启动 API。

```powershell
Set-Location apps/api
uv sync --all-extras
uv run alembic upgrade head
uv run uvicorn custom_kit.main:app --reload --host 127.0.0.1 --port 8000
```

在第二个终端从仓库根目录启动 Web。

```powershell
Set-Location apps/web
npm.cmd ci
npm.cmd run dev
```

打开 [工作台](http://localhost:5173) 或 [API 文档](http://127.0.0.1:8000/docs)。
命令行扫描、审批和导出示例见[使用指南](docs/user-guide.md#4-cli-速查)。

### Chrome 扩展（可选）

```powershell
Set-Location apps/extension
npm.cmd ci
npm.cmd run build
```

在 `chrome://extensions/` 开启开发者模式，加载已解压的 `apps/extension/dist`。

## 配置与隐私边界

如需真实模型，将根目录的 [.env.example](.env.example) 复制为 `.env`，填写所需配置后重启服务。请勿提交密钥。
默认严格模式限制敏感任务外发，简历证据另需人工批准。

**Discovery 单独选择外发范围。** 新会话默认 `cloud_direct`，使用云模型时可发送原始工具输出。
闭源项目优先选择 `local_only`。仅在允许脱敏外发时使用 `cloud_redacted`，规则可能漏掉业务信息。
详见[模型与隐私配置](docs/user-guide.md)。

## 离线评测与质量检查

从仓库根目录运行离线评测，使用合成数据和模拟模型检查脱敏、事实溯源、岗位覆盖与面试追问。

```sh
cd apps/api
uv run python ../../evals/run_evals.py
```

已安装三端依赖和 Make 时，在根目录执行 `make check-all`，覆盖 API 检查、评测、Web 和扩展测试及构建。
评测门槛与报告格式见[评测说明](evals/README.md)。

## 仓库结构与文档

| 目录 | 内容 |
| --- | --- |
| [apps/api](apps/api/pyproject.toml) | FastAPI、CLI、业务流水线和数据库迁移 |
| [apps/web](apps/web/README.md) | React 工作台与开发说明 |
| [apps/extension](apps/extension/README.md) | JD Clipper 安装与权限 |
| [templates](templates/README.md) | A4 模板与导出 |
| [evals](evals/README.md) | 离线评测与合成样本 |
| [docs](docs/user-guide.md) | 使用指南、[系统架构](docs/architecture.md)、[架构决策](docs/adr/0001-local-first-modular-monolith.md) |
