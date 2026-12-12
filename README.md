中文 | [English](README.en.md)

# custom-kit

**[使用手册](docs/user-guide.md)** · Web 工作台和 Chrome 扩展默认使用简体中文，点击「中文 / EN」即可切换语言。

本地优先的工程师求职工作台。录入职位描述（JD），从 Git 贡献或文本整理项目证据，审核后即可对照岗位要求找出技能缺口、生成可溯源的简历并练习面试追问。

## 快速开始

在仓库根目录选择 Docker 或本地开发方式启动。默认使用 SQLite 和模拟模型，无需密钥。可参考 [.env.example](.env.example) 在根目录配置可选的 `.env`。

### Docker Compose

```sh
docker compose up --build
```

使用支持可选 `env_file` 的 Docker Compose（2.24+）。API 启动前自动迁移，数据库保存在 `./data/custom_kit.db`。Nginx 将 `/api/` 转发给 API。扫描宿主机仓库时需将其只读挂载到 `api` 并填写容器内路径。镜像未包含浏览器，可导出 HTML，或使用本地 API 导出 PDF。

### 本地开发

需要 Python 3.12+、uv、Git、Node.js 22.13+ 和 npm。打开两个终端，均从仓库根目录开始。以下命令适用于 Windows PowerShell 5.1+，逐行执行即可。macOS / Linux 将 `npm.cmd` 换成 `npm`。

终端一启动 API。

```powershell
cd apps/api
uv sync --all-extras
uv run alembic upgrade head
uv run uvicorn custom_kit.main:app --reload --host 127.0.0.1 --port 8000
```

终端二启动 Web。

```powershell
cd apps/web
npm.cmd ci
npm.cmd run dev -- --host 127.0.0.1
```

两种方式均可访问 [工作台](http://127.0.0.1:5173) · [Swagger UI](http://127.0.0.1:8000/docs) · [健康检查](http://127.0.0.1:8000/api/v1/health) · [系统状态](http://127.0.0.1:8000/api/v1/system/status)

### Chrome JD Clipper

另开终端，从仓库根目录构建。macOS / Linux 同样使用 `npm`。

```powershell
cd apps/extension
npm.cmd ci
npm.cmd run build
```

打开 `chrome://extensions/`，启用开发者模式，点击「加载已解压的扩展程序」并选择 `apps/extension/dist`。在职位页打开扩展，核对正文和来源网址后保存到本地 API。

### CLI

完成本地迁移后，在 `apps/api` 下运行。将仓库路径和作者替换为自己的信息。

```sh
uv run custom-kit doctor
uv run custom-kit privacy-preview "alice@example.com"
uv run custom-kit scan-git "/path/to/repo" --author "Alice"
```

核对扫描结果中的标题、摘要、技术栈和指标，确认可用后将 `EVIDENCE_ID` 换成返回的 `id`。

```sh
uv run custom-kit approve-evidence EVIDENCE_ID
uv run custom-kit tailor-resume --name "Backend" --no-llm --out-html resume.html
```

可追加 `--jd-id JD_ID` 指定目标岗位，或 `--out-pdf resume.pdf` 导出 PDF。需在 API 或 CLI 所在机器安装 Chrome、Chromium 或 Edge，必要时在进程环境中设置 `CK_PDF_BROWSER_PATH`。

## 隐私边界

原始输入和脱敏预览文本会发送到配置的 API，请只连接可信的本地服务。默认严格模式阻止敏感任务调用非本地模型。启用外部推理后，模型可能收到脱敏 JD 和已审核的证据字段。仅 `approved_sanitized` 卡片可用于简历和面试生成，证据字段白名单排除原始元数据和来源路径。

## 评测与质量检查

从仓库根目录运行离线评测，无需模型密钥。

```powershell
Push-Location apps/api
uv sync --all-extras
uv run python ../../evals/run_evals.py
Pop-Location
```

Windows PowerShell 完整检查见[使用手册第 6 节](docs/user-guide.md#6-离线-ai-评测与质量自检)。macOS / Linux / Git Bash 如已安装 Make，可在根目录执行 `make setup`、`make eval` 单独评测，或运行完整检查。

```sh
make setup web-setup ext-setup
make check-all
```

## 仓库结构

```text
custom-kit/
├── apps/
│   ├── api/         FastAPI · SQLite · Alembic · CLI
│   ├── web/         React 19 · TypeScript · Vite · Tailwind CSS
│   └── extension/   Chrome Manifest V3 JD Clipper
├── evals/           合成样本与离线评测
├── templates/       ATS 单栏简历模板
├── docs/            架构与决策记录
└── docker-compose.yml
```

[使用手册](docs/user-guide.md) · [Web](apps/web/README.md) · [JD Clipper](apps/extension/README.md) · [AI Evals](evals/README.md) · [模板](templates/README.md) · [架构](docs/architecture.md) · [ADR-0001](docs/adr/0001-local-first-modular-monolith.md) · [ADR-0002](docs/adr/0002-three-layer-privacy-firewall.md)

## 研发路线图

- [x] **Milestone 0** — FastAPI、SQLite 迁移、分级模型路由与 CI
- [x] **Milestone 1** — Git 归因、脱敏审批、人岗诊断、可溯源简历、HTML/PDF 导出与面试题
- [x] **Milestone 2** — Web 工作台、Chrome 剪藏、多 JD 技能矩阵与简历版本管理
- [x] **Milestone 3** — 离线评测、多轮模拟面试、复盘回流、双语文档与全栈 Compose
