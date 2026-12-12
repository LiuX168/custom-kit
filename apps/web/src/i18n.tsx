import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { InterviewCategory, Locale, OpenAIApiMode, ReasoningEffort, ResumeTemplateName, SkillAlignmentItem } from './api/types'

const storageKey = 'custom-kit-locale'
let sessionLocale: Locale | undefined

// The non-React API client also needs the current language, including when storage is blocked.
export function readLocale(): Locale {
  if (sessionLocale) return sessionLocale
  try {
    return localStorage.getItem(storageKey) === 'en' ? 'en' : 'zh'
  } catch {
    return 'zh'
  }
}

export function localeTag(locale: Locale) {
  return locale === 'zh' ? 'zh-CN' : 'en-US'
}

function label(labels: Record<string, string>, key: string, fallback = key) {
  return Object.hasOwn(labels, key) ? labels[key] : fallback
}

function dictionary(zh: boolean) {
  const msg = (chinese: string, english: string) => zh ? chinese : english
  const roles = {
    sdet: '测试开发', backend: '后端开发', frontend: '前端开发',
    fullstack: '全栈开发', ai_engineer: 'AI 工程师',
  }
  const exemplarRoles = {
    ai_engineer: msg(roles.ai_engineer, 'AI engineer'), sdet: msg(roles.sdet, 'SDET'),
    backend: msg(roles.backend, 'Backend developer'), fullstack: msg(roles.fullstack, 'Full-stack developer'),
  }
  function roleLabel(key: string, choices: string[]) {
    const name = label(roles, key)
    return name !== key && choices.includes(name) ? `${name} (${key})` : name
  }
  const role = (key: string, choices: string[] = []) => zh ? roleLabel(key, choices) : key
  function roleKey(input: string, choices: string[]) {
    // Prefer an existing user-defined category when its name matches a translated label.
    if (choices.includes(input)) return input
    return choices.find(key => roleLabel(key, choices) === input) ?? input
  }
  const metrics = {
    latency: '请求延迟', ci_duration: 'CI 耗时', test_coverage: '测试覆盖率',
    scale: '业务规模', efficiency: '效率收益', defect_escape_rate: '缺陷逃逸率',
  }
  const tasks = {
    jd_parse: '解析 JD', resume_tailor: '定制简历', interview_generate: '生成面试题',
    interview_practice: '模拟面试点评', repo_discovery_agent: '代码挖掘',
  }
  const findings = {
    secret: '密钥或凭据', internal_url: '内部地址', email: '电子邮箱',
    ip: '内网 IP', custom: '自定义规则', placeholder: '脱敏占位符',
  }
  const knownErrors = {
    'Approve at least one evidence card first.': '请先在证据母库中审核放行至少一张卡片。',
    'A rule with this pattern already exists.': '已存在匹配内容相同的规则。',
    'Provide an existing local repository directory.': '请填写有效的本地仓库目录。',
    'Provide at least one existing local repository directory.': '请填写至少一个有效的本地仓库目录。',
    'No pending command approval in this session.': '当前会话没有待批准的命令。',
    'Cannot read the specified local Git repository.': '无法读取指定的本地 Git 仓库。',
    'Metric names must be distinct after redaction.': '脱敏后的指标名称不能重复。',
    'Install Chrome, Chromium or Edge, or set CK_PDF_BROWSER_PATH.': '请安装 Chrome、Chromium 或 Edge，或设置 CK_PDF_BROWSER_PATH。',
    'The local browser could not print the resume.': '本地浏览器无法打印简历。',
    'The local browser did not produce a valid PDF.': '本地浏览器未生成有效的 PDF 文件。',
    'Conflicting edits to project and section bullets.': '项目要点与旧版简历中的修改有冲突，请刷新后重试。',
    'Add or remove bullets in their respective projects.': '请在对应的项目中增删要点。',
  }
  const categories = {
    project_deep_dive: msg('项目深挖', 'Project deep dive'),
    architecture_tradeoff: msg('架构权衡', 'Architecture trade-offs'),
    jd_gap: msg('JD 缺口', 'JD gaps'),
    reliability_testing: msg('可靠性与测试', 'Reliability & testing'),
  } satisfies Record<InterviewCategory, string>

  return {
    nav: {
      workspace: msg('工作区', 'Workspace'), preparation: msg('求职准备', 'Preparation'),
      system: msg('系统', 'System'), overview: msg('概览', 'Overview'),
      jobs: msg('JD 收件箱', 'JD Inbox'), discovery: msg('代码挖掘', 'Code Discovery'),
      evidence: msg('证据母库', 'Evidence Vault'),
      resumes: msg('简历工作台', 'Resume Studio'), interviews: msg('面试演练台', 'Interview Studio'),
      privacy: msg('隐私防火墙', 'Privacy Firewall'), skip: msg('跳到正文', 'Skip to content'),
      menu: msg('展开或收起导航', 'Toggle navigation'), main: msg('主导航', 'Main'),
      dismiss: msg('关闭菜单', 'Dismiss menu'), connected: msg('API 已连接', 'API connected'),
      unavailable: msg('API 不可用', 'API unavailable'), connecting: msg('连接中…', 'Connecting…'),
      retry: msg('重新连接 API', 'Retry API connection'),
      switchLanguage: msg('切换至英文', 'Switch to Chinese'),
      environment: {
        development: msg('开发环境', 'development'), test: msg('测试环境', 'test'),
        production: msg('生产环境', 'production'),
      },
    },
    common: {
      retry: msg('重试', 'Retry'), loading: msg('加载中…', 'Loading…'), close: msg('关闭', 'Close'),
      delete: msg('删除', 'Delete'), confirmDelete: msg('确认删除', 'Confirm delete'),
      cancel: msg('取消', 'Cancel'), save: msg('保存更改', 'Save changes'), saving: msg('保存中…', 'Saving…'),
      generating: msg('生成中…', 'Generating…'), useLLM: msg('使用大语言模型', 'Use LLM'),
      modelProvider: msg('推理模型', 'Model provider'),
      defaultProvider: msg('默认配置', 'Default'),
      modelName: msg('模型版本', 'Model'),
      customModel: msg('自定义模型…', 'Custom model…'),
      customModelName: msg('自定义模型名称', 'Custom model name'),
      commitModel: msg('按 Enter 保存', 'Press Enter to save'),
      modelDefault: (value?: string | null) => msg('默认', 'Default') + (value ? ` (${value})` : ''),
      reasoningEffort: msg('推理强度', 'Reasoning effort'),
      efforts: {
        none: msg('关闭', 'None'), minimal: msg('极简', 'Minimal'), low: msg('低', 'Low'),
        medium: msg('中', 'Medium'), high: msg('高', 'High'), xhigh: msg('极高', 'Extra high'),
      } satisfies Record<ReasoningEffort, string>,
      apiMode: {
        responses: 'Responses API', chat_completions: 'Chat Completions', mock: msg('模拟', 'Mock'),
      } satisfies Record<OpenAIApiMode | 'mock', string>,
      configured: msg('已配置', 'Ready'),
      notConfigured: msg('未填 Key', 'Key missing'),
      allCategories: msg('全部类别', 'All categories'), roleCategory: msg('岗位类别', 'Role category'),
      role, roleKey, company: (name: string) => zh && name === 'Unknown' ? '未填写公司' : name,
      jobDescription: msg('职位描述', 'Job description'), addJD: msg('添加 JD', 'Add JD'),
      evidenceCards: msg('证据卡片', 'Evidence cards'), replacement: msg('替换为', 'Replacement'),
      approved: msg('已放行', 'Approved'),
      match: (n: number) => msg(`匹配度 ${n}%`, `${n}% match`),
    },
    approval: {
      pending_review: msg('待审核', 'Pending review'),
      approved_sanitized: msg('已脱敏放行', 'Approved sanitized'),
      local_only: msg('仅本地', 'Local only'),
    },
    errors: {
      unexpected: msg('操作失败，请重试。', 'Something went wrong. Please retry.'),
      offline: msg('无法连接到 API。请确认 custom-kit 已启动后重试。', 'Cannot reach the API. Check that custom-kit is running and retry.'),
      json: msg('未收到有效的 JSON 响应，请检查 API 地址。', 'Expected JSON from custom-kit. Check the API address.'),
      stream: msg('连接中断，未收到完整的挖掘结果。请检查会话后重试。', 'The stream ended early. Check the session before retrying.'),
      http: (status: number) => msg(`API 请求失败（HTTP ${status}）。`, `The API request failed (HTTP ${status}).`),
      detail: (text: string, code?: string) => {
        if (!zh) return text
        if (code === 'PRIVACY_POLICY_VIOLATION') return '隐私策略已拦截此操作，请检查关联证据是否均已审核放行。'
        if (code === 'RESOURCE_NOT_FOUND') return '找不到对应的记录，请刷新后重试。'
        if (code === 'LLM_PROVIDER_ERROR') return '模型调用失败，请检查服务配置或改用本地处理。'
        if (text.startsWith('Repository directory does not exist: ')) return '仓库目录不存在，请检查 API 所在主机上的路径。'
        if (text.startsWith('Invalid privacy rule regex:')) return '脱敏规则的正则表达式无效，请检查语法。'
        if (text.includes('unsupported number') || /, bullet \d+: /.test(text)) {
          return text.replaceAll('Summary: ', '个人优势中')
            .replace(/, bullet (\d+): /g, '的第 $1 条要点中')
            .replace(/unsupported number '([^']+)'\./g, '的数字「$1」缺少关联证据支持。')
            .replaceAll('empty text.', '缺少要点内容。')
            .replaceAll('missing evidence IDs.', '缺少关联证据。')
            .replace(/unknown or unapproved evidence '([^']+)'\./g, '的证据「$1」不存在或尚未放行。')
        }
        if (/^Evidence '.+' not found\.$/.test(text)) return '找不到关联证据，请检查证据卡片。'
        return label(knownErrors, text)
      },
      pair: msg('请填写每一行的名称和值。', 'Enter both a name and a value for each row.'),
      unique: msg('每一行的名称不能重复。', 'Enter a unique name for each row.'),
      duplicate: (key: string) => msg(`「${key}」只能填写一个值。`, `Enter only one value for ${key}.`),
      notes: msg('请填写复盘笔记。', 'Enter retrospective notes.'),
    },
    overview: {
      description: msg('查看工作区概况、隐私设置和最近的模型调用。', 'Your workspace, privacy settings and recent model activity.'),
      refresh: msg('刷新', 'Refresh'),
      counts: {
        jobs: msg('职位描述', 'Job descriptions'), evidence: msg('证据卡片', 'Evidence cards'),
        resumes: msg('简历版本', 'Resume versions'), interviews: msg('面试题', 'Interview questions'),
      },
      review: msg('证据审核', 'Evidence review'), openVault: msg('打开母库', 'Open vault'),
      discover: msg('从代码挖掘证据', 'Find evidence in code'),
      total: msg('卡片总数', 'Total cards'), pending: msg('查看待审核卡片', 'Review pending cards'),
      approvedOnly: msg('岗位诊断和简历生成仅使用已放行的卡片。', 'Only approved cards are used for diagnosis and resumes.'),
      system: msg('系统与隐私', 'System & privacy'),
      strictOn: msg('严格模式已开启', 'Strict mode on'), strictOff: msg('严格模式已关闭', 'Strict mode off'),
      database: msg('数据库', 'Database'), healthy: msg('正常', 'Healthy'), unavailable: msg('不可用', 'Unavailable'),
      sensitive: msg('敏感数据', 'Sensitive data'), cloudAllowed: msg('允许发送到云端', 'Cloud allowed'),
      unrestricted: msg('未强制在本地处理', 'Locality not enforced'),
      localTier: msg('本地模型', 'Local tier'), cloudTier: msg('云端模型', 'Cloud tier'),
      local: msg('本地', 'Local'), remote: msg('远程', 'Remote'),
      waiting: msg('正在等待 API 返回数据库状态和模型路由信息。', 'Waiting for the API to report database health and model routing.'),
      audit: msg('大模型调用审计', 'LLM audit log'), filterTier: msg('按处理层级筛选', 'Filter audit tier'),
      allTiers: msg('全部层级', 'All tiers'), localSensitive: msg('本地敏感处理', 'Local sensitive'),
      cloudReasoning: msg('云端推理', 'Cloud reasoning'), recent: msg('最近的模型调用', 'Recent model calls'),
      task: msg('任务', 'Task'), tier: msg('处理层级', 'Tier'), modelProvider: msg('模型 / 服务商', 'Model / provider'),
      model: msg('模型', 'Model'), approval: msg('脱敏审核', 'Sanitized approval'), no: msg('未放行', 'No'),
      tokens: msg('Token 用量', 'Tokens'), time: msg('时间', 'Time'),
      taskName: (key: string) => zh ? label(tasks, key, key.replaceAll('_', ' ')) : key.replaceAll('_', ' '),
      usage: (input: number, output: number) => msg(`输入 ${input} · 输出 ${output}`, `${input} input · ${output} output`),
      noCalls: msg('暂无模型调用', 'No model calls yet'), noTier: msg('该层级暂无调用', 'No calls for this tier'),
      empty: msg('调用模型后，这里会显示处理层级和 Token 用量。', 'Recent model calls appear here with their routing and token counts.'),
    },
    jobs: {
      description: msg('按岗位和城市比较招聘需求，了解高频技能与核心能力。', 'Compare skills and engineering capabilities by role and city.'),
      add: msg('添加职位描述', 'Add a job description'), title: msg('职位名称', 'Job title'),
      titleHint: msg('后端工程师', 'Backend Engineer'), company: msg('公司', 'Company'),
      companyHint: msg('招聘公司', 'Hiring company'), tags: msg('标签', 'Tags'),
      tagHint: msg('Python、自动化测试、CI/CD', 'Python, testing, CI/CD'),
      location: msg('城市', 'City'), locationHint: msg('如深圳（选填）', 'Shenzhen (optional)'),
      salary: msg('薪资', 'Salary range'), salaryHint: msg('如 20-40K·15薪（选填）', '20-40K (optional)'),
      paste: msg('粘贴职位描述、工作职责和任职要求…', 'Paste the job description, responsibilities and requirements…'),
      save: msg('保存 JD', 'Save JD'), filter: msg('筛选岗位类别', 'Filter role category'),
      filterCity: msg('城市筛选', 'Filter city'), allCities: msg('全部城市', 'All cities'),
      llm: msg('使用大语言模型解析脱敏后的 JD', 'Use LLM to parse redacted JDs'),
      batch: msg('批量分析', 'Batch analyze'), analyzing: msg('分析中…', 'Analyzing…'),
      analyzed: (n: number) => msg(`已完成 ${n} 份 JD 分析`, `Analyzed ${n} JD${n === 1 ? '' : 's'}`),
      saved: msg('已保存的职位', 'Saved jobs'), viewMatrix: msg('查看岗位分析', 'View analysis'),
      capabilities: msg('核心能力维度', 'Core engineering capabilities'),
      noCapabilities: msg('暂无可识别的能力维度。', 'No engineering capabilities identified yet.'),
      matrix: msg('核心技能权重矩阵', 'Core skill weight matrix'), noSkills: msg('暂无可比较的技能', 'No skills to compare'),
      moreSkills: (n: number) => msg(`其余 ${n} 项技能`, `${n} more skill${n === 1 ? '' : 's'}`),
      cities: msg('城市分布', 'City distribution'), salaries: msg('薪资区间', 'Salary ranges'),
      matrixHint: msg('添加含技能要求或标签的职位描述，即可查看各项技能的出现频率。', 'Add job descriptions with skill requirements or tags to see their frequency.'),
      frequency: (n: number) => zh
        ? `按当前筛选的 ${n} 份 JD 统计，每份 JD 对每项能力或技能只计一次。`
        : `Based on ${n} matching JD${n === 1 ? '' : 's'}. Each JD counts once per capability or skill.`,
      empty: msg('暂无职位', 'No jobs here yet'),
      noMatches: msg('没有符合筛选条件的职位', 'No matching jobs'),
      changeFilters: msg('试试其他岗位类别或城市。', 'Try a different role category or city.'),
      emptyHint: msg('保存 JD 后即可比较岗位。你可以在本地解析，也可以选择使用大语言模型。', 'Save a JD to start comparing roles. You can parse it locally or opt into an LLM.'),
      modelAnalysis: msg('模型分析', 'LLM analysis'), localAnalysis: msg('本地分析', 'Local analysis'),
      unrecognized: msg('未能从这份职位描述中识别出技能。', 'No recognized skills in this description.'),
      required: msg('必备技能', 'Required'), preferred: msg('加分项', 'Preferred'),
      responsibilities: msg('工作职责', 'Responsibilities'), original: msg('原始职位描述', 'Original description'),
      parse: msg('解析 JD', 'Parse JD'),
    },
    discovery: {
      description: msg('和助手一起梳理本地仓库，核实个人贡献，提炼有出处的项目亮点。', 'Explore local repositories, verify your contributions and turn project highlights into evidence.'),
      sessions: msg('已保存的会话', 'Saved sessions'), new: msg('新建挖掘会话', 'New discovery session'),
      empty: msg('暂无挖掘会话', 'No discovery sessions yet'),
      start: msg('添加本地仓库，开始第一次代码挖掘。', 'Add a local repository to start exploring.'),
      create: msg('创建会话', 'Create session'), creating: msg('创建中…', 'Creating…'),
      title: msg('会话名称（选填）', 'Session title (optional)'),
      titleHint: msg('默认使用仓库名', 'Defaults to repository names'),
      repos: (n: number) => msg(`${n} 个仓库`, `${n} repo${n === 1 ? '' : 's'}`),
      path: (n: number) => msg(`仓库路径 ${n}`, `Repository path ${n}`),
      pathsHint: msg('请填写 API 所在主机上的本地目录，最多 10 个。', 'Use local directories on the API host. Add up to 10 repositories.'),
      addRepo: msg('添加仓库', 'Add repository'),
      removeRepo: (n: number) => msg(`移除仓库 ${n}`, `Remove repository ${n}`),
      noJD: msg('不关联 JD', 'No target JD'),
      privacy: msg('隐私模式', 'Privacy mode'),
      modes: {
        cloud_direct: msg('开源/个人仓库 · 原文发云端（自动拦截密钥文件）', 'Open-source or personal · Send original text to the cloud. Secret files are blocked.'),
        cloud_redacted: msg('闭源敏感仓库 · 工具输出自动脱敏后发云端', 'Private or sensitive · Redact tool output before sending it to the cloud.'),
        local_only: msg('极密仓库 · 仅本地模型', 'Highly confidential · Use only the local model.'),
      },
      badges: {
        cloud_direct: msg('云端原文', 'Cloud · original'), cloud_redacted: msg('云端脱敏', 'Cloud · redacted'),
        local_only: msg('仅本地模型', 'Local only'),
      },
      cloudHint: msg('两种云端模式都会向模型提供仓库路径、作者筛选条件和目标 JD 节选。', 'Both cloud modes share repository paths, the author filter and a target JD excerpt with the model.'),
      autoApprove: msg('自动允许只读测试命令', 'Auto-approve read-only test commands'),
      commandHint: msg('测试可能运行仓库中的代码。请仅对可信仓库开启自动批准。', 'Tests can run repository code. Use automatic approval only for repositories you trust.'),
      status: { idle: msg('就绪', 'Ready'), waiting_approval: msg('待批准', 'Awaiting approval'), completed: msg('已完成', 'Completed') },
      starters: msg('从哪里开始？', 'Where should we start?'),
      architecture: msg('梳理核心架构与我主导的模块', 'Map the architecture and the modules I led'),
      match: msg('结合目标 JD 挖掘高匹配项目亮点', 'Find project highlights that match the target JD'),
      history: msg('根据 Git 提交记录核实我的贡献', 'Check my contributions against Git history'),
      testing: msg('检查测试体系并梳理可量化成果', 'Review tests and identify measurable results'),
      timeline: msg('挖掘记录', 'Discovery timeline'), assistant: msg('挖掘助手', 'Discovery agent'),
      user: msg('你', 'You'), system: msg('系统', 'System'),
      tool: msg('工具', 'Tool'), args: msg('调用参数', 'Arguments'), output: msg('输出预览', 'Output preview'),
      redacted: (n: number) => msg(`已脱敏 ${n} 处`, `${n} redaction${n === 1 ? '' : 's'}`),
      running: msg('正在探查代码库…', 'Exploring repositories…'),
      cancelled: msg('已停止接收结果。已发送的命令可能仍在运行。', 'Stopped receiving results. Commands already sent may still be running.'),
      approval: msg('确认执行命令', 'Review command'), reason: msg('执行原因', 'Reason'),
      note: msg('备注（选填）', 'Note (optional)'), approve: msg('批准并执行', 'Approve and run'),
      deny: msg('拒绝并继续', 'Decline and continue'),
      message: msg('发送给挖掘助手的消息', 'Message the discovery agent'),
      placeholder: msg('指定探查方向、纠正贡献归属，或补充实测指标…', 'Ask about a module, clarify your role or add real metrics…'),
      shortcut: msg('Ctrl / ⌘ + Enter 发送', 'Ctrl / ⌘ + Enter to send'), send: msg('发送', 'Send'),
      drafts: msg('证据草稿', 'Draft evidence cards'), noDrafts: msg('暂无草稿', 'No drafts yet'),
      draftsHint: msg('助手提炼的项目亮点会显示在这里。核实内容和来源后即可保存到证据母库。', 'Project highlights appear here as the agent works. Check the details and sources before saving.'),
      sources: msg('来源', 'Sources'), summary: msg('摘要', 'Summary'),
      stackHint: msg('用逗号分隔，如 Go, Redis', 'Separate with commas, e.g. Go, Redis'),
      edit: msg('编辑草稿', 'Edit draft'), save: msg('保存到证据母库', 'Save to Evidence Vault'),
      saved: msg('已入库（待审核）', 'Saved · pending review'),
    },
    evidence: {
      description: msg('汇集项目经历，核对脱敏结果，决定哪些内容可以使用。', 'Collect project work, check redactions and decide what can be used.'),
      scan: msg('扫描 Git', 'Scan Git'), add: msg('添加文档', 'Add document'),
      source: msg('本地来源', 'Local source'), status: msg('隐私状态', 'Privacy status'),
      all: msg('全部状态', 'All statuses'), dismissOriginal: msg('关闭原文对照', 'Dismiss original text'),
      previewHint: msg('原文仅在本次审核时展示。请在下方卡片中选择隐私状态。', 'The original text is shown for this review only. Make your privacy decision on the card below.'),
      dismiss: msg('关闭通知', 'Dismiss notification'),
      saved: (name: string, status: string) => msg(`已保存「${name}」 · ${status}`, `${name} saved · ${status}`),
      filtered: msg('该状态下暂无卡片', 'No cards with this status'),
      filteredHint: msg('切换隐私状态，查看其他证据卡片。', 'Choose another privacy status to see more evidence.'),
      empty: msg('证据母库还是空的', 'Your vault is empty'),
      emptyHint: msg('扫描 Git 仓库或添加文档，开始首次审核。', 'Scan a Git repository or add a document to start your first review.'),
      approvalHint: msg('放行后，推理模型可以使用标题、摘要、技术栈和指标。请逐项检查是否含有敏感信息。', 'Approval lets the reasoning model use the title, summary, tech stack and metrics. Check each field for sensitive information.'),
      edit: msg('编辑并补充指标', 'Edit & add metrics'), review: msg('退回待审', 'Return to review'),
      keepLocal: msg('仅本地保留', 'Keep local only'), approve: msg('审核放行', 'Approve sanitized'),
      sources: {
        git_repo: msg('Git 仓库', 'Git repository'), markdown_doc: msg('Markdown 文档', 'Markdown document'),
        existing_resume: msg('已有简历', 'Existing resume'), metric_interview: msg('指标访谈', 'Metric interview'),
      },
      originalTerm: msg('原词', 'Original term'), metricName: msg('指标名称', 'Metric name'),
      internal: msg('内部项目', 'Internal project'), throughput: msg('吞吐量', 'Throughput'),
      value: msg('实测值', 'Measured value'), valueHint: msg('每小时 800 个任务', '800 jobs per hour'),
      remove: (alias: boolean, n: number) => zh
        ? `移除第 ${n} 个${alias ? '别名' : '指标'}` : `Remove ${alias ? 'alias' : 'metric'} ${n}`,
      addAlias: msg('添加一次性别名', 'Add one-time alias'), addMetric: msg('添加自定义指标', 'Add custom metric'),
      scanTitle: msg('扫描本地 Git 仓库', 'Scan a local Git repository'),
      importTitle: msg('导入待审核文本', 'Import text for review'), path: msg('仓库路径', 'Repository path'),
      pathHint: msg('请填写 API 所在主机上的路径。扫描会读取 Git 提交历史和项目结构。', 'Use a path on the API host. The scan reads Git history and project structure.'),
      title: msg('证据标题', 'Evidence title'), optional: msg('（选填）', ' (optional)'),
      repoName: msg('默认使用仓库名', 'Defaults to the repository name'),
      example: msg('支付系统迁移', 'Payments migration'), author: msg('按作者筛选（选填）', 'Author filter (optional)'),
      authorHint: msg('Git 作者姓名或邮箱', 'Git author name or email'),
      sourceType: msg('来源类型', 'Source type'), reference: msg('来源标识', 'Source reference'),
      referenceHint: msg('文件名、路径或其他标识', 'File name, path or reference'),
      stack: msg('技术栈', 'Tech stack'), text: msg('文档或简历正文', 'Document or resume text'),
      paste: msg('在此粘贴原文…', 'Paste the original text here…'),
      importHint: msg('保存后会生成待审核卡片，并展示脱敏前后的差异。', 'Saves a pending card and shows substitutions for review.'),
      processing: msg('处理中…', 'Processing…'), scanRepo: msg('扫描仓库', 'Scan repository'),
      import: msg('导入证据', 'Import evidence'), summary: msg('脱敏摘要', 'Sanitized summary'),
      noSummary: msg('暂无摘要。', 'No summary recorded.'), missing: msg('待补充的指标', 'Missing metrics'),
      noMetrics: msg('暂无需要补充的指标。', 'No outstanding metric questions.'),
      metric: (key: string) => zh ? label(metrics, key) : key.replaceAll('_', ' '),
      metricHint: msg('填写实测结果，也可以留空', 'Add a measured result, or leave blank'),
      updateMetric: (key: string) => msg(`请在上方更新「${key}」。`, `Update ${key} above.`),
      editHint: msg('修改已放行的内容后，卡片将退回待审。编辑时仅摘要会自动脱敏。', 'Changes to approved facts return the card to review. Only the summary is automatically redacted on edit.'),
    },
    privacy: {
      description: msg('在向模型提供已审核的内容前，先替换敏感信息。', 'Replace private terms before sharing reviewed work with a model.'),
      dictionary: msg('本地脱敏词典', 'Local dictionary'), pattern: msg('匹配内容', 'Pattern'),
      example: msg('内部项目名称', 'Internal project name'), regex: msg('正则表达式', 'Regex'),
      enabled: msg('启用', 'Enabled'), actions: msg('操作', 'Actions'),
      active: (n: number) => msg(`已启用 ${n} 条`, `${n} enabled`),
      regexFor: (name: string) => msg(`对「${name}」使用正则表达式`, `Regex for ${name}`),
      enabledFor: (name: string) => msg(`启用「${name}」`, `Enabled for ${name}`),
      edit: msg('编辑', 'Edit'), editRule: msg('编辑规则', 'Edit rule'),
      save: msg('保存规则', 'Save rule'), add: msg('添加规则', 'Add rule'),
      empty: msg('暂无自定义规则', 'No custom rules'),
      builtIn: msg('内置规则仍会检查密钥、邮箱地址和内部主机地址。', 'Built-in checks for secrets, email addresses and internal hosts still apply.'),
      tester: msg('实时脱敏测试', 'Live redaction tester'), include: msg('使用本地词典', 'Include dictionary'),
      testText: msg('测试文本', 'Test text'), hint: msg('试试项目名称、邮箱或内部网址…', 'Try a project name, an email address or an internal URL…'),
      info: msg('输入时，API 会实时预览替换结果，不会保存为证据卡片。', 'The API previews substitutions as you type. No evidence card is saved.'),
      clear: msg('清空文本', 'Clear text'), preview: msg('脱敏预览', 'Redaction preview'),
      findings: (n: number) => msg(`匹配 ${n} 处`, `${n} finding${n === 1 ? '' : 's'}`),
      original: msg('原文', 'Original text'), redacted: msg('脱敏后', 'Redacted text'),
      category: (key: string) => zh ? label(findings, key) : key,
    },
    candidateProfile: {
      title: msg('个人档案（教育 / 工作经历，多版本复用）', 'Candidate profile'),
      hint: msg('保存后，新简历会复用这些信息，已保存的版本保持不变。', 'New resumes will use your saved details, work experience and education. Existing versions stay unchanged.'),
      basic: msg('基本信息', 'Basic information'),
      fullName: msg('姓名', 'Full name'), headline: msg('职业定位', 'Headline'),
      contact: msg('档案联系方式', 'Contact details'), location: msg('所在地', 'Location'),
      role: msg('职位', 'Role'), workPeriod: msg('任职时间', 'Employment dates'),
      workLocation: msg('工作地点', 'Work location'), workSummary: msg('工作概述', 'Work summary'),
      addWork: msg('添加工作经历', 'Add work experience'),
      removeWork: (n: number) => msg(`移除第 ${n} 段工作经历`, `Remove work experience ${n}`),
      school: msg('学校', 'School'), degree: msg('学位', 'Degree'), major: msg('专业', 'Major'),
      educationPeriod: msg('就读时间', 'Dates attended'),
      highlights: msg('在校亮点（每行一条）', 'Highlights (one per line)'),
      addEducation: msg('添加教育经历', 'Add education'),
      removeEducation: (n: number) => msg(`移除第 ${n} 段教育经历`, `Remove education ${n}`),
      save: msg('保存档案', 'Save profile'), saved: msg('档案已保存', 'Profile saved'),
      unsaved: msg('有未保存的更改', 'Unsaved changes'),
    },
    exemplars: {
      title: msg('标杆简历参考库', 'Style exemplar bank'),
      hint: msg('标杆只用于参考写作风格。简历中的经历和数据仍来自已放行的证据。',
        'Exemplars guide the writing style. Your approved evidence supplies the facts and metrics.'),
      filter: msg('按岗位筛选标杆', 'Filter exemplars by role'), all: msg('全部', 'All'),
      roles: exemplarRoles, roleName: (key: string) => label(exemplarRoles, key),
      builtin: msg('内置标杆', 'Built-in exemplar'), enabled: msg('启用', 'Enabled'),
      enabledFor: (name: string) => msg(`启用「${name}」`, `Enabled for ${name}`),
      empty: msg('暂无符合条件的标杆简历。', 'No exemplars match this filter.'),
      notes: msg('写作风格', 'Style notes'), patterns: msg('要点句式', 'Bullet patterns'),
      tips: msg('分节建议', 'Section tips'),
      import: msg('导入标杆简历', 'Import exemplar'), importing: msg('导入中…', 'Importing…'),
      name: msg('标杆名称', 'Exemplar title'), role: msg('标杆岗位类别', 'Exemplar role category'),
      anyRole: msg('不限岗位', 'Any role'), source: msg('导入方式', 'Import source'),
      paste: msg('粘贴文本', 'Paste text'), github: msg('GitHub 链接', 'GitHub URL'),
      text: msg('已脱敏的简历文本', 'Anonymized resume text'),
      textHint: msg('请先移除姓名、联系方式和其他敏感信息。', 'Remove names, contact details and other sensitive information first.'),
      url: msg('公开 GitHub 链接', 'Public GitHub URL'),
      urlHint: msg('请使用 github.com 或 raw.githubusercontent.com 的公开 HTTPS 文件链接。',
        'Use a public HTTPS file URL on github.com or raw.githubusercontent.com.'),
      llm: msg('用推理模型提炼写作风格', 'Extract writing patterns with the reasoning model'),
    },
    resume: {
      description: msg('评估岗位匹配度，用已放行的证据生成定制简历。', 'Check your fit and create a version backed by approved evidence.'),
      review: msg('审核证据', 'Review evidence'), diagnosis: msg('岗位匹配诊断', 'Role-fit diagnosis'),
      measure: msg('评估技能覆盖度', 'Measure your skill coverage'),
      measureHint: msg('运行诊断，看看已放行的证据能覆盖目标职位或岗位类别的哪些要求。', 'Run a diagnosis to compare your approved evidence with the selected job or role category.'),
      approved: (n: number) => msg(`采用了 ${n} 张已放行的证据卡片`, `${n} approved evidence card${n === 1 ? '' : 's'}`),
      skipped: (n: number) => msg(`已跳过 ${n} 张未放行的证据卡片。`, `Skipped ${n} unapproved evidence card${n === 1 ? '' : 's'}.`),
      matched: msg('已匹配技能', 'Matched skills'), noMatches: msg('暂未匹配', 'None yet'),
      missing: msg('技能缺口', 'Missing skills'), noGaps: msg('未发现缺口', 'None reported'),
      recommendations: msg('改进建议', 'Recommendations'), target: msg('目标岗位', 'Target role'),
      targetJD: msg('目标 JD', 'Target JD'), noJobs: msg('暂无已保存的职位', 'No saved jobs'),
      example: msg('例如，后端开发', 'backend'), firstJD: msg('添加第一份 JD', 'Add your first JD'),
      analyzing: msg('分析中…', 'Analyzing…'), diagnose: msg('运行诊断', 'Run diagnosis'),
      tailored: msg('定制简历', 'Tailored resume'), version: msg('版本名称', 'Version name'),
      name: msg('简历', 'Resume'), candidateName: msg('候选人姓名', 'Candidate name'),
      candidate: msg('候选人', 'Candidate'), contact: msg('联系方式', 'Contact line'),
      contactHint: msg('邮箱 · 作品集', 'Email · Portfolio'),
      profileHint: msg('姓名和联系方式留空时，沿用已保存的档案信息。', 'Leave the name or contact line blank to use the saved profile value.'),
      template: msg('简历模板', 'Template'), density: msg('排版密度', 'Density'),
      templates: {
        classic: msg('大厂经典风', 'Classic'), latex: msg('硅谷极客风', 'LaTeX'), modern: msg('现代架构师风', 'Modern'),
      } satisfies Record<ResumeTemplateName, string>,
      standard: msg('标准', 'Standard'), compact: msg('紧凑', 'Compact'),
      compactPage: msg('紧凑一页', 'Compact (one page)'),
      exemplars: msg('参考同岗位标杆简历的写法', 'Use style exemplars for this role'),
      reviewPass: msg('增加一轮面试官审稿与精修', 'Add an interviewer review and revision'),
      reviewTitle: msg('面试官审稿建议 & 岗位四态对齐', 'Reviewer notes & role alignment'),
      reviewNotes: msg('审稿建议', 'Reviewer notes'), alignment: msg('岗位四态对齐', 'Skill alignment'),
      alignmentStatus: {
        met: msg('已匹配', 'Met'), under_sold: msg('体现不足', 'Under-sold'),
        mislabeled: msg('表述不准', 'Mislabeled'), gap: msg('技能缺口', 'Gap'),
      } satisfies Record<SkillAlignmentItem['status'], string>,
      summary: msg('个人优势', 'Summary'), skills: msg('核心技能', 'Skills'),
      work: msg('工作经历', 'Work Experience'), projects: msg('项目经历', 'Projects'),
      education: msg('教育背景', 'Education'),
      edit: msg('编辑简历', 'Edit resume'), updated: msg('简历已保存', 'Resume saved'),
      editHint: msg('保存会更新当前版本和导出文件。请确保个人优势和项目要点中的数字都有对应的证据。', 'Saving updates this version and its exports. Check that the linked evidence supports each number in your summary and bullets.'),
      targetTitle: msg('目标职位', 'Target title'),
      skillCategory: msg('技能分类', 'Skill category'), skillSeparator: msg('：', ':'),
      skillHint: msg('用逗号分隔技能', 'Separate skills with commas'),
      projectTitle: msg('项目名称', 'Project title'), projectRole: msg('角色或背景', 'Role or context'),
      projectPeriod: msg('项目时间', 'Project dates'), projectSummary: msg('项目背景', 'Project summary'),
      projectStack: msg('项目技术栈', 'Project tech stack'),
      bullet: (n: number) => msg(`要点 ${n}`, `Bullet ${n}`),
      llm: msg('将已放行的内容提供给推理模型', 'Share approved facts with the reasoning model'),
      generate: msg('生成简历', 'Generate resume'), saved: msg('已保存的简历', 'Saved resumes'),
      empty: msg('保存的简历版本会显示在这里。', 'Your saved versions will appear here.'),
      evidence: msg('证据', 'Evidence'), view: msg('简历视图', 'Resume view'),
      sources: msg('查看证据来源', 'With sources'), html: msg('HTML 预览', 'HTML preview'),
      a4: msg('A4 排版预览', 'A4 preview'),
      emptyPreview: msg('导出内容为空，请重试。', 'The preview is empty. Please retry.'),
      actualSize: msg('查看原尺寸（1:1）', 'Actual size (1:1)'), fitWidth: msg('适应宽度', 'Fit to width'),
      preparing: msg('正在准备文件…', 'Preparing file…'),
      practice: msg('用此版本练习面试', 'Practice with this version'),
    },
    interview: {
      description: msg('围绕项目经历练习面试，逐层深入回答追问。', 'Practice project questions and explore progressively deeper follow-ups.'),
      start: msg('先保存一份简历', 'Start with a saved resume'),
      create: msg('前往简历工作台创建简历', 'Create a resume in Resume Studio'),
      version: msg('简历版本', 'Resume version'), set: msg('练习题组', 'Practice set'),
      count: msg('题目数量', 'Question count'), generate: msg('生成面试题', 'Generate questions'),
      llm: msg('将已审核的项目和关联证据提供给推理模型', 'Share reviewed projects and linked evidence with the reasoning model'),
      added: (n: number) => msg(`已为此版本添加 ${n} 道题。`, `Added ${n} question${n === 1 ? '' : 's'} to this version.`),
      noNew: msg('没有生成新题目，请检查此版本关联的证据。', 'No new questions. Check the linked evidence for this resume.'),
      bank: msg('题库', 'Question bank'), category: msg('题目类别', 'Category'),
      categoryName: (key: string) => label(categories, key, key.replaceAll('_', ' ')),
      empty: msg('此版本暂无面试题', 'No questions for this version'),
      emptyHint: msg('生成一组练习题，梳理项目经历和技能缺口。', 'Generate a practice set to work through your projects and skill gaps.'),
      outline: msg('回答提纲与复盘笔记', 'Answer outline & retrospective notes'),
      notes: msg('提纲与笔记', 'Outline and notes'), saved: msg('已保存', 'Saved'), save: msg('保存笔记', 'Save notes'),
      retrospective: msg('复盘笔记', 'Retrospective notes'), notesHint: msg('你有哪些收获或实测结果？', 'What did you learn or measure?'),
      toVault: msg('存入证据母库，等待审核', 'Save to Evidence Vault for review'),
      saveFirst: msg('添加复盘前，请先保存提纲修改。', 'Save your outline edits before adding a retrospective.'),
      reviewHint: msg('脱敏后的笔记和指标将追加到提纲中。新增卡片需重新审核。', 'Redacted notes and metrics will be appended to the outline. New cards require approval.'),
      saveReview: msg('保存复盘', 'Save retrospective'), reviewSaved: msg('复盘已保存', 'Retrospective saved'),
      reviewCard: msg('审核新卡片', 'Review pending card'),
      score: msg('得分', 'Score'), coached: msg('含模型点评', 'With model coaching'),
      local: msg('本地评分', 'Local rubric'), coverage: msg('STAR 覆盖情况', 'STAR coverage'),
      star: {
        situation: msg('情境 S', 'situation'), task: msg('任务 T', 'task'),
        action: msg('行动 A', 'action'), result: msg('结果 R', 'result'),
      },
      covered: msg(' 已覆盖', ' covered'), missing: msg(' 未覆盖', ' missing'),
      strengths: msg('回答亮点', 'strengths'), gaps: msg('待改进', 'gaps'),
      followUp: (n: number, total: number) => msg(`追问 ${n} / ${total}`, `Follow-up ${n} of ${total}`),
      opening: msg('首问', 'Opening question'), complete: msg('本轮练习已完成', 'Practice complete'),
      guide: msg('请说明当时的情境、你的任务、采取的行动和最终结果。', 'Describe the situation, your task, what you did and the result.'),
      answer: msg('你的回答', 'Your answer'),
      coaching: msg('将脱敏后的回答和 STAR 检查结果提供给模型，获取额外点评', 'Share your redacted answer and STAR checklist for extra coaching'),
      evaluating: msg('评估中…', 'Evaluating…'), evaluate: msg('评估回答', 'Evaluate answer'),
      previous: msg('上一题', 'Previous'), next: msg('下一层追问', 'Next follow-up'),
      reveal: msg('查看追问', 'Reveal follow-up'), restart: msg('重新开始', 'Start over'),
      end: msg('结束练习', 'End practice'), practice: msg('模拟面试', 'Mock practice'),
    },
  }
}

export const messages = { zh: dictionary(true), en: dictionary(false) }
export type Messages = typeof messages.zh

const I18nContext = createContext<{
  locale: Locale
  setLocale: (locale: Locale) => void
  t: Messages
} | null>(null)

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocale] = useState(readLocale)

  useEffect(() => {
    document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en'
    try {
      localStorage.setItem(storageKey, locale)
      sessionLocale = undefined
    } catch {
      sessionLocale = locale
    }
  }, [locale])

  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key === storageKey || event.key === null) setLocale(readLocale())
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])

  return (
    <I18nContext.Provider value={{ locale, setLocale, t: messages[locale] }}>
      {children}
    </I18nContext.Provider>
  )
}

export function useI18n() {
  const context = useContext(I18nContext)
  if (!context) throw new Error('useI18n requires an I18nProvider')
  return context
}
