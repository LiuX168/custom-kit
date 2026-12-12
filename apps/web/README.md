# custom-kit Web 工作台

React 19、TypeScript、Vite 和 Tailwind CSS 构建的本地求职工作台。需要 Node.js 22.13+ 和 npm。

## 本地开发

先按[仓库说明](../../README.md)完成数据库迁移并启动 FastAPI。在 `apps/web` 下运行以下命令。

```powershell
npm install
npm run dev
```

打开 <http://localhost:5173>。开发服务器将 `/api` 代理到 `http://127.0.0.1:8000`。默认使用同源 `/api/v1`。如需更换后端，在 `apps/web/.env.local` 中设置 `VITE_API_BASE_URL=http://127.0.0.1:8000`，再重启开发服务器或重新构建。生产部署时也可用同源反向代理。

## 工作流与隐私

1. 在 JD Inbox 录入岗位，按类别查看技能权重。在 Privacy Firewall 配置并测试本地替换规则。
2. 在代码挖掘（`#discovery`）中添加 API 所在主机上的 1 至 10 个仓库目录，可按 Git 作者筛选并关联目标 JD。发送消息后可展开工具记录、核对命令、纠正贡献归属。编辑草稿并保存后，卡片会进入证据母库待审核。
3. 在 Evidence Vault 也可以直接扫描 Git 仓库或导入文本。核对脱敏结果、标题、技术栈和量化指标后再批准。选择 Local only 可排除该证据。
4. 在简历工作台（`#resumes`）展开「个人档案」，保存基本信息、工作经历和教育背景。新版本会复用已保存的档案，旧版本保持不变。生成时可以单独填写姓名或联系方式，留空的字段沿用档案值。
   选择目标岗位后，可先诊断匹配度，再生成简历。点击项目要点下的证据标签核对脱敏摘要和实测指标。选择「编辑简历」可修改当前版本的名称、目标职位、个人优势、技能和项目要点。若数字缺少证据支持，表单会保留修改，方便核对后重试。保存后可导出更新后的 HTML、Markdown 或 ATS PDF。PDF 需要后端可用的 Chrome、Chromium 或 Edge。
5. 在 Interview Studio 逐层练习追问。回答提纲和复盘笔记共同保存在 `answer_outline`。

**代码挖掘在发送消息时调用模型。** 默认的 `cloud_direct` 将原文交给云端模型，`cloud_redacted` 先脱敏工具输出。两种云端模式都会提供仓库路径、作者筛选条件和目标 JD 节选。敏感项目可选择 `local_only` 仅使用本地模型。测试可能执行仓库中的代码，自动批准默认关闭。取消接收结果不保证命令已停止。

其他工作流可按需开启模型调用，将脱敏 JD 或已批准的事实交给配置的推理模型。**原始文本和实时脱敏测试内容会发往指定的 API**，请仅使用可信的本地地址。前端环境变量会编入客户端，请勿放入密钥。

## 验证

```powershell
npm run typecheck
npm run test
npm run build
```

Vitest 和 Testing Library 使用 jsdom 与模拟的 `fetch`，测试无需运行后端。构建产物位于 `dist/`。
