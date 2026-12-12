# custom-kit JD Clipper

Chrome Manifest V3 扩展。点击工具栏图标后，扩展读取当前标签页中的职位描述，供你核对、修改并保存到本机 custom-kit。

## 构建与安装

准备 Node.js 22（22.12 或更高的 22.x 版本）和 npm。从仓库根目录运行以下命令。

```powershell
cd apps/extension
npm install
npm run typecheck
npm run test
npm run build
```

1. 在 Chrome 打开 `chrome://extensions/`，开启「开发者模式」。
2. 点击「加载已解压的扩展程序」（Load unpacked），选择 **`apps/extension/dist`**。
3. 在工具栏固定 **custom-kit JD Clipper**。修改源码后重新运行 `npm run build`，再到扩展管理页点击「重新加载」。

## 剪藏职位

1. 按[仓库快速开始](../../README.md)初始化数据库并启动本地 API。默认地址为 `http://127.0.0.1:8000`，可访问 [健康检查](http://127.0.0.1:8000/api/v1/health) 确认服务可用。
2. 打开 Boss直聘、拉勾、猎聘、脉脉或 LinkedIn 的职位详情，展开完整正文后点击扩展图标。其他网站会尝试读取标题、公司元数据及主内容区。若页面还在加载或正文不足 10 个字符，请加载完整页面后重新打开扩展。
3. 弹窗默认使用简体中文，点击右上角的 **中文 / EN** 即可切换语言。核对职位名称、公司、岗位类别、标签与正文。将鼠标悬停在域名上可查看将要保存的来源网址。标签可用中文或英文逗号分隔。
4. 如需更换端口，修改 **本地 API**，移开焦点即可保存地址。点击 **剪藏到 custom-kit** 后，扩展向该地址的 `/api/v1/jds` 发送一次 POST 请求，成功后显示新建 JD 的 ID。

## 数据与权限

- 仅在打开弹窗时使用 `activeTab` 和 `scripting` 读取当前页面，无后台采集。提交前请检查正文和来源网址中的查询参数，尤其是使用通用提取规则时。
- `chrome.storage.local` 只保存界面语言和 API 地址。地址限于 `127.0.0.1` 或 `localhost`，不允许凭据、查询参数、片段或请求重定向。
- 清单仅授予本机 HTTP 主机权限。使用本机 HTTPS 时，服务需有受信任的证书，且允许来自该扩展的跨域请求。默认本地开发服务使用 HTTP。
