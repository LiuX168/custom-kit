import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'
import App from '../App'
import { job, mockApi, modelStatus, profile, resume } from './fixtures'

function openPage(page: string, routes: Parameters<typeof mockApi>[0] = {}, language = 'en') {
  const user = userEvent.setup()
  const calls = mockApi({ 'GET /system/status': () => modelStatus, ...routes })
  window.history.replaceState(null, '', '/#' + page)
  localStorage.setItem('custom-kit-locale', language)
  render(<App />)
  return { user, posts: (path: string) => calls.filter(c => c.route === 'POST ' + path).map(c => c.body) }
}

const select = (name: string) => screen.getByLabelText<HTMLSelectElement>(name)
const options = (name: string) => Array.from(select(name).options, option => option.text)
const generate = '/resumes/generate'
const openAI = { llm_provider: 'openai', llm_model: 'gpt-5.4', reasoning_effort: 'high' }

it('submits a preset and a trimmed custom model with explicit reasoning levels for tailored resumes', async () => {
  let id = 1
  const { user, posts } = openPage('resumes', {
    ['POST ' + generate]: body => ({ ...resume, ...body, id: 'r' + ++id }),
  })
  await screen.findByRole('option', { name: /Platform Engineer/ })
  await user.click(screen.getByLabelText(/Use LLM/))
  await user.selectOptions(select('Model provider'), 'openai')
  expect(options('Model')).toEqual(['Default (gpt-5.4-mini)', 'gpt-5.4', 'gpt-5.4-mini', 'Custom model…'])
  expect(options('Reasoning effort')).toEqual(['Default (medium)', 'None', 'Minimal', 'Low', 'Medium', 'High', 'Extra high'])
  const submit = () => user.click(screen.getByRole('button', { name: 'Generate resume' }))
  await user.selectOptions(select('Model'), 'gpt-5.4')
  await user.selectOptions(select('Reasoning effort'), 'high')
  await submit()
  expect(posts(generate)[0]).toMatchObject({ use_llm: true, ...openAI })
  await user.selectOptions(select('Model'), 'Custom model…')
  await user.type(screen.getByLabelText('Custom model name'), '  custom-deployment  ')
  await user.selectOptions(select('Reasoning effort'), 'xhigh')
  await submit()
  expect(posts(generate)[1]).toMatchObject({
    use_llm: true, llm_provider: 'openai', llm_model: 'custom-deployment', reasoning_effort: 'xhigh',
  })
})

it('uses the configured default profile without sending defaults and distinguishes none from an unset effort', async () => {
  let id = 1
  const { user, posts } = openPage('resumes', {
    ['POST ' + generate]: () => ({ ...resume, id: 'r' + ++id }),
  })
  await screen.findByRole('option', { name: /Platform Engineer/ })
  await user.click(screen.getByLabelText(/Use LLM/))
  expect(select('Model provider').value).toBe('')
  expect(select('Model').selectedOptions[0].text).toBe('Default (gpt-5.4-mini)')
  const submit = () => user.click(screen.getByRole('button', { name: 'Generate resume' }))
  await submit()
  await user.selectOptions(select('Reasoning effort'), 'none')
  await submit()
  await user.selectOptions(select('Reasoning effort'), '')
  await user.selectOptions(select('Model provider'), 'openai')
  await submit()
  const expected = {
    name: job.title, target_jd_id: job.id, candidate_name: 'Candidate', contact_line: '',
    lang: 'en', use_llm: true, include_exemplars: true, review_pass: false,
  }
  expect(posts(generate)).toEqual([expected, { ...expected, reasoning_effort: 'none' }, { ...expected, llm_provider: 'openai' }])
})

it('changes provider presets and resets custom models and effort across languages', async () => {
  const { user, posts } = openPage('interviews', { 'POST /interviews/generate': () => [] }, 'zh')
  await user.click(await screen.findByLabelText(/使用大语言模型/))
  await user.selectOptions(select('推理模型'), 'openai')
  expect(options('推理强度')).toEqual(['默认 (medium)', '关闭', '极简', '低', '中', '高', '极高'])
  await user.selectOptions(select('模型版本'), '自定义模型…')
  await user.type(screen.getByLabelText('自定义模型名称'), 'deployment')
  await user.selectOptions(select('推理强度'), 'xhigh')
  await user.click(screen.getByRole('button', { name: '中文 / EN' }))
  expect(screen.getByDisplayValue('deployment')).toBeTruthy()
  expect(select('Reasoning effort').value).toBe('xhigh')
  await user.selectOptions(select('Model provider'), 'deepseek')
  expect(screen.queryByLabelText('Custom model name')).toBeNull()
  expect(options('Model')).toEqual(['Default (deepseek-chat)', 'deepseek-chat', 'deepseek-reasoner', 'Custom model…'])
  expect(options('Reasoning effort')).toEqual(['Default (high)', 'High'])
  expect(select('Model').value).toBe('')
  expect(select('Reasoning effort').value).toBe('')
  await user.click(screen.getByRole('button', { name: 'Generate questions' }))
  expect(posts('/interviews/generate')).toEqual([
    { lang: 'en', count: 5, resume_version_id: 'r1', use_llm: true, llm_provider: 'deepseek' },
  ])
})

it('uses the same settings for single and batch JD parsing and excludes all overrides when disabled', async () => {
  const { user, posts } = openPage('jobs', {
    'POST /jds/j1/parse': () => ({
      jd: job, used_llm: true,
      parsed: { summary: 'API role', skills: ['Python'], responsibilities: [], must_have_skills: [], nice_to_have_skills: [] },
    }),
    'POST /jds/batch-parse': () => ({ processed_count: 1, updated_jd_ids: [job.id], profile }),
  })
  await screen.findByText(job.title)
  const toggle = screen.getByLabelText('Use LLM to parse redacted JDs')
  await user.click(toggle)
  await user.selectOptions(select('Model provider'), 'openai')
  await user.selectOptions(select('Model'), 'Custom model…')
  await user.type(screen.getByLabelText('Custom model name'), '  ')
  for (const name of ['Parse JD', 'Batch analyze']) {
    expect(screen.getByRole<HTMLButtonElement>('button', { name }).disabled).toBe(true)
  }
  await user.selectOptions(select('Model'), 'gpt-5.4')
  await user.selectOptions(select('Reasoning effort'), 'high')
  await user.click(screen.getByRole('button', { name: 'Parse JD' }))
  await screen.findByText('API role')
  await user.click(screen.getByRole('button', { name: 'Batch analyze' }))
  await screen.findByText('Analyzed 1 JD')
  expect(posts('/jds/batch-parse')).toEqual([{ lang: 'en', use_llm: true, ...openAI }])
  await user.click(toggle)
  expect(screen.queryByLabelText('Model')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Parse JD' }))
  expect(posts('/jds/j1/parse')).toEqual([{ use_llm: true, ...openAI }, { use_llm: false }])
})

it('hides unsupported efforts and does not use an unconfigured default profile', async () => {
  const { user, posts } = openPage('interviews', {
    'GET /system/status': () => ({
      ...modelStatus, privacy_and_llm: {
        ...modelStatus.privacy_and_llm,
        cloud_providers: modelStatus.privacy_and_llm.cloud_providers!.map(item => item.is_default
          ? { ...item, configured: false }
          : { ...item, supported_efforts: [], reasoning_effort: null }),
      },
    }),
    'POST /interviews/generate': () => [],
  })
  await user.click(await screen.findByLabelText(/Share reviewed projects/))
  expect(screen.queryByLabelText('Model')).toBeNull()
  expect(screen.queryByLabelText('Reasoning effort')).toBeNull()
  expect(screen.getByRole<HTMLOptionElement>('option', { name: /OpenAI/ }).disabled).toBe(true)
  await user.selectOptions(select('Model provider'), 'deepseek')
  expect(screen.queryByLabelText('Reasoning effort')).toBeNull()
  await user.selectOptions(select('Model'), 'deepseek-chat')
  await user.click(screen.getByRole('button', { name: 'Generate questions' }))
  expect(posts('/interviews/generate')).toEqual([{
    lang: 'en', count: 5, resume_version_id: 'r1', use_llm: true, llm_provider: 'deepseek', llm_model: 'deepseek-chat',
  }])
})

it('keeps question generation and practice model settings independent', async () => {
  const { user, posts } = openPage('interviews', {
    'POST /interviews/generate': () => [],
    'POST /interviews/q1/practice': () => ({
      score: 92, star_coverage: { situation: true, task: true, action: true, result: true },
      strengths: [], gaps: [], next_follow_up: null, is_complete: true, used_llm: true,
    }),
  })
  await user.click(await screen.findByLabelText(/Share reviewed projects/))
  await user.selectOptions(select('Model provider'), 'openai')
  await user.selectOptions(select('Model'), 'gpt-5.4')
  await user.selectOptions(select('Reasoning effort'), 'high')
  await user.click(screen.getByRole('button', { name: 'Mock practice' }))
  const practice = within(screen.getByRole('article'))
  await user.click(practice.getByLabelText(/extra coaching/))
  await user.selectOptions(practice.getByLabelText('Model provider'), 'deepseek')
  await user.selectOptions(practice.getByLabelText('Model'), 'deepseek-reasoner')
  await user.selectOptions(practice.getByLabelText('Reasoning effort'), 'high')
  await user.type(practice.getByLabelText('Your answer'), 'I added a cache.')
  await user.click(practice.getByRole('button', { name: 'Evaluate answer' }))
  expect(posts('/interviews/q1/practice')).toEqual([{
    lang: 'en', answer: 'I added a cache.', follow_up_index: 0, use_llm: true,
    llm_provider: 'deepseek', llm_model: 'deepseek-reasoner', reasoning_effort: 'high',
  }])
  await user.click(screen.getByRole('button', { name: 'Generate questions' }))
  expect(posts('/interviews/generate')).toEqual([{ lang: 'en', count: 5, resume_version_id: 'r1', use_llm: true, ...openAI }])
})

it('lists the API mode and active effort for the cloud tier and each provider in Overview', async () => {
  const { user } = openPage('overview')
  const tier = await screen.findByText('gpt-5.4-mini')
  const openai = screen.getByText(/OpenAI · gpt-5.4-mini/)
  for (const item of [tier.parentElement!, openai]) {
    expect(within(item).getByText('Responses API')).toBeTruthy()
    expect(within(item).getByText('Reasoning effort (medium)')).toBeTruthy()
  }
  const deepseek = within(screen.getByText(/DeepSeek · deepseek-chat/))
  expect(deepseek.getByText('Chat Completions')).toBeTruthy()
  expect(deepseek.getByText('Reasoning effort (high)')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: '中文 / EN' }))
  expect(screen.getAllByText('推理强度 (medium)')).toHaveLength(2)
})
