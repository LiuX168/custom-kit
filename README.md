# custom-kit

> **面向工程师的本地优先、隐私安全、基于真实代码与文档证据的求职全链路 AI 工作台。**

`custom-kit` 致力于解决传统 AI 简历工具“脱离真实经历、空洞编造、只刷通用八股”的问题：

1. **多源 JD 采集与岗位画像**：结构化拆解单条 JD，并聚合多份目标岗位 JD 形成能力权重矩阵。
2. **本地资产扫描 + 三层隐私防线**：本地解析 Git 贡献归因与文档摘要，内置 Secret/PII/企业词典脱敏与外发门禁，默认不上传闭源业务代码。
3. **人岗诊断与防幻觉定制简历**：基于个人经历母库实现“一库多投”，每条简历描述均可溯源到真实证据，支持 Playwright 渲染 ATS 友好 PDF。
4. **代码级项目深挖面试题**：基于真实项目架构与 JD 缺口生成带 3~5 层追问链的个性化题库。
5. **AI Eval 质量评测套件**：内置脱敏防泄露、防幻觉与结构合规自动化回归测试。

---

## 仓库结构

```text
custom-kit/
├── apps/
│   ├── api/            # Python + FastAPI 核心引擎（Clean Architecture 分层）
│   ├── web/            # [Milestone 2] React + TypeScript + Vite 可视化工作台
│   └── extension/      # [Milestone 2] Chrome 插件（Manifest V3 JD 一键剪藏）
├── evals/              # AI Eval 评测数据集与安全/质量回归脚本
├── templates/          # Playwright HTML/CSS 简历 PDF 模板
├── docs/               # 架构设计与 ADR 决策记录
└── docker-compose.yml  # 本地一键部署编排
```

---

## 快速开始（Milestone 0 后端骨架）

### 前置依赖
- Python >= 3.12
- [uv](https://docs.astral.sh/uv/) >= 0.8

### 本地启动

```powershell
# 1. 复制环境变量配置（默认使用 mock 模型与本地 SQLite，零成本可跑通）
Copy-Item .env.example .env

# 2. 安装后端依赖并执行数据库迁移
cd apps/api
uv sync --all-extras
uv run alembic upgrade head

# 3. 启动开发服务
uv run uvicorn custom_kit.main:app --reload --port 8000
```

启动后访问：
- API 文档 (Swagger): `http://127.0.0.1:8000/docs`
- 健康检查: `http://127.0.0.1:8000/api/v1/health`
- 系统隐私与模型态势: `http://127.0.0.1:8000/api/v1/system/status`

### 运行 CLI 与质量检查

```powershell
cd apps/api
uv run custom-kit doctor
uv run ruff check .
uv run mypy src tests
uv run pytest
```

---

## 研发路线图

- [x] **Milestone 0**：Monorepo 骨架、FastAPI 清晰分层、SQLite + Alembic、双层级 LLM 路由、CI 与基础测试
- [ ] **Milestone 1（MVP 闭环）**：本地 Git 归因扫描、三层隐私脱敏引擎、交互式指标追问、人岗诊断与简历/面试题生成、Playwright PDF 导出
- [ ] **Milestone 2（完整工作台）**：React + TypeScript 可视化界面、Chrome 插件一键剪藏 JD、多 JD 聚合画像与一库多投
- [ ] **Milestone 3（开源发布）**：AI Eval 完整评测套件、多轮模拟面试、面试复盘回流、中英文文档与社区发布

## 架构文档

- [系统架构说明](docs/architecture.md)
- [ADR-0001：本地优先的模块化单体架构](docs/adr/0001-local-first-modular-monolith.md)
- [ADR-0002：面向闭源项目的三层隐私防线设计](docs/adr/0002-three-layer-privacy-firewall.md)
