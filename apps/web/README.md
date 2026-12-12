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
2. 在 Evidence Vault 扫描 API 所在机器上的 Git 仓库或导入文本。核对脱敏结果、标题、技术栈和量化指标后再批准。选择 Local only 可排除该证据。
3. 在 Resume Studio 诊断匹配度、生成简历、查看每条描述的证据并导出。PDF 需要后端可用的 Chrome、Chromium 或 Edge。
4. 在 Interview Studio 逐层练习追问。回答提纲和复盘笔记共同保存在 `answer_outline`。

模型调用默认关闭。开启后，后端可将脱敏 JD 或已批准的事实交给配置的推理模型。**原始文本和实时脱敏测试内容会发往指定的 API**，请仅使用可信的本地地址。前端环境变量会编入客户端，请勿放入密钥。

## 验证

```powershell
npm run typecheck
npm run test
npm run build
```

Vitest 和 Testing Library 使用 jsdom 与模拟的 `fetch`，测试无需运行后端。构建产物位于 `dist/`。
