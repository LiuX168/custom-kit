# Chrome JD 剪藏插件（Milestone 2）

计划采用 **Chrome Extension Manifest V3 + TypeScript** 开发轻量级浏览器扩展。

核心能力：
- 在浏览器正常浏览招聘网站（Boss直聘、拉勾、猎聘、脉脉、LinkedIn 等）时，点击一键提取当前页面 JD DOM 内容；
- 将清洗后的 JD 元数据通过本地 HTTP 接口提交至 `http://127.0.0.1:8000/api/v1/jds`；
- 规避高频爬虫触发反爬与账号风控风险。
