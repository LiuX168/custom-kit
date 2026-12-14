# custom-kit 系统架构

React 工作台、Chrome 扩展通过 HTTP 访问 FastAPI。CLI 在同一 Python 进程内调用应用服务。
后端采用[本地优先的模块化单体](adr/0001-local-first-modular-monolith.md)，默认使用 SQLite，无需独立数据库服务。

## 后端分层

[API 源码](../apps/api/src/custom_kit/)按职责划分。

| 层 | 职责 |
| --- | --- |
| `routers` | HTTP 路由、请求与响应、Discovery 的 SSE 事件流 |
| `services` | 编排用例，检查审批状态，协调流水线与持久化 |
| `pipelines` | JD 分析、Git 扫描、脱敏、Agent 工具、简历渲染与面试生成 |
| `domain` | 领域模型、枚举与 Pydantic 数据契约 |
| `repositories` | 封装各领域的数据库查询与写入 |
| `infrastructure` | SQLAlchemy、数据库会话、模型适配器与路由 |
| `core` | 配置与应用异常 |

## 数据与接口

SQLAlchemy [表定义](../apps/api/src/custom_kit/infrastructure/db/tables.py)由 Alembic 管理迁移，包含以下九张业务表。

- 职位与项目事实用 `job_descriptions`、`evidence_items`、`discovery_sessions`。
- 隐私规则与调用审计用 `privacy_rules`、`llm_audit_logs`。
- 候选人、风格与版本用 `candidate_profiles`、`resume_exemplars`、`resume_versions`。
- 面试题用 `interview_questions`。

[路由注册](../apps/api/src/custom_kit/routers/__init__.py)统一使用 `/api/v1` 前缀。完整契约见本机 [Swagger UI](http://127.0.0.1:8000/docs)。

| 路径 | 功能 |
| --- | --- |
| `/system` | 运行状态、模型配置与审计。健康检查另在 `/health` |
| `/jds` | 职位入库、解析、技能与能力统计 |
| `/privacy` | 脱敏规则与预览 |
| `/evidence` | Git 扫描、文本导入、事实编辑与审批 |
| `/discovery` | 多仓库会话、工具事件、命令审批与草稿入库 |
| `/resumes` | 档案、风格示例、匹配诊断、改写、版本与导出 |
| `/interviews` | 题库、模拟评估与复盘 |

## 关键数据流

**模型路由** 将 `LOCAL_SENSITIVE` 交给本地层（如 Ollama），`CLOUD_REASONING` 交给云端推理层，默认两层均为 `mock`。
DeepSeek 使用 Chat Completions，OpenAI 默认使用 Responses API（`/v1/responses`）。请求可覆盖模型及支持的推理强度。
审计记录任务、层级、服务商、模型、审批标记和 token 用量。

**Discovery** 的 `repo_agent` 在 1–10 个仓库上调用 `repo_tools` 只读沙箱，SSE 推送工具轨迹。白名单测试命令默认暂停等待人工审批。
`local_only` 走本地层，`cloud_redacted` 先脱敏用户输入与工具结果，默认 `cloud_direct` 可向云端传递原文。
草稿入库后进入[证据审批流程](adr/0002-three-layer-privacy-firewall.md)，会话授权与证据审批相互独立。

**Resume V3** 以 JD、已批准事实和风格指南生成草稿，校验证据 ID 和数字依据，可追加第二轮招聘官审稿。
四态对齐区分已满足、表述不足、术语错位和缺口。本地档案在组装简历时合并。
[共享 A4 模板](../templates/README.md)提供 `classic`、`latex`、`modern` 三款主题，供预览、HTML 和 PDF 使用。
