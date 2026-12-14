# custom-kit 使用指南

## 1. 环境与快速开始

从[仓库根目录](../README.md)启动。首次试用可直接用默认模拟模型，无需创建 `.env`。

**Docker Compose** 运行 `docker compose up --build`，API 启动时自动迁移数据库。宿主机的 `data/custom_kit.db` 对应容器内 `/app/data/custom_kit.db`。默认未挂载代码仓库，也未安装 PDF 浏览器。要直接扫描宿主机项目，推荐本地开发方式。使用容器时需另行挂载目标仓库并填写容器内路径。

**本地开发** 需要 Git、Python 3.12+、uv、Node.js 22.13+ 和 npm。以下命令兼容 Windows PowerShell 5.1+。在 macOS/Linux 上，将 `Set-Location` 换成 `cd`，`npm.cmd` 换成 `npm`。

终端一启动 API，默认数据库为 `apps/api/data/custom_kit.db`，与 Compose 分开。

```powershell
Set-Location apps/api
uv sync --all-extras
uv run alembic upgrade head
uv run uvicorn custom_kit.main:app --reload --host 127.0.0.1 --port 8000
```

终端二从仓库根目录启动 Web。

```powershell
Set-Location apps/web
npm.cmd ci
npm.cmd run dev
```

打开[工作台](http://localhost:5173)，检查 [API 健康状态](http://127.0.0.1:8000/api/v1/health)。接口参数和返回值见 [Swagger UI](http://127.0.0.1:8000/docs)。

## 2. 模型与隐私配置

复制根目录的 [.env.example](../.env.example) 为 `.env`。仅填写需要的配置，密钥留在本机。修改后重启本地 API 或重新执行 `docker compose up --build`。

**默认模拟模式** 使用 `CK_LOCAL_LLM_PROVIDER=mock` 和 `CK_CLOUD_LLM_PROVIDER=mock`，适合试用流程和离线测试。

**本地 Ollama** 在本机启动 Ollama 并用 `ollama pull qwen2.5-coder:7b` 下载模型。配置本地敏感任务层。

```dotenv
CK_LOCAL_LLM_PROVIDER=openai_compatible
CK_LOCAL_LLM_BASE_URL=http://localhost:11434/v1
CK_LOCAL_LLM_MODEL=qwen2.5-coder:7b
CK_LOCAL_LLM_API_KEY=ollama
```

容器内的 `localhost` 指向容器自身。Docker Desktop 可使用 `http://host.docker.internal:11434/v1`，前提是服务可达。仅配置本地层时，云端推理层仍按自己的配置运行。

**云端双服务商** 可同时设置 `CK_DEEPSEEK_API_KEY` 和 `CK_OPENAI_API_KEY`，再选用以下默认值。

```dotenv
CK_CLOUD_LLM_PROVIDER=auto
CK_DEEPSEEK_BASE_URL=https://api.deepseek.com/v1
CK_DEEPSEEK_MODEL=deepseek-flash
CK_DEEPSEEK_REASONING_EFFORT=
CK_OPENAI_BASE_URL=https://api.openai.com/v1
CK_OPENAI_MODEL=gpt-5.4-mini
CK_OPENAI_API_MODE=responses
CK_OPENAI_REASONING_EFFORT=medium
```

- `CK_CLOUD_LLM_PROVIDER` 可选 `auto`、`deepseek`、`openai`、`openai_compatible` 或 `mock`。`auto` 按密钥依次选择 DeepSeek、OpenAI、通用兼容端点，无密钥时回退到模拟模式。
- 通用端点使用 `CK_CLOUD_LLM_BASE_URL`、`CK_CLOUD_LLM_API_KEY` 和 `CK_CLOUD_LLM_MODEL`。
- DeepSeek 使用 Chat Completions，推理强度可留空或选 `low`、`medium`、`high`。OpenAI 默认使用 `responses`（`/v1/responses`），仅支持聊天接口的代理改用 `chat_completions`。
- OpenAI 推理强度可留空或选 `none`、`minimal`、`low`、`medium`、`high`、`xhigh`，取决于模型。Web 可按请求切换服务商、模型和推理强度。

**严格模式** 默认 `CK_PRIVACY_STRICT_MODE=true`、`CK_PRIVACY_ALLOW_CLOUD_FOR_SENSITIVE=false`，阻止敏感层使用非本地端点，并拦截未标记为已批准的外部推理请求。Discovery 将选择云端模式视为本次会话的外发授权。创建会话前先确认模式，证据卡审批无法阻止此前的工具输出外发。

| Discovery 模式 | 数据范围 |
| --- | --- |
| `local_only` | 使用本地敏感层，适合闭源仓库。确认本地模型端点和严格模式配置。 |
| `cloud_redacted` | 本地规则处理用户输入和工具输出后交给云端推理层。仅适合允许脱敏外发的项目，规则可能漏检。 |
| `cloud_direct` | 新会话默认值。可直接发送原始代码片段与命令输出，仅用于允许公开或分享的仓库。 |

## 3. 核心工作流

### 隐私防火墙

为公司、客户和内部项目配置别名，用实际片段预览脱敏效果。
检查密钥、邮箱、内网地址和业务术语，补充规则后再导入资料。
人工复核标题、技术栈和指标，避免摘要之外的字段泄露信息。

### JD 收件箱与 Chrome Clipper

粘贴 JD，或按[扩展说明](../apps/extension/README.md)剪藏单条职位、批量拉取 Boss直聘当前页岗位。
批量模式默认筛除疑似外包和人力派遣岗位，去重后对新记录执行本地解析。核对城市、薪资和筛选结果。
按岗位或城市比较高频技能与七维工程能力矩阵，选择目标 JD。

### 代码发现与证据库

按作者扫描 Git 或导入文本，也可在 [Discovery](http://localhost:5173/#discovery) 中让 Agent 跨 1–10 个仓库查证贡献。
通过 SSE 实时查看只读工具调用。白名单命令默认逐条批准，测试会执行仓库代码，只在可信项目中运行。
把草稿转入证据库，核对事实与数字后选择 `approved_sanitized` 供简历引用，或选 `local_only` 仅在本地保留。

### Resume V3 简历工作室

维护本地候选人档案，选择 JD 和已批准证据。风格库支持内置指南及经校验和脱敏的 GitHub 或文本导入。
检查已满足、表述不足、术语错位和真实缺口，按需启用第二轮招聘官审稿。核验证据 ID 和每个数字的出处。
在线编辑后切换[主题与密度](../templates/README.md)，用沙箱 A4 预览检查版式，再导出 HTML、Markdown 或 PDF。

### 面试工作室

按简历版本生成问题，用 3–5 层追问练习如何解释决策、取舍和结果。
先查看本地 STAR 评分，按需将脱敏回答交给模型点评。
把复盘中新确认的事实转成证据卡，审核后用于下一版简历。

### 总览与审计

在总览检查服务状态、模型配置和最近的调用记录。对照任务、模型与用量确认实际路由。
排查异常时，可在 Swagger UI 查询 `/api/v1/system/audit-logs`。

## 4. CLI 速查

在已迁移数据库的 `apps/api` 目录运行。将尖括号占位符替换为实际路径、作者和记录 ID，审批前先核对扫描结果。

```powershell
uv run custom-kit doctor
uv run custom-kit privacy-preview "contact@example.org"
uv run custom-kit scan-git "<repo>" --author "<author>"
uv run custom-kit approve-evidence "<evidence-id>" --status approved_sanitized
uv run custom-kit tailor-resume --name "Backend" --jd-id "<jd-id>" --no-llm --out-html resume.html --out-pdf resume.pdf
```

仅本地保留时使用 `--status local_only`。未安装浏览器时省略 `--out-pdf resume.pdf`。

## 5. 离线评测与质量检查

在 `apps/api` 运行以下命令。[离线评测](../evals/README.md)使用合成样本和进程内模拟模型。

```powershell
uv run python ../../evals/run_evals.py
uv run ruff check .
uv run ruff format --check .
uv run mypy src tests
uv run pytest
```

在 `apps/web` 和 `apps/extension` 分别执行 `npm.cmd ci`、`npm.cmd run typecheck`、`npm.cmd run test`、`npm.cmd run build`。有 Make 时，在根目录依次运行 `make setup`、`make web-setup`、`make ext-setup`，之后用 `make check-all` 完整检查。

## 6. 常见问题

- **PowerShell 报错或没有 Make？** 5.1 不支持 `&&`，逐行执行命令。使用 `npm.cmd` 可避开脚本执行策略限制。
- **无法连接 API？** 检查健康地址和 8000 端口。Vite 默认代理 `/api`，扩展独立连接 `http://127.0.0.1:8000`。
- **PDF 导出失败？** 在 API 所在环境安装 Chrome、Chromium 或 Edge。自动检测失败时，在启动 API 的进程环境中设置 `CK_PDF_BROWSER_PATH` 为浏览器可执行文件路径。
- **为什么要重新审批？** 修改已批准卡片的摘要、标题、技术栈或指标后，状态回到 `pending_review`，需要复核。
- **严格模式下出现 403 或 422？** 403 先核查模型端点与证据审批。422 查看响应中的字段或业务校验错误，检查参数、引用和数字依据。
