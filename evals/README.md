# AI Eval 质量评测套件

本目录用于存放确定性安全断言与大模型质量回归评测集（结合测开质量保障思维打造）：

1. **脱敏防泄露评测**（`fixtures/sample_privacy_cases.json`）：验证密钥、内网域名、公司名、内部项目名 100% 被拦截替换。
2. **防幻觉与溯源评测**（Milestone 1 接入）：校验简历中每条 bullet 是否均有合法 `evidence_ids` 且未编造输入中不存在的数字或技术栈。
3. **Prompt 回归基准**（Milestone 3 接入）：量化对比不同模型 / Prompt 版本的 JD 关键词覆盖率、STAR 结构得分与 Token 成本。
