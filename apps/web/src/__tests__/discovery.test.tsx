import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import App from '../App'
import type {
  DiscoveryEvent, DiscoveryMessage, DiscoverySessionRead, DraftEvidenceCard, SystemStatus,
} from '../api/types'
import { card, job, mockApi, modelStatus, preview, status } from './fixtures'

const providers: SystemStatus = {
  ...status, privacy_and_llm: {
    ...status.privacy_and_llm, cloud_providers: [
      { id: 'openai', label: 'OpenAI', model: 'reasoner', is_default: false, configured: true },
    ],
  },
}
const session: DiscoverySessionRead = {
  id: 's1', title: 'Service work', repo_paths: ['D:/service'], repo_aliases: { service: 'D:/service' },
  author_filter: null, target_jd_id: null, privacy_mode: 'cloud_redacted', llm_provider: null,
  auto_approve_commands: false, status: 'idle', messages: [], draft_cards: [], pending_approval: null,
  created_at: '2026-03-04T09:00:00Z', updated_at: '2026-03-04T09:00:00Z',
}
const draft: DraftEvidenceCard = {
  id: 'd1', repo: 'service', title: 'Faster reports', summary: 'Added a cache for reports.',
  tech_stack: ['Go', 'Redis'], metrics: { latency: '55 ms' }, source_refs: ['reports.go:42', 'commit abc123'],
  saved_evidence_id: null,
}
function message(role: DiscoveryMessage['role'], content: string, extra: Partial<DiscoveryMessage> = {}): DiscoveryMessage {
  return {
    id: role, role, content, tool_name: null, tool_call_id: null, tool_args: null,
    redacted_count: 0, created_at: session.created_at, ...extra,
  }
}

function frame(event: DiscoveryEvent['event'], data: DiscoveryEvent['data']) {
  return `event: ${event}\r\ndata: ${JSON.stringify(data)}\r\n\r\n`
}

const sse = (body: BodyInit) => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
const input = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const sendRoute = 'POST /discovery/sessions/s1/messages/stream'
const approvalRoute = 'POST /discovery/sessions/s1/approve-command/stream'
const saveRoute = 'POST /discovery/sessions/s1/drafts/d1/save'

beforeEach(() => {
  window.history.replaceState(null, '', '/#discovery')
})

it('creates a multi-repo session, retains the form across languages, and persists provider and approval settings', async () => {
  const user = userEvent.setup()
  const created = { ...session }
  const calls = mockApi({
    'GET /system/status': () => providers,
    'POST /discovery/sessions': body => Object.assign(created, body, {
      repo_aliases: { service: 'D:/service', client: 'D:/client' },
    }),
    'PATCH /discovery/sessions/s1': body => Object.assign(created, body),
  })
  render(<App />)
  await screen.findByLabelText('仓库路径 1')
  expect((screen.getByLabelText(/开源\/个人仓库/) as HTMLInputElement).checked).toBe(true)
  expect((screen.getByLabelText('自动允许只读测试命令') as HTMLInputElement).checked).toBe(false)
  input('仓库路径 1', ' D:/service ')
  await user.click(button('添加仓库'))
  await user.click(button('添加仓库'))
  input('仓库路径 3', 'D:/client')
  await user.click(button('移除仓库 2'))
  input('会话名称（选填）', 'Reporting')
  input('按作者筛选（选填）', 'me@example.test')
  await user.selectOptions(screen.getByLabelText(/目标 JD/), job.id)
  await user.click(screen.getByLabelText(/极密仓库/))
  expect(screen.queryByLabelText('推理模型')).toBeNull()
  await user.click(screen.getByLabelText(/闭源敏感仓库/))
  await user.selectOptions(screen.getByLabelText('推理模型'), 'openai')
  await user.click(button('中文 / EN'))
  expect(screen.getByLabelText('Repository path 2')).toBe(screen.getByDisplayValue('D:/client'))
  expect(screen.getByText(/Redact tool output/)).toBeTruthy()
  await user.click(button('Create session'))
  expect(await screen.findByRole('heading', { name: 'Reporting' })).toBeTruthy()
  expect(calls.find(c => c.route === 'POST /discovery/sessions')?.body).toEqual({
    title: 'Reporting', repo_paths: ['D:/service', 'D:/client'], author_filter: 'me@example.test',
    target_jd_id: 'j1', privacy_mode: 'cloud_redacted', llm_provider: 'openai',
    auto_approve_commands: false, lang: 'en',
  })
  expect(screen.getByText('2 repos')).toBeTruthy()
  expect(screen.getByText('client')).toBeTruthy()
  expect(screen.getByText(/Target JD · Platform Engineer/)).toBeTruthy()
  expect(button(/Find project highlights/)).toBeTruthy()
  await user.click(screen.getByLabelText('Auto-approve read-only test commands'))
  await user.selectOptions(screen.getByLabelText('Model provider'), '')
  expect(calls.filter(c => c.route.startsWith('PATCH')).map(c => c.body)).toEqual([
    { auto_approve_commands: true }, { llm_provider: null },
  ])
  expect((screen.getByLabelText('Auto-approve read-only test commands') as HTMLInputElement).checked).toBe(true)
})

it('persists model settings at creation and uses the current overrides on streamed messages and approvals', async () => {
  const user = userEvent.setup()
  const created = { ...session }
  const patch = 'PATCH /discovery/sessions/s1'
  const pending = { tool_call_id: 'test-1', repo: 'service', command: 'npm test', reason: 'Verify the cache' }
  const calls = mockApi({
    'GET /system/status': () => modelStatus,
    'POST /discovery/sessions': body => Object.assign(created, body),
    [patch]: body => Object.assign(created, body),
    [sendRoute]: () => sse(frame('done', Object.assign(created, { pending_approval: pending, status: 'waiting_approval' }))),
    [approvalRoute]: () => sse(frame('done', Object.assign(created, { pending_approval: null, status: 'idle' }))),
  })
  localStorage.setItem('custom-kit-locale', 'en')
  render(<App />)
  await screen.findByLabelText('Repository path 1')
  input('Repository path 1', 'D:/service')
  input('Session title (optional)', 'Service work')
  await user.selectOptions(screen.getByLabelText('Model provider'), 'openai')
  await user.selectOptions(screen.getByLabelText('Model'), 'gpt-5.4')
  await user.selectOptions(screen.getByLabelText('Reasoning effort'), 'high')
  await user.click(button('Create session'))
  await screen.findByRole('heading', { name: session.title })
  expect(calls.find(c => c.route === 'POST /discovery/sessions')?.body).toMatchObject({
    llm_provider: 'openai', llm_model: 'gpt-5.4', reasoning_effort: 'high', privacy_mode: 'cloud_direct',
  })
  expect(screen.getByLabelText<HTMLSelectElement>('Model').value).toBe('gpt-5.4')
  expect(screen.getByLabelText<HTMLSelectElement>('Reasoning effort').value).toBe('high')
  await user.selectOptions(screen.getByLabelText('Model'), 'gpt-5.4-mini')
  await user.selectOptions(screen.getByLabelText('Reasoning effort'), 'xhigh')
  input('Message the discovery agent', 'Find my changes')
  await user.click(button('Send'))
  await screen.findByText(pending.command)
  expect(calls.find(c => c.route === sendRoute)?.body).toEqual({
    message: 'Find my changes', lang: 'en', llm_provider: 'openai', llm_model: 'gpt-5.4-mini', reasoning_effort: 'xhigh',
  })
  await user.selectOptions(screen.getByLabelText('Reasoning effort'), 'none')
  await user.click(button('Decline and continue'))
  await screen.findByLabelText('Message the discovery agent')
  expect(calls.find(c => c.route === approvalRoute)?.body).toEqual({
    approved: false, note: null, lang: 'en', llm_provider: 'openai', llm_model: 'gpt-5.4-mini', reasoning_effort: 'none',
  })
  await user.selectOptions(screen.getByLabelText('Reasoning effort'), '')
  await user.selectOptions(screen.getByLabelText('Model'), '')
  expect(calls.filter(c => c.route === patch).map(c => c.body)).toEqual([
    { llm_model: 'gpt-5.4-mini' }, { reasoning_effort: 'xhigh' }, { reasoning_effort: 'none' },
    { reasoning_effort: null }, { llm_model: null },
  ])
})

it('commits custom IDs once, resets overrides in the provider PATCH and rolls back a rejected switch', async () => {
  const user = userEvent.setup()
  const saved: DiscoverySessionRead = { ...session, llm_provider: 'openai', llm_model: 'gpt-5.4', reasoning_effort: 'xhigh' }
  const patch = 'PATCH /discovery/sessions/s1'
  let reject = true
  const calls = mockApi({
    'GET /system/status': () => modelStatus,
    'GET /discovery/sessions': () => [saved],
    [patch]: body => reject && body.llm_provider ? new Response('', { status: 503 }) : Object.assign(saved, body),
    [sendRoute]: () => sse(frame('done', saved)),
  })
  render(<App />)
  await user.selectOptions(await screen.findByLabelText('模型版本'), '自定义模型…')
  await user.type(screen.getByLabelText('自定义模型名称'), '  custom-v1  ')
  expect(calls.some(c => c.route === patch)).toBe(false)
  await user.keyboard('{Enter}')
  await screen.findByDisplayValue('custom-v1')
  await user.selectOptions(screen.getByLabelText('推理模型'), 'deepseek')
  await screen.findByRole('alert')
  expect(calls.filter(c => c.route === patch).map(c => c.body)).toEqual([
    { llm_model: 'custom-v1' }, { llm_provider: 'deepseek', llm_model: null, reasoning_effort: null },
  ])
  expect(screen.getByLabelText<HTMLSelectElement>('推理模型').value).toBe('openai')
  expect(screen.getByLabelText<HTMLInputElement>('自定义模型名称').value).toBe('custom-v1')
  expect(screen.getByLabelText<HTMLSelectElement>('推理强度').value).toBe('xhigh')
  reject = false
  await user.selectOptions(screen.getByLabelText('推理模型'), 'deepseek')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.queryByLabelText('自定义模型名称')).toBeNull()
  expect(screen.getByLabelText<HTMLSelectElement>('模型版本').value).toBe('')
  expect(screen.getByLabelText<HTMLSelectElement>('推理强度').value).toBe('')
  input('发送给挖掘助手的消息', '分析测试')
  await user.click(button('发送'))
  expect(calls.find(c => c.route === sendRoute)?.body).toEqual({ message: '分析测试', lang: 'zh', llm_provider: 'deepseek' })
})

it('hides and excludes cloud overrides for local-only creation and turns even with stale session settings', async () => {
  const user = userEvent.setup()
  const local: DiscoverySessionRead = {
    ...session, privacy_mode: 'local_only', llm_provider: 'openai', llm_model: 'stale', reasoning_effort: 'high',
  }
  const calls = mockApi({
    'GET /system/status': () => modelStatus,
    'POST /discovery/sessions': () => local,
    [sendRoute]: () => sse(frame('done', local)),
  })
  render(<App />)
  await screen.findByLabelText('仓库路径 1')
  input('仓库路径 1', 'D:/service')
  await user.selectOptions(screen.getByLabelText('推理模型'), 'openai')
  await user.selectOptions(screen.getByLabelText('模型版本'), 'gpt-5.4')
  await user.selectOptions(screen.getByLabelText('推理强度'), 'xhigh')
  await user.click(screen.getByLabelText(/极密仓库/))
  const hidden = () => {
    for (const name of ['推理模型', '模型版本', '推理强度']) expect(screen.queryByLabelText(name)).toBeNull()
  }
  hidden()
  await user.click(button('创建会话'))
  await screen.findByRole('heading', { name: session.title })
  hidden()
  expect(calls.find(c => c.route === 'POST /discovery/sessions')?.body).toEqual({
    title: null, repo_paths: ['D:/service'], author_filter: null, target_jd_id: null,
    privacy_mode: 'local_only', llm_provider: null, auto_approve_commands: false, lang: 'zh',
  })
  input('发送给挖掘助手的消息', '核实提交')
  await user.click(button('发送'))
  expect(calls.find(c => c.route === sendRoute)?.body).toEqual({ message: '核实提交', lang: 'zh' })
})

it('previews a settings change, blocks turns while saving and rolls back a rejected PATCH', async () => {
  const user = userEvent.setup()
  let finish!: (response: Response) => void
  const pending = new Promise<Response>(resolve => { finish = resolve })
  mockApi({
    'GET /discovery/sessions': () => [session],
    'PATCH /discovery/sessions/s1': () => pending,
  })
  render(<App />)
  const auto = await screen.findByLabelText<HTMLInputElement>('自动允许只读测试命令')
  input('发送给挖掘助手的消息', 'Check billing')
  await user.click(auto)
  expect(auto.checked).toBe(true)
  expect(auto.disabled).toBe(true)
  expect(button('发送').hasAttribute('disabled')).toBe(true)
  await act(async () => finish(new Response('', { status: 503 })))
  expect((await screen.findByRole('alert')).textContent).toContain('503')
  expect(auto.checked).toBe(false)
  expect(auto.disabled).toBe(false)
  expect(button('发送').hasAttribute('disabled')).toBe(false)
})

it('shows paired tools, bounded output, redactions and live drafts before replacing the turn with the done snapshot', async () => {
  const user = userEvent.setup()
  let stream!: ReadableStreamDefaultController<Uint8Array>
  const calls = mockApi({
    'GET /discovery/sessions': () => [session],
    [sendRoute]: () => sse(new ReadableStream({ start(controller) { stream = controller } })),
  })
  render(<App />)
  const prompt = '梳理核心架构与我主导的模块'
  await user.click(await screen.findByRole('button', { name: prompt }))
  const composer = screen.getByLabelText('发送给挖掘助手的消息')
  expect(composer).toBe(screen.getByDisplayValue(prompt))
  fireEvent.keyDown(composer, { key: 'Enter', ctrlKey: true })
  await screen.findByText('正在探查代码库…')
  expect(calls.at(-1)).toMatchObject({ route: sendRoute, body: { message: prompt, lang: 'zh' } })
  const question = message('user', prompt)
  const tool = { tool_call_id: 'read-1', tool_name: 'read_file' }
  const call = message('tool_call', '', { ...tool, tool_args: { repo: 'service', path: 'reports.go' } })
  const output = message('tool_result', '处理报表 [ORG]' + 'x'.repeat(3000) + 'LAST_LINE',
    { ...tool, redacted_count: 2 })
  const reply = message('assistant', '发现了缓存优化。\n请确认你的贡献。')
  const encoder = new TextEncoder()
  await act(async () => {
    const bytes = encoder.encode(': keepalive\r\n\r\n' + frame('user', question) + frame('tool_call', call)
      + frame('tool_result', output) + frame('draft_card', draft))
    for (let offset = 0; offset < bytes.length; offset += 13) stream.enqueue(bytes.slice(offset, offset + 13))
  })
  expect(await screen.findByText('已脱敏 2 处')).toBeTruthy()
  expect(screen.getByText('service · reports.go')).toBeTruthy()
  await user.click(screen.getByText('read_file'))
  expect(screen.getByText(/处理报表 \[ORG\]/).textContent?.length).toBeLessThan(2500)
  expect(screen.queryByText(/LAST_LINE/)).toBeNull()
  expect(screen.getByRole('heading', { name: draft.title })).toBeTruthy()
  expect(button('保存到证据母库').hasAttribute('disabled')).toBe(true)
  await act(async () => {
    stream.enqueue(encoder.encode(frame('assistant', reply) + frame('done', {
      ...session, messages: [question, call, output, reply], draft_cards: [draft],
    })))
    stream.close()
  })
  expect((await screen.findByText(/发现了缓存优化/)).textContent).toBe(reply.content)
  expect(screen.queryByText('正在探查代码库…')).toBeNull()
  expect(screen.getAllByText('read_file')).toHaveLength(1)
  expect(screen.getAllByText(prompt)).toHaveLength(1)
  expect(screen.getAllByText(draft.title)).toHaveLength(1)
  expect(button('保存到证据母库').hasAttribute('disabled')).toBe(false)
})

it.each([true, false])('pauses for a command decision and resumes the same turn (approved=%s)', async approved => {
  const user = userEvent.setup()
  const question = message('user', 'Check the tests')
  const pending = { tool_call_id: 'test-1', repo: 'service', command: 'npm test -- --run', reason: 'Verify the cache' }
  const tool = { tool_call_id: pending.tool_call_id, tool_name: 'run_safe_command' }
  const call = message('tool_call', '', { ...tool, tool_args: { repo: pending.repo, command: pending.command } })
  const result = message('tool_result', approved ? '24 passed' : 'User declined', tool)
  const reply = message('assistant', approved ? 'All tests passed.' : 'I will use the existing results.')
  const calls = mockApi({
    'GET /discovery/sessions': () => [session],
    [sendRoute]: () => sse(frame('user', question) + frame('tool_call', call) + frame('approval_required', pending)
      + frame('done', { ...session, messages: [question, call], pending_approval: pending, status: 'waiting_approval' })),
    [approvalRoute]: () => sse(frame('tool_result', result) + frame('assistant', reply)
      + frame('done', { ...session, messages: [question, call, result, reply] })),
  })
  localStorage.setItem('custom-kit-locale', 'en')
  render(<App />)
  const composer = await screen.findByLabelText('Message the discovery agent')
  input('Message the discovery agent', question.content)
  fireEvent.keyDown(composer, { key: 'Enter', metaKey: true })
  const command = await screen.findByText(pending.command, { selector: 'code' })
  const approval = within(command.closest('section')!)
  expect(approval.getByText(pending.repo)).toBeTruthy()
  expect(approval.getByText(/Verify the cache/)).toBeTruthy()
  expect(calls.some(c => c.route === approvalRoute)).toBe(false)
  input('Note (optional)', 'Use the unit suite')
  await user.click(button(approved ? 'Approve and run' : 'Decline and continue'))
  expect(await screen.findByText(reply.content)).toBeTruthy()
  expect(calls.filter(c => c.route === approvalRoute).map(c => c.body)).toEqual([
    { approved, note: 'Use the unit suite', lang: 'en' },
  ])
  expect(screen.queryByText('Review command')).toBeNull()
  expect(screen.getByLabelText('Message the discovery agent')).toBeTruthy()
  await user.click(screen.getByText('run_safe_command'))
  expect(screen.getByText(result.content)).toBeTruthy()
})

it.each([true, false])('promotes a draft once and opens pending review (edit=%s)', async edit => {
  const user = userEvent.setup()
  const calls = mockApi({
    'GET /discovery/sessions': () => [{ ...session, draft_cards: [draft] }],
    [saveRoute]: () => ({ evidence: card, redaction: preview, metric_prompts: [] }),
  })
  render(<App />)
  const drafts = within(await screen.findByRole('region', { name: '证据草稿' }))
  for (const value of [draft.title, draft.summary, draft.repo, ...draft.tech_stack, '55 ms', ...draft.source_refs]) {
    expect(drafts.getByText(value)).toBeTruthy()
  }
  if (edit) {
    await user.click(button('编辑草稿'))
    input('证据标题', 'Cache migration')
    input('摘要', 'I implemented the cache.')
    input('技术栈', 'Go，Redis, SQL, Go')
    input('指标名称', 'p99')
    input('实测值', '60 ms')
    await user.click(button('添加自定义指标'))
    fireEvent.change(screen.getAllByLabelText('指标名称')[1], { target: { value: 'p99' } })
    fireEvent.change(screen.getAllByLabelText('实测值')[1], { target: { value: '70 ms' } })
    await user.click(button('保存到证据母库'))
    expect((await screen.findByRole('alert')).textContent).toContain('不能重复')
    expect(calls.some(c => c.route === saveRoute)).toBe(false)
    await user.click(button('移除第 2 个指标'))
  }
  await user.click(button('保存到证据母库'))
  expect(await screen.findByText('已入库（待审核）')).toBeTruthy()
  expect(calls.filter(c => c.route === saveRoute).map(c => c.body)).toEqual([edit ? {
    title: 'Cache migration', summary: 'I implemented the cache.', tech_stack: ['Go', 'Redis', 'SQL'],
    metrics: { p99: '60 ms' }, lang: 'zh',
  } : { lang: 'zh' }])
  expect(drafts.getByRole('heading', { name: edit ? 'Cache migration' : draft.title })).toBeTruthy()
  expect(screen.queryByText('保存到证据母库')).toBeNull()
  const review = drafts.getByRole('link', { name: '查看待审核卡片' })
  expect(review.getAttribute('href')).toBe('#evidence/pending_review')
  await user.click(review)
  await screen.findByText(card.title)
  expect(calls.find(c => c.route === 'GET /evidence')?.params.get('privacy_status')).toBe('pending_review')
})

it('cancels an open stream and restores only drafts persisted by the server', async () => {
  const user = userEvent.setup()
  const cancel = vi.fn()
  const question = message('user', 'Find work')
  const calls = mockApi({
    'GET /discovery/sessions': () => [session],
    'GET /discovery/sessions/s1': () => ({ ...session, messages: [question] }),
    [sendRoute]: () => sse(new ReadableStream({
      start(controller) { controller.enqueue(new TextEncoder().encode(frame('user', question) + frame('draft_card', draft))) },
      cancel,
    })),
  })
  render(<App />)
  await screen.findByText('从哪里开始？')
  input('发送给挖掘助手的消息', question.content)
  await user.click(button('发送'))
  await screen.findByText(draft.title)
  const signal = vi.mocked(fetch).mock.calls.at(-1)?.[1]?.signal
  expect(signal?.aborted).toBe(false)
  await user.click(button('取消'))
  await screen.findByText(/已停止接收结果/)
  expect(signal?.aborted).toBe(true)
  expect(cancel).toHaveBeenCalledOnce()
  expect(calls.at(-1)?.route).toBe('GET /discovery/sessions/s1')
  expect(screen.queryByText(draft.title)).toBeNull()
  expect(screen.getByText(question.content)).toBeTruthy()
  expect(screen.queryByText('正在探查代码库…')).toBeNull()
})

it('keeps provider errors visible after done and translates them without replaying the turn', async () => {
  const user = userEvent.setup()
  const question = message('user', 'Explore')
  const calls = mockApi({
    'GET /discovery/sessions': () => [session],
    [sendRoute]: () => sse(frame('user', question) + frame('error', {
      detail: 'Provider unavailable', error_code: 'LLM_PROVIDER_ERROR',
    }) + frame('done', { ...session, messages: [question] })),
  })
  render(<App />)
  await screen.findByText('从哪里开始？')
  input('发送给挖掘助手的消息', question.content)
  await user.click(button('发送'))
  expect((await screen.findByRole('alert')).textContent).toContain('模型调用失败')
  expect(screen.getByText(question.content)).toBeTruthy()
  await user.click(button('中文 / EN'))
  expect(screen.getByRole('alert').textContent).toBe('Provider unavailable')
  expect(calls.filter(c => c.route === sendRoute)).toHaveLength(1)
})

it('switches saved sessions, hides cloud controls locally and confirms deletion before removing a session', async () => {
  const user = userEvent.setup()
  const local = { ...session, id: 's2', title: 'Local work', privacy_mode: 'local_only', draft_cards: [draft] }
  const calls = mockApi({
    'GET /system/status': () => providers,
    'GET /discovery/sessions': () => [session, local],
    'DELETE /discovery/sessions/s2': () => new Response(null, { status: 204 }),
  })
  render(<App />)
  await screen.findByLabelText('推理模型')
  await user.click(button(/^Local work/))
  expect(screen.queryByLabelText('推理模型')).toBeNull()
  expect(screen.getByText(draft.title)).toBeTruthy()
  await user.click(button('删除 Local work'))
  expect(calls.some(c => c.route.startsWith('DELETE'))).toBe(false)
  await user.click(button('确认删除'))
  await waitFor(() => expect(screen.queryByText('Local work')).toBeNull())
  expect(screen.getByLabelText('推理模型')).toBeTruthy()
  expect(screen.queryByText(draft.title)).toBeNull()
  await user.click(button('新建挖掘会话'))
  expect(screen.getByLabelText('仓库路径 1')).toBeTruthy()
  await user.click(button('取消'))
  expect(screen.getByRole('heading', { name: session.title })).toBeTruthy()
})
