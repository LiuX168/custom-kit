# 系统架构说明

## 1. 分层原则（Clean Architecture）

后端引擎位于 `apps/api/src/custom_kit`，严格遵守单向依赖，避免业务逻辑与框架/数据库强耦合：

```text
routers/          # HTTP / SSE 协议适配层（参数校验、状态码映射，不写业务逻辑）
  ↓
services/         # 用例编排层（事务边界、权限/隐私策略检查、调用 Repo 与 Pipeline）
  ↓
pipelines/        # AI 与数据处理流水线（Git 扫描、隐私脱敏、JD 聚合、简历与题库生成）
  ↓
domain/           # 纯领域模型与接口契约（Pydantic 实体、异常、枚举，不依赖 ORM 或 FastAPI）
  ↑
repositories/     # 数据持久化抽象（封装 SQLAlchemy 查询，便于单测与切换数据库）
infrastructure/   # 外部基础设施实现（SQLite/SQLAlchemy、LLM Provider、本地文件/Git 工具）
core/             # 横切配置、日志与全局异常处理
```

## 2. 双层级模型路由（Hybrid LLM Routing）

系统通过 `LLMTaskTier` 将推理请求划分为两类，防止闭源原始信息误发至云端：

| 任务层级 (`LLMTaskTier`) | 适用场景 | 默认目标 |
| :--- | :--- | :--- |
| `LOCAL_SENSITIVE` | 闭源 Git 仓库摘要、内部文档初步抽离 | 本地模型（如 Ollama），严格模式下禁止自动降级到云端 |
| `CLOUD_REASONING` | 脱敏后的 JD 解析、岗位画像、简历润色、项目深挖面试题 | 云端推理模型（DeepSeek / Qwen / OpenAI 等兼容接口） |

## 3. 核心数据表（SQLite + Alembic）

- `job_descriptions`：采集的岗位描述、来源与结构化解析结果
- `evidence_items`：从 Git 仓库、文档与指标追问沉淀的个人经历证据卡片（含脱敏与审批状态）
- `privacy_rules`：用户自定义的企业/项目/术语脱敏替换规则
- `resume_versions`：面向不同岗位/方向的定制简历版本（每条 bullet 关联 `evidence_ids` 溯源）
- `interview_questions`：基于简历证据与 JD 缺口生成的定制面试题及追问链
- `llm_audit_logs`：每次模型调用的审计记录（任务层级、Provider、Token 消耗、脱敏状态）
