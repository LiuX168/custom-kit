import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import App from '../App'
import { api } from '../api/client'
import { card, job, mockApi, preview, profile, question, resume } from './fixtures'

const toggle = () => screen.getByRole('button', { name: '中文 / EN' })
const preference = 'custom-kit-locale'

it('defaults to Chinese across all views and localizes model activity and dates', async () => {
  const user = userEvent.setup()
  mockApi({
    'GET /system/audit-logs': () => [{
      id: 'a1', task_name: 'interview_practice', tier: 'cloud_reasoning', provider: 'mock',
      model: 'reasoner', sanitized_approved: true, prompt_tokens: 8, completion_tokens: 5,
      total_tokens: 13, created_at: '2026-03-04T09:00:00',
    }],
  })
  render(<App />)
  expect(document.documentElement.lang).toBe('zh-CN')
  expect(localStorage.getItem(preference)).toBe('zh')
  expect(document.title).toBe('概览 · custom-kit')
  expect(await screen.findByText('API 已连接')).toBeTruthy()
  expect(screen.getByText('严格模式已开启')).toBeTruthy()
  expect(screen.getByText('证据审核')).toBeTruthy()
  expect(await screen.findByText('模拟面试点评')).toBeTruthy()
  expect(screen.getByTitle('输入 8 · 输出 5').textContent).toBe('13')
  const date = new Date('2026-03-04T09:00:00Z').toLocaleString('zh-CN', {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  })
  expect(screen.getByText(date)).toBeTruthy()
  const nav = within(screen.getByRole('navigation', { name: '主导航' }))
  for (const page of ['JD 收件箱', '代码挖掘', '证据母库', '简历工作台', '面试演练台', '隐私防火墙', '概览']) {
    const link = nav.getByRole('link', { name: page })
    await user.click(link)
    expect(await screen.findByRole('heading', { level: 1, name: page })).toBeTruthy()
    expect(document.title).toBe(page + ' · custom-kit')
    expect(link.getAttribute('aria-current')).toBe('page')
  }
})

it('changes language without losing a JD draft and restores the preference after remount', async () => {
  const user = userEvent.setup()
  localStorage.setItem(preference, 'unknown')
  mockApi()
  window.history.replaceState(null, '', '/#jobs/add')
  const first = render(<App />)
  await screen.findByText(job.title)
  fireEvent.change(screen.getByLabelText('职位名称'), { target: { value: '后端工程师' } })
  fireEvent.change(screen.getByLabelText('城市'), { target: { value: '成都' } })
  fireEvent.change(screen.getByLabelText('薪资'), { target: { value: '20-35K' } })
  expect(screen.getByRole('option', { name: '后端开发' }).getAttribute('value')).toBe('backend')
  expect(screen.getByDisplayValue('测试开发')).toBeTruthy()
  expect(screen.getByText('核心技能权重矩阵')).toBeTruthy()
  await user.click(toggle())
  expect(document.documentElement.lang).toBe('en')
  expect(document.title).toBe('JD Inbox · custom-kit')
  expect(localStorage.getItem(preference)).toBe('en')
  expect(screen.getByLabelText('Job title')).toBe(screen.getByDisplayValue('后端工程师'))
  expect(screen.getByLabelText('City')).toBe(screen.getByDisplayValue('成都'))
  expect(screen.getByLabelText('Salary range')).toBe(screen.getByDisplayValue('20-35K'))
  expect(window.location.hash).toBe('#jobs/add')
  first.unmount()
  render(<App />)
  expect(await screen.findByText('API connected')).toBeTruthy()
  expect(screen.getByRole('heading', { name: 'JD Inbox' })).toBeTruthy()
  await user.click(toggle())
  expect(localStorage.getItem(preference)).toBe('zh')
  expect(document.title).toBe('JD 收件箱 · custom-kit')
  expect(document.documentElement.lang).toBe('zh-CN')
})

it('analyzes all JDs locally in Chinese and reloads the capability labels on language changes', async () => {
  const user = userEvent.setup()
  const localized = (zh: boolean) => ({
    ...profile, role_category: null, location_distribution: { 成都: 3 }, salary_samples: ['20-35K'],
    capabilities: [{
      key: 'qa_automation', label: zh ? '自动化测试与质量保障' : 'Test Automation & Quality Engineering',
      count: 3, weight: 0.75, matched_skills: ['Playwright', 'pytest'],
    }],
  })
  const calls = mockApi({
    'GET /jds': () => [{ ...job, location: '成都', salary_range: '20-35K' }],
    'GET /jds/profile': (_, params) => localized(params.get('lang') === 'zh'),
    'POST /jds/batch-parse': body => ({
      processed_count: 4, updated_jd_ids: ['j1', 'j2', 'j3', 'j4'], profile: localized(body.lang === 'zh'),
    }),
  })
  window.history.replaceState(null, '', '/#jobs')
  render(<App />)
  await screen.findByText(job.title)
  expect(screen.getByLabelText('城市筛选')).toBeTruthy()
  expect(screen.getByRole('heading', { name: '核心能力维度' })).toBeTruthy()
  expect(screen.getByRole('heading', { name: '城市分布' })).toBeTruthy()
  expect(screen.getByRole('heading', { name: '薪资区间' })).toBeTruthy()
  const meter = screen.getByRole('meter', { name: '自动化测试与质量保障' })
  expect(meter.getAttribute('aria-valuenow')).toBe('75')
  expect(meter.firstElementChild?.getAttribute('style')).toContain('75%')
  expect(screen.getByText('Playwright')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: '批量分析' }))
  expect(await screen.findByText('已完成 4 份 JD 分析')).toBeTruthy()
  expect(calls.find(c => c.route === 'POST /jds/batch-parse')?.body).toEqual({ use_llm: false, lang: 'zh' })
  await user.click(toggle())
  await screen.findByRole('meter', { name: 'Test Automation & Quality Engineering' })
  expect(screen.getByText('Analyzed 4 JDs')).toBeTruthy()
  expect(screen.queryByText('自动化测试与质量保障')).toBeNull()
  expect(calls.filter(c => c.route === 'GET /jds/profile').map(c => c.params.get('lang'))).toEqual(['zh', 'en'])
})

it('switches a displayed connection failure in place without retrying the request', async () => {
  const user = userEvent.setup()
  render(<App />)
  expect((await screen.findByRole('alert')).textContent).toContain('无法连接到 API')
  expect(screen.getByText('API 不可用')).toBeTruthy()
  const requests = vi.mocked(fetch).mock.calls.length
  await user.click(toggle())
  expect(screen.getByRole('alert').textContent).toContain('Cannot reach the API')
  expect(screen.getByText('API unavailable')).toBeTruthy()
  expect(fetch).toHaveBeenCalledTimes(requests)
})

it('keeps the same role identifier when a localized category is selected and the language changes', async () => {
  const user = userEvent.setup()
  const calls = mockApi({
    'POST /resumes/diagnose': () => ({
      target_label: 'backend', match_score: 50, matched_skills: ['Python'], missing_skills: ['Redis'],
      skipped_unapproved_count: 0, used_evidence_ids: ['e1'], recommendations: [],
    }),
  })
  window.history.replaceState(null, '', '/#resumes')
  render(<App />)
  await screen.findByRole('option', { name: /Platform Engineer/ })
  await user.click(screen.getByRole('button', { name: '岗位类别' }))
  fireEvent.change(screen.getByLabelText('岗位类别'), { target: { value: '后端开发' } })
  await user.click(screen.getByRole('button', { name: '运行诊断' }))
  expect(await screen.findByText('匹配度 50%')).toBeTruthy()
  expect(calls.at(-1)?.body).toEqual({ role_category: 'backend', lang: 'zh' })
  localStorage.setItem(preference, 'en')
  fireEvent(window, new StorageEvent('storage', { key: preference, newValue: 'en' }))
  expect(await screen.findByText('50% match')).toBeTruthy()
  expect(calls.at(-1)?.body).toEqual({ role_category: 'backend', lang: 'en' })
})

it('keeps a custom Chinese role distinct from the translated built-in category', async () => {
  const user = userEvent.setup()
  const calls = mockApi({
    'GET /jds': () => [job, { ...job, id: 'j2', title: '应用工程师', role_category: '后端开发' }],
    'POST /jds': body => ({ ...job, id: 'j3', ...body }),
  })
  window.history.replaceState(null, '', '/#jobs/add')
  render(<App />)
  await screen.findByText('应用工程师')
  expect(screen.getByRole('option', { name: '后端开发 (backend)' }).getAttribute('value')).toBe('backend')
  expect(screen.getByRole('option', { name: '后端开发' }).getAttribute('value')).toBe('后端开发')
  fireEvent.change(screen.getByLabelText('职位名称'), { target: { value: '开发工程师' } })
  fireEvent.change(screen.getByLabelText('职位描述'), { target: { value: '使用 Python 开发订单管理系统。' } })
  fireEvent.change(screen.getByLabelText('岗位类别', { selector: 'input' }), { target: { value: '后端开发' } })
  await user.click(screen.getByRole('button', { name: '保存 JD' }))
  await screen.findByText('开发工程师')
  expect(calls.find(c => c.route === 'POST /jds')?.body).toMatchObject({ role_category: '后端开发' })
})

it('keeps Chinese document input and shows localized redaction categories and review actions', async () => {
  const user = userEvent.setup()
  const calls = mockApi({
    'GET /evidence': () => [],
    'POST /evidence': () => ({ evidence: card, redaction: preview, metric_prompts: [] }),
    'PATCH /evidence/e1/approval': body => ({ ...card, ...body }),
  })
  window.history.replaceState(null, '', '/#evidence/document')
  render(<App />)
  for (const [label, value] of [
    ['证据标题', '迁移记录'], ['来源标识', '本地文件'], ['技术栈', 'Go、SQL，Go'],
    ['文档或简历正文', preview.original_text],
  ]) fireEvent.change(screen.getByLabelText(label), { target: { value } })
  await user.click(screen.getByRole('button', { name: '导入证据' }))
  expect(await screen.findByText('脱敏预览')).toBeTruthy()
  expect(screen.getByText('原文')).toBeTruthy()
  expect(screen.getByText('脱敏后')).toBeTruthy()
  expect(screen.getAllByText('自定义规则')).toHaveLength(2)
  expect(calls.find(c => c.route === 'POST /evidence')?.body).toMatchObject({
    title: '迁移记录', lang: 'zh', tech_stack: ['Go', 'SQL'], raw_content: preview.original_text,
  })
  expect(screen.getByRole('button', { name: '仅本地保留' })).toBeTruthy()
  await user.click(screen.getByRole('button', { name: '审核放行' }))
  await screen.findByRole('button', { name: '退回待审' })
  expect(screen.queryByText('原文')).toBeNull()
  expect(calls.at(-1)?.body).toEqual({ privacy_status: 'approved_sanitized' })
})

it('refreshes metric prompts in the new locale without discarding answers or changing keys', async () => {
  const user = userEvent.setup()
  const calls = mockApi({
    'GET /evidence/e1/metric-prompts': (_, params) => [
      params.get('lang') === 'zh'
        ? { metric_key: 'scale', question: '每天处理多少笔订单？', rationale: '说明规模。' }
        : { metric_key: 'scale', question: 'How many orders per day?', rationale: 'Show volume.' },
    ],
    'PATCH /evidence/e1': body => ({ ...card, ...body }),
  })
  window.history.replaceState(null, '', '/#evidence')
  render(<App />)
  await user.click(await screen.findByRole('button', { name: '编辑并补充指标' }))
  fireEvent.change(await screen.findByLabelText(/每天处理多少笔订单/), { target: { value: '每日 800 笔' } })
  await user.click(toggle())
  expect(await screen.findByLabelText(/How many orders/)).toBe(screen.getByDisplayValue('每日 800 笔'))
  expect(calls.filter(c => c.route.endsWith('/metric-prompts')).map(c => c.params.get('lang'))).toEqual(['zh', 'en'])
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  await screen.findByText('每日 800 笔')
  expect(calls.at(-1)?.body).toMatchObject({ metrics: { latency: '55 ms', scale: '每日 800 笔' } })
})

it('refreshes an active diagnosis and generates a Chinese version with localized export controls', async () => {
  const user = userEvent.setup()
  const calls = mockApi({
    'POST /resumes/diagnose': body => ({
      target_label: job.title, match_score: 50, matched_skills: ['Python'], missing_skills: ['Redis'],
      skipped_unapproved_count: 1, used_evidence_ids: ['e1'],
      recommendations: [body.lang === 'zh' ? '补充实测结果。' : 'Add measurements.'],
    }),
    'POST /resumes/generate': body => ({ ...resume, ...body, id: 'r2', name: '后端版' }),
  })
  window.history.replaceState(null, '', '/#resumes')
  render(<App />)
  await screen.findByRole('option', { name: /Platform Engineer/ })
  await user.click(screen.getByRole('button', { name: '运行诊断' }))
  expect(await screen.findByText('补充实测结果。')).toBeTruthy()
  expect(screen.getByText('已跳过 1 张未放行的证据卡片。')).toBeTruthy()
  await user.click(toggle())
  expect(await screen.findByText('Add measurements.')).toBeTruthy()
  await user.click(toggle())
  await screen.findByText('补充实测结果。')
  expect(calls.filter(c => c.route.endsWith('/diagnose')).map(c => c.body)).toEqual([
    { lang: 'zh', jd_id: 'j1' }, { lang: 'en', jd_id: 'j1' }, { lang: 'zh', jd_id: 'j1' },
  ])
  await user.click(screen.getByRole('button', { name: '生成简历' }))
  await screen.findByRole('heading', { name: '后端版' })
  expect(calls.at(-1)?.body).toMatchObject({ lang: 'zh', target_jd_id: 'j1', candidate_name: '候选人' })
  expect(screen.getByRole('button', { name: '证据 e1' })).toBeTruthy()
  for (const name of ['HTML 预览', 'Markdown', 'ATS PDF']) {
    expect(screen.getByRole('link', { name }).getAttribute('href')).toContain('/resumes/r2/export')
  }
})

it('generates Chinese interview questions, labels the STAR checklist and saves a pending review', async () => {
  const user = userEvent.setup()
  const calls = mockApi({
    'GET /interviews': () => [],
    'POST /interviews/generate': () => [{ ...question, question: '你负责了哪些模块？' }],
    'POST /interviews/q1/practice': () => ({
      score: 70, star_coverage: { situation: true, task: false, action: true, result: true },
      strengths: ['给出了实测指标。'], gaps: ['请说明具体目标。'],
      next_follow_up: '如何确定效果？', is_complete: false, used_llm: false,
    }),
    'POST /interviews/q1/retrospective': () => ({ question, created_evidence: card }),
  })
  window.history.replaceState(null, '', '/#interviews')
  render(<App />)
  await screen.findByText('此版本暂无面试题')
  await user.click(screen.getByRole('button', { name: '生成面试题' }))
  expect(await screen.findByText('你负责了哪些模块？')).toBeTruthy()
  expect(calls.at(-1)?.body).toEqual({ lang: 'zh', count: 5, resume_version_id: 'r1', use_llm: false })
  expect(screen.getByRole('heading', { name: '项目深挖 · 1' })).toBeTruthy()
  await user.click(screen.getByRole('button', { name: '模拟面试' }))
  fireEvent.change(screen.getByLabelText('你的回答'), { target: { value: '我实现了缓存。' } })
  await user.click(screen.getByRole('button', { name: '评估回答' }))
  expect(await screen.findByText('如何确定效果？')).toBeTruthy()
  expect(calls.at(-1)?.body).toEqual({ lang: 'zh', answer: '我实现了缓存。', follow_up_index: 0, use_llm: false })
  const checklist = screen.getByLabelText('STAR 覆盖情况')
  for (const tag of ['情境 S 已覆盖', '任务 T 未覆盖', '行动 A 已覆盖', '结果 R 已覆盖']) {
    expect(checklist.textContent).toContain(tag)
  }
  expect(screen.getByText('追问 1 / 3')).toBeTruthy()
  expect(screen.getByText('请说明具体目标。')).toBeTruthy()
  await user.click(screen.getByText('回答提纲与复盘笔记'))
  fireEvent.change(screen.getByLabelText('复盘笔记'), { target: { value: '优化查询' } })
  await user.click(screen.getByLabelText('存入证据母库，等待审核'))
  await user.click(screen.getByRole('button', { name: '保存复盘' }))
  expect(await screen.findByRole('link', { name: '审核新卡片' })).toBeTruthy()
  expect(calls.at(-1)?.body).toMatchObject({ lang: 'zh', notes: '优化查询', save_to_evidence: true })
})

it('shows actionable Chinese errors for privacy rules without echoing rejected input', async () => {
  const user = userEvent.setup()
  mockApi({
    'POST /privacy/rules': () => Response.json({
      error_code: 'VALIDATION_ERROR', detail: 'Invalid privacy rule regex: missing )',
    }, { status: 422 }),
  })
  window.history.replaceState(null, '', '/#privacy')
  render(<App />)
  fireEvent.change(screen.getByLabelText('匹配内容'), { target: { value: '(私密' } })
  fireEvent.change(screen.getByLabelText('替换为'), { target: { value: '[项目]' } })
  await user.click(screen.getByLabelText('正则表达式'))
  await user.click(screen.getByRole('button', { name: '添加规则' }))
  expect((await screen.findByRole('alert')).textContent).toBe('脱敏规则的正则表达式无效，请检查语法。')
  await user.click(toggle())
  expect(screen.getByRole('alert').textContent).toContain('Invalid privacy rule regex')
})

it('continues to switch languages and send the active choice if storage is unavailable', async () => {
  const user = userEvent.setup()
  const calls = mockApi()
  const blocked = () => { throw new DOMException('Storage unavailable', 'SecurityError') }
  const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
  const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
  try {
    render(<App />)
    expect(await screen.findByText('API 已连接')).toBeTruthy()
    await user.click(toggle())
    expect(screen.getByText('API connected')).toBeTruthy()
    await api.metricPrompts('e1')
    expect(calls.at(-1)?.params.get('lang')).toBe('en')
  } finally {
    get.mockRestore()
    set.mockRestore()
  }
  await user.click(toggle())
  await waitFor(() => expect(localStorage.getItem(preference)).toBe('zh'))
})
