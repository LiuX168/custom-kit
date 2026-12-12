# 系统架构

custom-kit 采用[本地优先的模块化单体架构](adr/0001-local-first-modular-monolith.md)。[Web 工作台](../apps/web/README.md)通过同源 `/api/v1` 访问 FastAPI，开发时由 Vite 代理，Compose 中由 Nginx 转发到 `http://api:8000`。[Chrome 扩展](../apps/extension/README.md)在用户确认后直接向本地 API 提交 JD。[CLI](../apps/api/src/custom_kit/cli.py)直接调用后端服务，无需启动 HTTP 服务器。

## 后端与数据

[后端](../apps/api/src/custom_kit/)的 `routers/` 处理 HTTP 请求，`services/` 编排用例并执行审批检查，`domain/` 定义数据契约，`pipelines/` 处理输入与生成结果。`repositories/` 封装查询，`infrastructure/` 提供 SQLAlchemy 和模型适配器，`core/` 管理配置与异常。

Alembic 管理 SQLite 迁移。[数据表](../apps/api/src/custom_kit/infrastructure/db/tables.py)包括 `job_descriptions`、`evidence_items`、`privacy_rules`、`resume_versions`、`interview_questions` 和 `llm_audit_logs`。默认从 `apps/api` 启动时数据库位于 `apps/api/data/custom_kit.db`，Compose 则使用仓库根目录下的 `data/custom_kit.db`。

## API 与处理流程

[路由注册](../apps/api/src/custom_kit/routers/__init__.py)统一使用 `/api/v1` 前缀。下表列出代表性路径，完整契约见运行中 API 的 [/docs](http://127.0.0.1:8000/docs)。

| 路径（相对前缀） | 处理流程 |
| --- | --- |
| `/health`、`/system/status`、`/system/audit-logs` | 健康检查、数据库与模型配置状态、模型调用审计 |
| `/jds`、`/jds/{jd_id}/parse`、`/jds/profile` | `jd_analyzer.py` 提取岗位要求和技能，服务层聚合多份 JD 的技能权重 |
| `/privacy/rules`、`/privacy/preview` | `privacy.py` 结合内置规则与自定义词典预览脱敏结果 |
| `/evidence`、`/evidence/scan/git`、`/evidence/{evidence_id}/metric-prompts`、`/evidence/{evidence_id}/approval` | 导入文本或由 `git_scanner.py` 汇总 Git 贡献，补充指标后审核证据 |
| `/resumes/diagnose`、`/resumes/generate`、`/resumes/{resume_id}/export` | `resume_engine.py` 计算技能覆盖率、生成并校验简历，`pdf_renderer.py` 导出 HTML 或 PDF |
| `/interviews/generate`、`/interviews/{question_id}/practice`、`/interviews/{question_id}/retrospective` | `interview_engine.py` 生成问题、3 至 5 层追问及练习反馈。服务层将脱敏复盘写入 `answer_outline`，可同时创建待审核证据 |

## 隐私与溯源

[ADR-0002](adr/0002-three-layer-privacy-firewall.md) 的三层防线贯穿证据处理流程。

1. **本地提取**。Git CLI 在 API 或 CLI 所在机器上读取提交统计、目录与技术栈，可按作者筛选。浏览器提交的原始文本会到达 API，因此应使用可信的本地服务。
2. **脱敏与复核**。对密钥、个人信息及自定义别名进行替换。用户核对摘要、标题、技术栈和指标后批准。修改上述已批准内容会触发重新审核。
3. **字段白名单与模型路由**。[EvidenceRead.approved_facts()](../apps/api/src/custom_kit/domain/evidence.py) 拒绝非 `approved_sanitized` 卡片，仅返回 `id`、`title`、`sanitized_summary`、`tech_stack`、`metrics`，排除 `source_ref` 和 `raw_local_metadata`。两级模型默认均为 mock。默认严格策略阻止 `LOCAL_SENSITIVE` 请求发往非本地提供方。配置外部 `CLOUD_REASONING` 后，脱敏 JD 或已审核事实可用于推理。

简历要点通过 `evidence_ids` 引用证据，数字和单位须能在所引卡片中找到依据。生成面试题前重新检查证据审批状态和简历引用。

## 导出与评测

[pdf_renderer.py](../apps/api/src/custom_kit/pipelines/pdf_renderer.py) 将转义后的文本填入 [ATS 单栏模板](../templates/README.md)。导出 PDF 时优先使用进程环境中的 `CK_PDF_BROWSER_PATH`，否则查找本机 Chrome、Chromium 或 Edge。无头浏览器在隔离的临时用户目录中打印本地 HTML，结束后清理临时文件。默认 API 镜像不含浏览器。

[evals/run_evals.py](../evals/run_evals.py) 使用合成样本和进程内模拟模型调用生产流水线，检查隐私泄露与误报、证据引用和数字校验、岗位技能覆盖率及面试追问深度。详见[评测门槛](../evals/README.md)。
