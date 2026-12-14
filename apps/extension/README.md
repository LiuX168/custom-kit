# custom-kit JD Clipper

Chrome Manifest V3 扩展，将招聘网页上的职位保存到[本地 API](../../docs/user-guide.md)。

## 构建与加载

准备 Node.js 22.13+ 和 npm。从仓库根目录运行，macOS/Linux 使用 `cd` 和 `npm`。

```powershell
Set-Location apps/extension
npm.cmd ci
npm.cmd run typecheck
npm.cmd run test
npm.cmd run build
```

在 `chrome://extensions/` 开启开发者模式，加载已解压的 `apps/extension/dist`。
修改源码后重新构建并刷新扩展。默认 API 为 `http://127.0.0.1:8000`。

## 采集方式

- 单条剪藏优先读取选中文本，也能提取页面正文。保存前核对职位、公司、城市、薪资和来源网址。
- 登录 Boss直聘后可批量读取当前页已加载的岗位，默认剔除疑似外包与人力派遣职位，去重后保存并触发本地规则解析。
- 批量筛选可能误判。遇到登录或安全验证时拉取会暂停，需自行在原页面完成验证。

## 权限与隐私

`activeTab` 和 `scripting` 用于在打开弹窗时读取当前页面。批量详情通过当前标签页的同源会话获取，登录凭据不会提交给 API。
`storage` 仅保存语言和 API 地址。清单的 HTTP 主机权限限于 `127.0.0.1` 和 `localhost`。
单条剪藏保留来源网址，提交前检查查询参数是否包含敏感信息。
