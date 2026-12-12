import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import App from '../App'
import { job, mockApi, preview, profile, status } from './fixtures'

beforeEach(() => localStorage.setItem('custom-kit-locale', 'en'))

it('shows live posture, workspace totals and audit metadata and navigates all six views', async () => {
  const user = userEvent.setup()
  mockApi({
    'GET /system/audit-logs': () => [{
      id: 'a1', task_name: 'resume_tailor', tier: 'cloud_reasoning', provider: 'mock',
      model: 'reasoner', sanitized_approved: true, prompt_tokens: 8, completion_tokens: 5,
      total_tokens: 13, created_at: '2026-03-04T09:00:00Z',
    }],
  })
  render(<App />)
  expect(await screen.findByText('Strict mode on')).toBeTruthy()
  expect(screen.getByText('Healthy')).toBeTruthy()
  expect(screen.getByText('mock-local:coder')).toBeTruthy()
  expect(screen.getByText('mock-cloud:reasoner')).toBeTruthy()
  expect(await screen.findByText('resume tailor')).toBeTruthy()
  const vault = screen.getByRole('link', { name: /Evidence cards/ })
  expect(await within(vault).findByText('1')).toBeTruthy()
  const nav = within(screen.getByRole('navigation'))
  for (const page of ['JD Inbox', 'Evidence Vault', 'Privacy Firewall', 'Resume Studio', 'Interview Studio', 'Overview']) {
    const link = nav.getByRole('link', { name: page })
    await user.click(link)
    expect(await screen.findByRole('heading', { level: 1, name: page })).toBeTruthy()
    expect(link.getAttribute('aria-current')).toBe('page')
  }
})

it('does not present sensitive routing as local when strict mode is disabled', async () => {
  mockApi({
    'GET /system/status': () => ({
      ...status, database_ok: false, privacy_and_llm: { ...status.privacy_and_llm, privacy_strict_mode: false },
    }),
  })
  render(<App />)
  expect(await screen.findByText('Strict mode off')).toBeTruthy()
  expect(screen.getByText('Locality not enforced')).toBeTruthy()
  expect(screen.getByText('Unavailable')).toBeTruthy()
})

it('recovers from a failed status check without claiming the database is healthy', async () => {
  const user = userEvent.setup()
  let online = false
  mockApi({ 'GET /system/status': () => online ? status : new Response('', { status: 503 }) })
  render(<App />)
  expect((await screen.findByRole('alert')).textContent).toContain('503')
  expect(screen.queryByText('Healthy')).toBeNull()
  online = true
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('Healthy')).toBeTruthy()
})

it('uses category-specific JD weights and refreshes saved skills on local parse', async () => {
  const user = userEvent.setup()
  const calls = mockApi({
    'GET /jds/profile': (_, params) => params.get('role_category') === 'backend'
      ? profile : { ...profile, top_skills: [] },
    'POST /jds/j1/parse': () => ({
      jd: { ...job, parsed_skills: ['SQL'] },
      parsed: { summary: 'Manage databases', skills: ['SQL'], responsibilities: [], must_have_skills: [], nice_to_have_skills: [] },
      used_llm: false,
    }),
  })
  window.history.replaceState(null, '', '/#jobs')
  render(<App />)
  await screen.findByText(job.title)
  await user.selectOptions(screen.getByLabelText('Filter role category'), 'backend')
  const meter = await screen.findByRole('meter', { name: 'Redis' })
  expect(meter.getAttribute('aria-valuenow')).toBe('75')
  expect(meter.firstElementChild?.getAttribute('style')).toContain('75%')
  expect(screen.getByText('3 / 4')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: 'Parse JD' }))
  expect(await screen.findByText('Manage databases')).toBeTruthy()
  expect(screen.getByText('SQL')).toBeTruthy()
  expect(calls.find(call => call.route === 'POST /jds/j1/parse')?.body).toEqual({ use_llm: false })
})

it('adds tagged jobs, requires confirmation before deletion and handles 204', async () => {
  const user = userEvent.setup()
  const calls = mockApi({
    'GET /jds': () => [],
    'POST /jds': body => ({ ...job, ...body }),
    'DELETE /jds/j1': () => new Response(null, { status: 204 }),
  })
  window.history.replaceState(null, '', '/#jobs/add')
  render(<App />)
  await user.type(screen.getByLabelText('Job title'), 'Developer')
  await user.type(screen.getByLabelText('Job description'), 'Build software with Python')
  await user.type(screen.getByLabelText('Tags'), 'Python, API, Python')
  await user.click(screen.getByRole('button', { name: 'Save JD' }))
  await screen.findByText('Developer')
  expect(calls.find(c => c.route === 'POST /jds')?.body).toMatchObject({ tags: ['Python', 'API'], role_category: 'sdet' })
  await user.click(screen.getByRole('button', { name: 'Delete Developer' }))
  expect(calls.some(c => c.route.startsWith('DELETE'))).toBe(false)
  await user.click(screen.getByRole('button', { name: 'Confirm delete' }))
  expect(await screen.findByText('No jobs here yet')).toBeTruthy()
})

it('saves dictionary rules and reruns live previews after regex, enabled and delete changes', async () => {
  const user = userEvent.setup()
  const rule = { id: 'p1', pattern: 'Example', replacement: '[ORG]', is_regex: false, enabled: true }
  const calls = mockApi({
    'POST /privacy/rules': body => ({ ...rule, ...body }),
    'PATCH /privacy/rules/p1': body => Object.assign(rule, body),
    'POST /privacy/preview': () => preview,
    'DELETE /privacy/rules/p1': () => new Response(null, { status: 204 }),
  })
  window.history.replaceState(null, '', '/#privacy')
  render(<App />)
  await user.type(screen.getByLabelText('Pattern'), 'Example')
  fireEvent.change(screen.getByLabelText('Replacement'), { target: { value: '[ORG]' } })
  await user.click(screen.getByRole('button', { name: 'Add rule' }))
  await user.click(await screen.findByLabelText('Regex for Example'))
  await user.click(screen.getByLabelText('Enabled for Example'))
  expect(calls.filter(c => c.route.startsWith('PATCH')).map(c => c.body)).toEqual([{ is_regex: true }, { enabled: false }])
  fireEvent.change(screen.getByLabelText('Test text'), { target: { value: preview.original_text } })
  expect(await screen.findByText('2 findings')).toBeTruthy()
  expect(screen.getAllByText('custom')).toHaveLength(2)
  await user.click(screen.getByRole('button', { name: 'Delete Example' }))
  await user.click(screen.getByRole('button', { name: 'Confirm delete' }))
  expect(await screen.findByText('No custom rules')).toBeTruthy()
  await waitFor(() => expect(calls.filter(c => c.route === 'POST /privacy/preview')).toHaveLength(2))
  await user.click(screen.getByRole('button', { name: 'Clear text' }))
  expect(screen.queryByText('2 findings')).toBeNull()
})

it('discards a late redaction response after the user clears sensitive text', async () => {
  vi.useFakeTimers()
  try {
    let finish!: (value: typeof preview) => void
    const pending = new Promise<typeof preview>(resolve => { finish = resolve })
    const calls = mockApi({ 'POST /privacy/preview': () => pending })
    window.history.replaceState(null, '', '/#privacy')
    render(<App />)
    fireEvent.change(screen.getByLabelText('Test text'), { target: { value: preview.original_text } })
    await act(() => vi.advanceTimersByTimeAsync(400))
    expect(calls.some(call => call.route === 'POST /privacy/preview')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Clear text' }))
    await act(async () => { finish(preview); await vi.advanceTimersByTimeAsync(1) })
    expect(screen.queryByText('Original text')).toBeNull()
    expect(screen.queryByText('Example')).toBeNull()
  } finally {
    vi.useRealTimers()
  }
})
