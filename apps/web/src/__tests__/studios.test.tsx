import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'
import App from '../App'
import { card, job, mockApi, question, resume } from './fixtures'

it('reveals the linked evidence on demand and exposes all three export formats', async () => {
  const user = userEvent.setup()
  const calls = mockApi()
  window.history.replaceState(null, '', '/#resumes')
  render(<App />)
  expect(await screen.findByText('Reduced latency.')).toBeTruthy()
  const badge = screen.getByRole('button', { name: 'Evidence e1' })
  expect(calls.some(call => call.route === 'GET /evidence/e1')).toBe(false)
  await user.click(badge)
  expect(await screen.findByText(card.sanitized_summary)).toBeTruthy()
  expect(screen.getByText('55 ms')).toBeTruthy()
  expect(screen.queryByText(card.source_ref)).toBeNull()
  expect(badge.getAttribute('aria-expanded')).toBe('true')
  await user.click(badge)
  expect(screen.queryByText(card.sanitized_summary)).toBeNull()
  for (const [name, format] of [['HTML preview', 'html'], ['Markdown', 'markdown'], ['ATS PDF', 'pdf']]) {
    const link = screen.getByRole('link', { name })
    expect(link.getAttribute('href')).toBe('/api/v1/resumes/r1/export?format=' + format)
  }
  await user.click(screen.getByRole('button', { name: 'Markdown' }))
  expect(screen.getByText(resume.content_markdown)).toBeTruthy()
})

it('falls back to Markdown for a legacy payload and reports failed exports', async () => {
  const user = userEvent.setup()
  mockApi({
    'GET /resumes': () => [{ ...resume, structured_payload: {} }],
    'GET /resumes/r1/export': () => Response.json({ detail: 'PDF rendering unavailable.' }, { status: 503 }),
  })
  window.history.replaceState(null, '', '/#resumes')
  render(<App />)
  expect(await screen.findByText(resume.content_markdown)).toBeTruthy()
  await user.click(screen.getByRole('link', { name: 'ATS PDF' }))
  expect((await screen.findByRole('alert')).textContent).toContain('PDF rendering unavailable.')
})

it('diagnoses one JD, reports skipped evidence, and generates a role-based version', async () => {
  const user = userEvent.setup()
  const calls = mockApi({
    'POST /resumes/diagnose': () => ({
      target_label: job.title, match_score: 50, matched_skills: ['SQL'], missing_skills: ['Redis'],
      skipped_unapproved_count: 2, used_evidence_ids: ['e1'], recommendations: ['Confirm metrics.'],
    }),
    'POST /resumes/generate': body => ({ ...resume, ...body, id: 'r2' }),
  })
  window.history.replaceState(null, '', '/#resumes')
  render(<App />)
  await screen.findByRole('option', { name: /Platform Engineer/ })
  await user.click(screen.getByRole('button', { name: 'Run diagnosis' }))
  expect(await screen.findByText('50% match')).toBeTruthy()
  expect(screen.getByText('Skipped 2 unapproved evidence cards.')).toBeTruthy()
  expect(screen.getByText('Confirm metrics.')).toBeTruthy()
  expect(screen.getByText('SQL')).toBeTruthy()
  expect(screen.getByText('Redis')).toBeTruthy()
  expect(calls.find(c => c.route === 'POST /resumes/diagnose')?.body).toEqual({ jd_id: 'j1' })
  await user.click(screen.getByRole('button', { name: 'Role category' }))
  expect(screen.queryByText('50% match')).toBeNull()
  await user.type(screen.getByLabelText('Role category'), 'backend')
  await user.type(screen.getByLabelText('Version name'), 'Backend v2')
  await user.type(screen.getByLabelText('Candidate name'), 'Casey')
  await user.type(screen.getByLabelText('Contact line'), 'Remote')
  await user.click(screen.getByRole('button', { name: 'Generate resume' }))
  await screen.findByRole('heading', { name: 'Backend v2' })
  expect(calls.find(c => c.route === 'POST /resumes/generate')?.body).toEqual({
    name: 'Backend v2', candidate_name: 'Casey', contact_line: 'Remote', role_category: 'backend', use_llm: false,
  })
  await user.click(screen.getByRole('button', { name: /Platform v1/ }))
  expect(screen.getByRole('heading', { name: 'Platform v1' })).toBeTruthy()
})

it('generates and filters questions by resume, reveals one follow-up at a time and saves notes', async () => {
  const user = userEvent.setup()
  const calls = mockApi({
    'GET /resumes': () => [resume, { ...resume, id: 'r2', name: 'Backend v2' }],
    'GET /interviews': () => [],
    'POST /interviews/generate': () => [
      question, { ...question, id: 'q2', question: 'How would you test it?', category: 'reliability_testing' },
    ],
    'PATCH /interviews/q1': body => ({ ...question, ...body }),
  })
  window.history.replaceState(null, '', '/#interviews')
  render(<App />)
  await screen.findByText('No questions for this version')
  await user.selectOptions(screen.getByLabelText(/Resume version/), 'r2')
  await waitFor(() => expect(calls.at(-1)?.params.get('resume_version_id')).toBe('r2'))
  await user.click(screen.getByLabelText(/Use LLM/))
  await user.click(screen.getByRole('button', { name: 'Generate questions' }))
  await screen.findByText(question.question)
  expect(calls.find(c => c.route === 'POST /interviews/generate')?.body).toEqual({
    resume_version_id: 'r2', use_llm: true, count: 5,
  })
  await user.selectOptions(screen.getByLabelText(/Category/), 'project_deep_dive')
  expect(screen.queryByRole('heading', { name: 'How would you test it?' })).toBeNull()
  expect(screen.queryByText('Which constraints?')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Reveal follow-up' }))
  expect(screen.getByText('Which constraints?')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: 'Next follow-up' }))
  expect(screen.getByText('What changed?')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: 'Next follow-up' }))
  expect(screen.getByText('How did you verify it?')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: 'Start over' }))
  await user.click(screen.getAllByText('Answer outline & retrospective notes')[0])
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Keep metrics handy.' } })
  await user.click(screen.getByRole('button', { name: 'Save notes' }))
  expect(await screen.findByText('Saved')).toBeTruthy()
  expect(calls.find(c => c.route === 'PATCH /interviews/q1')?.body).toEqual({ answer_outline: 'Keep metrics handy.' })
})
