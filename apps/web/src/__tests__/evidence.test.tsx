import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it } from 'vitest'
import App from '../App'
import { card, mockApi, preview } from './fixtures'

beforeEach(() => localStorage.setItem('custom-kit-locale', 'en'))

it('requires an explicit approval, supports local only, and removes changed cards from a filtered list', async () => {
  const user = userEvent.setup()
  let current = card
  const calls = mockApi({
    'GET /evidence': (_, params) => {
      const status = params.get('privacy_status')
      return !status || status === current.privacy_status ? [current] : []
    },
    'PATCH /evidence/e1/approval': body => { current = { ...current, ...body }; return current },
  })
  window.history.replaceState(null, '', '/#evidence/pending_review')
  render(<App />)
  await screen.findByText(card.title)
  expect(calls.some(call => call.route.startsWith('PATCH'))).toBe(false)
  await user.click(screen.getByRole('button', { name: 'Approve sanitized' }))
  expect(await screen.findByText('No cards with this status')).toBeTruthy()
  await user.selectOptions(screen.getByLabelText('Privacy status'), 'approved_sanitized')
  await screen.findByText(card.title)
  await user.click(screen.getByRole('button', { name: 'Keep local only' }))
  await screen.findByText('No cards with this status')
  await user.selectOptions(screen.getByLabelText('Privacy status'), 'local_only')
  await user.click(await screen.findByRole('button', { name: 'Return to review' }))
  expect(calls.filter(c => c.route === 'PATCH /evidence/e1/approval').map(c => c.body)).toEqual([
    { privacy_status: 'approved_sanitized' }, { privacy_status: 'local_only' }, { privacy_status: 'pending_review' },
  ])
  expect(calls.filter(c => c.route === 'GET /evidence').map(c => c.params.get('privacy_status')))
    .toEqual(['pending_review', 'approved_sanitized', 'local_only'])
})

it('leaves the decision unchanged on a rejected approval', async () => {
  const user = userEvent.setup()
  mockApi({
    'PATCH /evidence/e1/approval': () => Response.json({ error_code: 'conflict', detail: 'Refresh this card.' }, { status: 409 }),
  })
  window.history.replaceState(null, '', '/#evidence')
  render(<App />)
  await user.click(await screen.findByRole('button', { name: 'Approve sanitized' }))
  expect((await screen.findByRole('alert')).textContent).toContain('Refresh this card.')
  expect(screen.getByRole('button', { name: 'Approve sanitized' })).toBeTruthy()
})

it('shows a Git redaction diff with one-time aliases, and discards the original on decision', async () => {
  const user = userEvent.setup()
  const calls = mockApi({
    'GET /evidence': () => [],
    'POST /evidence/scan/git': () => ({ evidence: card, redaction: preview, metric_prompts: [] }),
    'PATCH /evidence/e1/approval': body => ({ ...card, ...body }),
  })
  window.history.replaceState(null, '', '/#evidence')
  render(<App />)
  await user.click(screen.getByRole('link', { name: 'Scan Git' }))
  await user.type(await screen.findByLabelText(/Repository path/), 'C:/repo')
  await user.type(screen.getByLabelText(/Author filter/), 'Lee')
  await user.click(screen.getByRole('button', { name: 'Add one-time alias' }))
  await user.type(screen.getByLabelText('Original term'), 'Example')
  fireEvent.change(screen.getByLabelText('Replacement'), { target: { value: '[ORG]' } })
  await user.click(screen.getByRole('button', { name: 'Scan repository' }))
  expect(await screen.findByText('2 findings')).toBeTruthy()
  expect(calls.find(c => c.route === 'POST /evidence/scan/git')?.body).toEqual({
    lang: 'en', repo_path: 'C:/repo', author_filter: 'Lee', title: null, extra_aliases: { Example: '[ORG]' },
  })
  expect([...document.querySelectorAll('pre')].map(el => el.textContent)).toEqual([preview.original_text, preview.redacted_text])
  expect(document.querySelectorAll('mark')).toHaveLength(4)
  expect(calls.some(call => call.route.startsWith('PATCH'))).toBe(false)
  await user.click(screen.getByRole('button', { name: 'Keep local only' }))
  await waitFor(() => expect(screen.queryByText('Original text')).toBeNull())
})

it('ingests resume text as a document, never as a Git scan', async () => {
  const user = userEvent.setup()
  const calls = mockApi({
    'GET /evidence': () => [],
    'POST /evidence': () => ({ evidence: card, redaction: preview, metric_prompts: [] }),
  })
  window.history.replaceState(null, '', '/#evidence/document')
  render(<App />)
  await user.type(screen.getByLabelText('Evidence title'), 'My work')
  await user.selectOptions(screen.getByLabelText('Source type'), 'existing_resume')
  await user.type(screen.getByLabelText('Source reference'), 'local.md')
  await user.type(screen.getByLabelText('Tech stack'), 'Go, SQL')
  fireEvent.change(screen.getByLabelText('Document or resume text'), { target: { value: preview.original_text } })
  await user.click(screen.getByRole('button', { name: 'Import evidence' }))
  await screen.findByText('2 findings')
  expect(calls.find(c => c.route === 'POST /evidence')?.body).toEqual({
    lang: 'en', title: 'My work', source_type: 'existing_resume', source_ref: 'local.md',
    raw_content: preview.original_text, tech_stack: ['Go', 'SQL'], extra_aliases: {},
  })
})

it('edits approved facts, collects a missing metric and honors the server’s return to review', async () => {
  const user = userEvent.setup()
  const calls = mockApi({
    'GET /evidence': () => [{ ...card, privacy_status: 'approved_sanitized' }],
    'GET /evidence/e1/metric-prompts': () => [
      { metric_key: 'scale', question: 'How many jobs?', rationale: 'Show volume.' },
    ],
    'PATCH /evidence/e1': body => ({ ...card, ...body, privacy_status: 'pending_review' }),
  })
  window.history.replaceState(null, '', '/#evidence')
  render(<App />)
  await user.click(await screen.findByRole('button', { name: 'Edit & add metrics' }))
  expect(screen.queryByRole('button', { name: 'Keep local only' })).toBeNull()
  await user.type(await screen.findByLabelText(/How many jobs/), '800 jobs')
  fireEvent.change(screen.getByLabelText('Sanitized summary'), { target: { value: 'Updated reports.' } })
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  expect(await screen.findByText('Updated reports.')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Approve sanitized' })).toBeTruthy()
  expect(calls.find(c => c.route === 'PATCH /evidence/e1')?.body).toMatchObject({
    metrics: { latency: '55 ms', scale: '800 jobs' }, sanitized_summary: 'Updated reports.',
  })
})
