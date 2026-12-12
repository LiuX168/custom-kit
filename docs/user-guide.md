# custom-kit 使用手册

第一次使用，建议先用默认配置跑通一轮。准备一段项目经历和一份目标职位描述（JD），审核一张证据卡，生成一份简历，再用它练习面试。全程无需模型密钥。

## 1. 环境准备与快速启动

在 [仓库根目录](../README.md) 选择一种启动方式。**本地开发**需要 Python 3.12+、uv、Git、Node.js 22.13+ 和 npm。API 与 Web 分别占用一个终端，保持两者运行。**Docker Compose** 可单独启动整套服务。

### Windows PowerShell 5.1 及以上

打开两个 PowerShell 窗口，起始目录都设为仓库根目录。逐行执行，遇到报错先处理再继续。Windows 示例用 `npm.cmd`，避免 PowerShell 的脚本执行策略拦截 `npm.ps1`。

终端一，安装 API 依赖、迁移数据库并启动服务。

```powershell
Set-Location .\apps\api
uv sync --all-extras
uv run alembic upgrade head
uv run uvicorn custom_kit.main:app --reload --host 127.0.0.1 --port 8000
```

终端二，启动 Web 工作台。

```powershell
Set-Location .\apps\web
npm.cmd ci
npm.cmd run dev -- --host 127.0.0.1
```

### macOS / Linux

终端一，从仓库根目录启动 API。

```sh
cd apps/api
uv sync --all-extras
uv run alembic upgrade head
uv run uvicorn custom_kit.main:app --reload --host 127.0.0.1 --port 8000
```

终端二，从仓库根目录启动 Web。

```sh
cd apps/web
npm ci
npm run dev -- --host 127.0.0.1
```

### Docker Compose

使用 Docker Compose 2.24+，在仓库根目录执行。Windows 和 macOS / Linux 命令相同。

```sh
docker compose up --build
```

API 启动前自动迁移，Web 通过 Nginx 访问 API。按 Ctrl+C 停止前台服务。需要扫描宿主机仓库时，在 [Compose 配置](../docker-compose.yml) 的 `services.api.volumes` 下追加只读挂载，例如 `- "D:/code/demo:/repos/demo:ro"`，重新启动后在工作台填写 `/repos/demo`。默认镜像不含浏览器，PDF 导出见第 7 节。

### 确认启动成功

- 打开 [Web 工作台](http://127.0.0.1:5173)，侧栏应显示「API 已连接」。
- 打开 [Swagger UI](http://127.0.0.1:8000/docs) 查看接口，或直接查看 [健康检查](http://127.0.0.1:8000/api/v1/health) 和 [系统状态](http://127.0.0.1:8000/api/v1/system/status)。
- 本地按上述命令启动时，SQLite 文件为 `apps/api/data/custom_kit.db`。Compose 使用根目录下的 `data/custom_kit.db`。两套默认数据相互独立，切换方式后先确认数据库位置。

## 2. 模型与隐私配置（`.env`）

默认使用 SQLite，两层模型均为 `mock`，模型调用费用为零。无需创建 `.env`。要改配置，将根目录的 [.env.example](../.env.example) 复制为同目录下的 `.env`，已有文件直接编辑。不要提交密钥。修改后重启 API，Compose 用户重新执行 `docker compose up --build`。

### 保留默认隐私策略

```dotenv
CK_DATABASE_URL=sqlite:///./data/custom_kit.db
CK_PRIVACY_STRICT_MODE=true
CK_PRIVACY_ALLOW_CLOUD_FOR_SENSITIVE=false
CK_LOCAL_LLM_PROVIDER=mock
CK_CLOUD_LLM_PROVIDER=mock
```

- `CK_PRIVACY_STRICT_MODE=true` 时，敏感任务默认只能走本地端点，远程推理请求也必须通过脱敏审批检查。`CK_PRIVACY_ALLOW_CLOUD_FOR_SENSITIVE=true` 会允许敏感层使用非本地端点。建议保留默认值。
- 严格模式仍允许把脱敏 JD、已放行的证据事实或脱敏后的面试回答交给配置的远程推理服务。若只想本机处理，请保留 mock 或将推理层也指向本地服务。
- **原文会到达 API**，包括实时测试输入。仅连接可信的 API。证据允许用于推理的字段为 ID、标题、脱敏摘要、技术栈和指标，排除来源路径和原始本地元数据。

### 使用本机 Ollama

先启动 Ollama，确保本机已有相应模型，例如执行 `ollama pull qwen2.5-coder:7b`。将以下配置写入根目录 `.env`，替换同名项。

```dotenv
CK_LOCAL_LLM_PROVIDER=openai_compatible
CK_LOCAL_LLM_BASE_URL=http://localhost:11434/v1
CK_LOCAL_LLM_API_KEY=ollama
CK_LOCAL_LLM_MODEL=qwen2.5-coder:7b

CK_CLOUD_LLM_PROVIDER=openai_compatible
CK_CLOUD_LLM_BASE_URL=http://localhost:11434/v1
CK_CLOUD_LLM_API_KEY=ollama
CK_CLOUD_LLM_MODEL=qwen2.5-coder:7b
```

Git 扫描和文档导入本身在本地处理。勾选「使用大语言模型」后，解析 JD、定制简历、生成面试题和模拟面试点评都走 `CK_CLOUD_LLM_*` 推理层，因此上例把两层都指向 Ollama。容器中的 `localhost` 指向容器自身。若 Docker 环境支持访问宿主机且 Ollama 允许该连接，可将两处地址改为 `http://host.docker.internal:11434/v1`。

### 使用云端推理

仅替换推理层配置，保留敏感层为 mock 或本地模型。以下为仓库示例，实际模型名以账号可用的模型为准。远程服务可能收费。

```dotenv
CK_CLOUD_LLM_PROVIDER=openai_compatible
CK_CLOUD_LLM_BASE_URL=https://api.deepseek.com/v1
CK_CLOUD_LLM_API_KEY=替换为自己的密钥
CK_CLOUD_LLM_MODEL=deepseek-chat
```

| 服务 | `CK_CLOUD_LLM_BASE_URL` | `CK_CLOUD_LLM_MODEL` 示例 |
| --- | --- | --- |
| DeepSeek | `https://api.deepseek.com/v1` | `deepseek-chat` |
| 通义千问 | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `qwen-plus` |
| OpenAI | `https://api.openai.com/v1` | `gpt-4o-mini` |

其他 OpenAI 兼容服务也使用 `openai_compatible`。适配器会自行追加 `/chat/completions`。重启后到「概览」核对服务商和模型，再用一份无敏感信息的 JD 试解析。

**PDF 路径单独设置。** 本地导出程序直接读取进程环境变量 `CK_PDF_BROWSER_PATH`。仅写入根目录 `.env` 无法为本地打印进程设置该变量，具体命令见第 7 节。

## 3. Web 工作台实战流程

首次打开默认为简体中文。点击侧栏左下角的「中文 / EN」切换语言，窄屏先展开导航。Web 与 Chrome 插件分别保存语言偏好。

### 第 1 步 · 隐私防火墙

1. 打开「隐私防火墙」→「本地脱敏词典」。在「匹配内容」填入虚构公司名 `示例科技`，「替换为」填入 `某科技公司`，点击「添加规则」。同样把项目代号 `Atlas-X` 替换为 `内部平台`。确认规则已「启用」。普通文本无需勾选「正则表达式」。
2. 在「实时脱敏测试」勾选「使用本地词典」，在「测试文本」输入 `示例科技 Atlas-X 联系人 alice@example.com`。查看「脱敏预览」，对照「原文」和「脱敏后」，确认公司名、代号和邮箱已替换。预览不会生成证据卡片。

### 第 2 步 · 证据母库

任选一种方式导入项目经历。仅本次导入需要的替换词可用「添加一次性别名」填写。

- **Git 仓库**。点击「扫描 Git」，在「仓库路径」填写 API 所在机器可读的目录，如 `D:\code\demo` 或 `/home/alice/demo`。团队项目建议在「按作者筛选（选填）」填写自己的 Git 姓名或邮箱，点击「扫描仓库」。结果汇总提交和项目结构，请核实个人贡献。
- **文档或旧简历**。点击「添加文档」，填写「证据标题」，在「来源类型」选择「Markdown 文档」或「已有简历」。填写「来源标识」（如 `review.md`）和「技术栈」，将文字粘贴到「文档或简历正文」，点击「导入证据」。

导入后按以下顺序审核。

1. 对照「原文」与「脱敏后」检查替换差异。Git 展示的是扫描摘要，文档展示的是导入文本。原文对照仅在本次审核时展示，关闭前先核对。
2. 点击「编辑并补充指标」，按「待补充的指标」中的追问填写实测结果。也可点「添加自定义指标」，例如「指标名称」填 `CI 耗时`，「实测值」填 `同一测试集从 18 分钟降至 9 分钟`。示例数字请换成实测值，无法确认的追问留空。点击「保存更改」。
3. 逐项核对标题、脱敏摘要、技术栈和指标。确认可用于推理后点击「审核放行」，状态变为「已脱敏放行」。不宜用于生成的卡片点击「仅本地保留」，也可用「退回待审」撤回决定。

编辑时仅摘要自动脱敏。修改已放行的事实后，卡片会退回「待审核」，需重新检查并放行。继续生成简历前，至少准备一张已放行卡片。

### 第 3 步 · JD 收件箱

1. 点击「添加 JD」，填写「职位名称」「公司」「岗位类别」「标签」和「职位描述」，正文至少 10 个字符，点击「保存 JD」。也可用第 4 节的插件剪藏。
2. 在「已保存的职位」中点击「解析 JD」。首次可先不勾选「使用大语言模型解析脱敏后的 JD」，查看「本地分析」。按识别结果核对「必备技能」「加分项」和「工作职责」。
3. 再录入并解析同类职位，按岗位类别筛选。宽屏直接看右侧矩阵，窄屏点击「查看技能矩阵」。「技能权重矩阵」显示每项技能在所选 JD 中出现的比例。例如 4 份中有 3 份提到 Python，频率为 75%。可优先整理高频技能对应的真实经历。

### 第 4 步 · 简历工作台

1. 在「目标岗位」选「职位描述」并指定「目标 JD」，或选「岗位类别」做同类职位诊断。点击「运行诊断」，在「岗位匹配诊断」查看匹配度、「已匹配技能」「技能缺口」和「改进建议」。缺少已有经历时，返回母库补证并放行，再运行诊断。
2. 在「定制简历」填写「版本名称」「候选人姓名」「联系方式」，按需勾选「使用大语言模型」，点击「生成简历」。换一份目标 JD 和版本名称再次生成，即可在「已保存的简历」中切换不同投递版本。
3. 选中版本，切到「查看证据来源」，逐条点击「证据」加 ID 的徽章。对照展开的卡片核实审批状态、项目事实、数值和单位。若事实已变更，修正证据并重新放行后再生成。
4. 点击「HTML 预览」检查单栏排版。用下载按钮「Markdown」保存文本，或「ATS PDF」保存投递文件。投递前再核对姓名、联系方式和目标岗位。

### 第 5 步 · 面试演练台

1. 从简历点击「用此版本练习面试」，或在「面试演练台」选择「简历版本」。设置「题目数量」（1 至 15，默认 5），点击「生成面试题」。
2. 在「题库」按「题目类别」筛选「项目深挖」「架构权衡」「JD 缺口」或「可靠性与测试」。每题有 3 至 5 层追问。自练时点「查看追问」，再点「下一层追问」。
3. 点击「模拟面试」，在「你的回答」里依次交代情境、任务、行动和结果。点「评估回答」，查看「得分」「STAR 覆盖情况」「回答亮点」和「待改进」，继续回答下一层。可勾选「使用大语言模型」获取额外点评。
4. 展开「回答提纲与复盘笔记」。若修改了「提纲与笔记」，先点「保存笔记」。填写「复盘笔记」，按需「添加自定义指标」，勾选「存入证据母库，等待审核」后点「保存复盘」。脱敏笔记和指标会追加到提纲，点击「审核新卡片」即可回母库复核。未勾选时只追加到提纲。

### 第 6 步 · 概览

点击「刷新」，在「证据审核」查看待审核数量，在「系统与隐私」确认数据库「正常」、显示「严格模式已开启」，并核对「本地模型」「云端模型」的实际路由。打开「大模型调用审计」，按「本地敏感处理」或「云端推理」筛选，核查任务、模型 / 服务商、脱敏审核、Token 用量和时间。仅执行本地规则处理时可能显示「暂无模型调用」。

## 4. Chrome 职位剪藏插件（JD Clipper）

在仓库根目录打开新的 Windows PowerShell 窗口。

```powershell
Set-Location .\apps\extension
npm.cmd ci
npm.cmd run build
```

macOS / Linux 在根目录依次执行 `cd apps/extension`、`npm ci`、`npm run build`。

1. 打开 `chrome://extensions/`，开启「开发者模式」，点击「加载已解压的扩展程序」，选择 **`apps/extension/dist`**。
2. 打开 Boss直聘、拉勾、猎聘、脉脉或 LinkedIn 的职位详情，展开全文后点击扩展图标。其他职位页使用通用提取规则，需特别检查是否混入导航或推荐职位。若未找到描述，等待加载完成后重新打开弹窗。
3. 点右上角「中文 / EN」切换语言。核对「职位名称」「公司」「岗位类别」「标签」和「职位描述原文」。标签用中文或英文逗号分隔，正文至少 10 个字符。悬停在域名上查看完整来源网址，检查查询参数是否含有敏感信息。
4. 「本地 API」默认是 `http://127.0.0.1:8000`，只支持 `127.0.0.1` 或 `localhost`。修改后移开焦点即可保存。无需填写 `/api/v1`，扩展会自动追加 `/api/v1/jds`。
5. 点击「剪藏到 custom-kit」，看到「已剪藏」及职位 ID 后，回到「JD 收件箱」刷新并解析。提交后未收到 ID 时先检查是否已入库，避免重复保存。权限和 HTTPS 限制见 [扩展说明](../apps/extension/README.md)。

## 5. CLI 命令行速查

CLI 直接访问数据库，无需运行 HTTP 服务。先完成第 1 节的本地迁移。以下 PowerShell 示例从仓库根目录开始，后续命令在同一窗口执行。将仓库路径和作者换成自己的信息。

```powershell
Set-Location .\apps\api
uv run custom-kit doctor
uv run custom-kit privacy-preview "Atlas-X alice@example.com"
uv run custom-kit scan-git "D:\code\demo" --author "Alice"
```

`doctor` 检查数据库、隐私策略和模型路由。`privacy-preview` 输出替换后的文本。`scan-git` 创建待审核卡片并输出 JSON，省略 `--author` 会取消作者筛选。请先核对标题、摘要、技术栈和指标，再输入扫描结果中的 `id` 放行。

```powershell
$evidenceId = Read-Host "输入已核对的证据 ID"
uv run custom-kit approve-evidence $evidenceId
```

如果决定仅本地保留，将上一条审批命令改为 `uv run custom-kit approve-evidence $evidenceId --status local_only`。

从插件保存结果或同一数据库的 [JD 列表](http://127.0.0.1:8000/api/v1/jds) 取目标职位的 `id`。下例保存一个版本并在当前目录导出两个文件，PDF 需要本机浏览器。

```powershell
$jdId = Read-Host "输入目标 JD 的 ID"
uv run custom-kit tailor-resume --name "后端开发-A" --jd-id $jdId --no-llm --out-html resume.html --out-pdf resume.pdf
```

`--name` 必填。省略 `--jd-id` 时汇总已保存职位的技能。`--no-llm` 跳过模型调用。两种输出参数可单独使用，均省略时终端会打印 Markdown。请使用新文件名，避免覆盖已有导出。

## 6. 离线 AI 评测与质量自检

### Windows PowerShell

从根目录执行。首次安装依赖可能需要联网，评测本身使用合成数据和进程内 mock，无需 API 服务、数据库或模型密钥。

```powershell
Push-Location .\apps\api
uv sync --all-extras
uv run python ../../evals/run_evals.py --json-out ../../data/eval-report.json
$LASTEXITCODE
Pop-Location
```

退出码 `0` 表示全部通过，`1` 表示存在失败项。打开根目录下的 `data/eval-report.json`，检查 `passed` 和各项 `failures`。若需完整质量检查，从根目录执行以下命令，逐项确认成功。

```powershell
Push-Location .\apps\api
uv sync --all-extras
uv run ruff check .
uv run ruff format --check .
uv run mypy src tests
uv run pytest
uv run python ../../evals/run_evals.py
Pop-Location

foreach ($app in 'web', 'extension') {
    Push-Location ".\apps\$app"
    npm.cmd ci
    npm.cmd run typecheck
    npm.cmd run test
    npm.cmd run build
    Pop-Location
}
```

### macOS / Linux / Git Bash（已安装 Make）

从根目录执行前两行即可单独评测。后两行安装前端和扩展依赖并运行完整检查，包含评测。

```sh
make setup
make eval
make web-setup ext-setup
make check-all
```

### 如何读懂五项评测结果

| 输出行 | 通过条件 |
| --- | --- |
| `privacy` | 禁止片段和自定义别名全部脱敏，普通代码误报率为 0%。 |
| `anti_hallucination` | 全部检出伪造引用、未放行引用、无依据的数字或单位，真实描述误报率为 0%。 |
| `jd_resume/sdet` | 测试开发岗位关键词覆盖率至少 80%。 |
| `jd_resume/backend` | 后端岗位关键词覆盖率至少 80%。 |
| `jd_resume/fullstack-ai` | 全栈 AI 岗位关键词覆盖率至少 85%。 |

后三项只计入诊断已匹配且在简历 Markdown 中出现的标准技能。还要求 JD 技能提取准确、诊断与简历匹配度一致、简历要点非空且全部可溯源、题库非空且每题有 3 至 5 层追问。简历和面试生成均须记录正数 mock Token 用量。详见 [评测说明](../evals/README.md)。

## 7. 常见问题排查（FAQ）

### PowerShell 报 `&&` 语法错误，或找不到 `make`

Windows PowerShell 5.1 不支持该命令连接符。请直接使用第 1、4、6 节的 PowerShell 代码块，逐行执行，无需安装 Make。若提示找不到 `npm.cmd` 或 `uv`，重新打开终端，用 `Get-Command npm.cmd, uv, git` 检查安装和 PATH。

### 工作台显示「API 不可用」

1. 直接打开 [系统状态](http://127.0.0.1:8000/api/v1/system/status)。若打不开，检查 API 终端报错、迁移是否成功以及 8000 端口是否被占用。Compose 用户在仓库根目录执行 `docker compose logs api`。
2. 若直连正常，检查 [工作台代理地址](http://127.0.0.1:5173/api/v1/system/status)。Vite 默认转发到 `http://127.0.0.1:8000`。若自定义过 `VITE_API_BASE_URL`，确认指向可信服务，修改后重启 Web。
3. 点击侧栏状态旁的「重新连接 API」图标。扩展的「本地 API」地址需在弹窗内单独核对。

### 导出 PDF 报 503 或找不到浏览器

在运行 API 或 CLI 的机器上安装 Chrome、Chromium 或 Edge。若未自动识别，在启动进程的同一终端指定浏览器可执行文件。Windows 示例在 `apps/api` 目录运行，先按 Ctrl+C 停止原服务，按实际安装位置修改路径。

```powershell
$env:CK_PDF_BROWSER_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
Test-Path -LiteralPath $env:CK_PDF_BROWSER_PATH -PathType Leaf
```

确认返回 `True` 后，在同一窗口重新执行第 1 节的 `uv run uvicorn` 命令或第 5 节的导出命令。macOS 可执行 `export CK_PDF_BROWSER_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"`，Linux 可执行 `export CK_PDF_BROWSER_PATH=/usr/bin/chromium`，均需核对实际路径后再启动。

默认 Compose 镜像无法使用宿主机浏览器路径。可打开「HTML 预览」，用浏览器打印并另存为 PDF。若本地仍报 503，确认该可执行文件能由运行 API 的用户启动并正常打印。

### 已放行的证据为什么又变成「待审核」？

审批针对当时的事实。修改标题、摘要、技术栈或指标后，旧审批不能覆盖新内容。到「证据母库」按「隐私状态」筛选「待审核」，复核后再次点击「审核放行」。若旧简历引用的数字已失效，请重新生成版本。

### 严格模式下为什么收到 403 或 422？

- **403** 表示违反隐私策略。检查敏感层是否指向非本地端点、远程推理请求是否通过脱敏审批，以及显式引用的卡片是否仍为「已脱敏放行」。优先修正路由或复核卡片，保留严格模式。
- **422** 表示输入或内容校验失败。自动选卡会跳过未放行卡片，若无可用卡片，请先审核放行至少一张。若基于旧简历生成面试题失败，核对引用是否存在、数字和单位是否仍有依据。其他情况按响应中的 `detail` 修正字段。

更多接口和数据流说明见 [系统架构](architecture.md)。
