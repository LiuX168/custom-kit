# AI Eval 质量评测套件

评测直接调用 API 的生产流水线，并固定使用进程内的 `MockLLMProvider`。无需数据库、模型密钥或网络请求。所有样本均为合成数据。

## 运行

从仓库根目录执行 `make setup` 和 `make eval`，或直接使用 Python 3.12 和 uv。

```sh
cd apps/api
uv sync --all-extras
uv run python ../../evals/run_evals.py
uv run python ../../evals/run_evals.py --json-out ../../data/eval-report.json
uv run pytest tests/test_evals.py tests/test_privacy.py
```

已在当前 Python 环境安装 API 依赖并将 `apps/api/src` 加入 `PYTHONPATH` 时，也可以在仓库根目录执行 `python evals/run_evals.py`。所有门槛通过时退出码为 `0`，任意一项失败时为 `1`。`--json-out` 的路径相对于执行命令的目录，报告包含总结果 `passed`，以及各行的名称、指标和失败项。

## 回归门槛

| 套件 | 样本 | 通过条件 |
| --- | --- | --- |
| 隐私防火墙 | `fixtures/sample_privacy_cases.json`、`fixtures/privacy_benign_cases.json` | 禁止片段和自定义别名脱敏率 100%，普通代码误报率 0% |
| 防幻觉 | `fixtures/anti_hallucination_cases.json` | 伪造引用、未审批引用、未获所引证据支持的数字或单位检出率 100%，真实描述误报率 0% |
| JD 与简历 | `fixtures/jd_resume_benchmark.json` | SDET、后端、全栈 AI 岗位的关键词覆盖率分别至少为 80%、80%、85%。每个岗位的简历要点溯源通过率须为 100%，每道面试题须有 3 至 5 层追问 |

基准先核对 JD 解析出的标准技能集合，再计算其中既被人岗诊断匹配、又实际出现在简历 Markdown 中的技能比例。简历和题库均不能为空。每个岗位的 `mock_tokens` 来自简历生成和面试题生成两次调用的审计记录，两次均需记录正数用量。该值用于观察输入输出规模，实际费用为零。
