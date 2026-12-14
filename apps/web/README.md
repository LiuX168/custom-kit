# custom-kit Web

React、TypeScript 和 Vite 构建的中英文求职工作台。先按[使用指南](../../docs/user-guide.md)启动 API。

## 本地开发

准备 Node.js 22.13+ 和 npm。从仓库根目录运行，macOS/Linux 使用 `cd` 和 `npm`。

```powershell
Set-Location apps/web
npm.cmd ci
npm.cmd run dev
```

访问 [localhost:5173](http://localhost:5173)。Vite 将 `/api` 代理到 `http://127.0.0.1:8000`。可用 `VITE_API_BASE_URL` 指定 API 服务地址。模型密钥只配置在后端。

## 工作流与隐私

- 在 JD 收件箱比较技能与工程能力，按目标岗位整理证据。
- [Discovery](http://localhost:5173/#discovery) 实时展示多仓库工具轨迹和命令审批。默认 `cloud_direct` 可发送原文，闭源项目优先选 `local_only`。
- 用隐私规则预览脱敏结果，审批证据后在 Resume V3 编辑、预览并导出简历。
- 按简历练习面试并将复盘事实转回证据库。总览提供模型路由和用量审计。

## 验证与构建

在 `apps/web` 运行以下命令，构建输出到 `dist/`。

```powershell
npm.cmd run typecheck
npm.cmd run test
npm.cmd run build
```
