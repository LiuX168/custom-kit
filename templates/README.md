# A4 简历模板

[ats_single_column.html](ats_single_column.html) 是三款 ATS 友好单栏主题共用的 HTML/CSS 模板。

- `classic` 使用蓝色分隔线和章节标记。
- `latex` 使用学术简历风格、括号技能标签和行内联系方式，无需安装 TeX。
- `modern` 使用深色页眉和浅蓝色职位标题。

密度独立于主题。`standard` 的上下、左右页边距分别为 13、15 mm，`compact` 缩至 10、13 mm，并收紧间距。

[pdf_renderer.py](../apps/api/src/custom_kit/pipelines/pdf_renderer.py) 转义文本、组装章节，注入主题类、密度类和页边距。
Web 沙箱预览与 HTML 导出共用渲染结果。PDF 由本机无头 Chrome、Chromium 或 Edge 打印生成。
浏览器路径配置见[使用指南](../docs/user-guide.md)。
