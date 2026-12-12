# ATS 单栏简历模板

[ats_single_column.html](ats_single_column.html) 使用内联 CSS 和 A4 打印样式，按姓名、目标岗位、联系方式、摘要、技能和经历排列内容，无需外部资源。

[渲染器](../apps/api/src/custom_kit/pipelines/pdf_renderer.py) 使用 Python `string.Template` 一次性替换占位符。修改版式时保留 `$candidate_name`、`$target_title`、`$contact`、`$summary`、`$skills` 和 `$sections`。文本先做 HTML 转义，列表与分节标记由渲染器生成。Compose 将本目录只读挂载到 `/app/templates`。

HTML 导出无需浏览器。PDF 导出在 API 或 CLI 所在机器上调用无头 Chrome、Chromium 或 Edge，以隔离的临时用户目录打开本地 HTML 并打印，完成后删除临时文件。若未能自动找到浏览器，请在启动进程前将环境变量 `CK_PDF_BROWSER_PATH` 设为浏览器可执行文件的完整路径。默认 API 镜像不含浏览器。
