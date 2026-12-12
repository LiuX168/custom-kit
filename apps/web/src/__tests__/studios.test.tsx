import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it } from 'vitest'
import App from '../App'
import { card, job, mockApi, question, resume, status } from './fixtures'

beforeEach(() => localStorage.setItem('custom-kit-locale', 'en'))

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
  expect(calls.find(c => c.route === 'POST /resumes/diagnose')?.body).toEqual({ lang: 'en', jd_id: 'j1' })
  await user.click(screen.getByRole('button', { name: 'Role category' }))
  expect(screen.queryByText('50% match')).toBeNull()
  await user.type(screen.getByLabelText('Role category'), 'backend')
  await user.type(screen.getByLabelText('Version name'), 'Backend v2')
  await user.type(screen.getByLabelText('Candidate name'), 'Casey')
  await user.type(screen.getByLabelText('Contact line'), 'Remote')
  await user.click(screen.getByRole('button', { name: 'Generate resume' }))
  await screen.findByRole('heading', { name: 'Backend v2' })
  expect(calls.find(c => c.route === 'POST /resumes/generate')?.body).toEqual({
    lang: 'en', name: 'Backend v2', candidate_name: 'Casey', contact_line: 'Remote', role_category: 'backend', use_llm: false,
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
    lang: 'en', resume_version_id: 'r2', use_llm: true, count: 5,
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
  fireEvent.change(screen.getByRole('textbox', { name: 'Outline and notes' }), { target: { value: 'Keep metrics handy.' } })
  expect(screen.getByRole('button', { name: 'Save retrospective' }).hasAttribute('disabled')).toBe(true)
  await user.click(screen.getByRole('button', { name: 'Save notes' }))
  expect(await screen.findByText('Saved')).toBeTruthy()
  expect(calls.find(c => c.route === 'PATCH /interviews/q1')?.body).toEqual({ answer_outline: 'Keep metrics handy.' })
})

it('scores each turn, shows STAR feedback and restarts after the last follow-up', async () => {
  const user = userEvent.setup()
  const route = 'POST /interviews/q1/practice'
  const calls = mockApi({
    [route]: body => {
      const next = question.follow_up_chain[Number(body.follow_up_index)] ?? null
      return {
        score: 85, star_coverage: { situation: true, task: false, action: true, result: true },
        strengths: ['Quantified impact.'], gaps: ['Explain the goal.'],
        next_follow_up: next, is_complete: next === null, used_llm: body.use_llm,
      }
    },
  })
  window.history.replaceState(null, '', '/#interviews')
  render(<App />)
  await user.click(await screen.findByRole('button', { name: 'Mock practice' }))
  const evaluate = () => screen.getByRole('button', { name: 'Evaluate answer' })
  expect(evaluate().hasAttribute('disabled')).toBe(true)
  for (let step = 0; step <= question.follow_up_chain.length; step++) {
    const field = screen.getByLabelText('Your answer')
    expect((field as HTMLTextAreaElement).value).toBe('')
    if (step === 1) await user.click(screen.getByLabelText(/Share your redacted answer/))
    fireEvent.change(field, { target: { value: ` My answer ${step} ` } })
    await user.click(evaluate())
    expect(calls.at(-1)?.route).toBe(route)
    expect(calls.at(-1)?.body).toEqual({
      lang: 'en', answer: `My answer ${step}`, follow_up_index: step, use_llm: step > 0,
    })
    if (step < question.follow_up_chain.length) {
      expect(await screen.findByText(question.follow_up_chain[step])).toBeTruthy()
    }
    expect(screen.getByText('Score 85/100')).toBeTruthy()
    expect(screen.getByText(step ? 'With model coaching' : 'Local rubric')).toBeTruthy()
  }
  expect(screen.getByLabelText('STAR coverage').textContent).toContain('task missing')
  expect(screen.getByLabelText('STAR coverage').textContent).toContain('action covered')
  expect(screen.getByText('Quantified impact.')).toBeTruthy()
  expect(screen.getByText('Explain the goal.')).toBeTruthy()
  expect(screen.getByText('Practice complete')).toBeTruthy()
  expect(screen.queryByLabelText('Your answer')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Start over' }))
  expect(screen.getByLabelText('Your answer')).toBeTruthy()
  expect(screen.queryByText('Score 85/100')).toBeNull()
  expect(screen.getByText('Follow-up 0 of 3')).toBeTruthy()
})

it('retains the draft and current prompt when evaluation fails', async () => {
  const user = userEvent.setup()
  const calls = mockApi({
    'POST /interviews/q1/practice': () => Response.json({ detail: 'Please retry.' }, { status: 503 }),
  })
  window.history.replaceState(null, '', '/#interviews')
  render(<App />)
  await user.click(await screen.findByRole('button', { name: 'Reveal follow-up' }))
  await user.click(screen.getByRole('button', { name: 'Mock practice' }))
  await user.type(screen.getByLabelText('Your answer'), 'Short deadline')
  await user.click(screen.getByRole('button', { name: 'Evaluate answer' }))
  expect((await screen.findByRole('alert')).textContent).toContain('Please retry.')
  expect(calls.at(-1)?.body).toEqual({ lang: 'en', answer: 'Short deadline', follow_up_index: 1, use_llm: false })
  expect(screen.getByDisplayValue('Short deadline')).toBeTruthy()
  expect(screen.getByText(question.follow_up_chain[0])).toBeTruthy()
})

it('appends redacted notes and links a newly captured metric to the pending review queue', async () => {
  const user = userEvent.setup()
  const route = 'POST /interviews/q1/retrospective'
  const outline = question.answer_outline + '\n\nRetrospective\nImproved [ORG] latency.'
  const pending = { ...card, source_type: 'metric_interview', title: 'Interview retrospective' }
  const calls = mockApi({
    [route]: body => ({
      question: { ...question, answer_outline: outline },
      created_evidence: body.save_to_evidence ? pending : null,
    }),
    'GET /evidence': () => [pending],
  })
  window.history.replaceState(null, '', '/#interviews')
  render(<App />)
  await user.click(await screen.findByText('Answer outline & retrospective notes'))
  const submit = screen.getByRole('button', { name: 'Save retrospective' })
  const notes = () => screen.getByLabelText('Retrospective notes') as HTMLTextAreaElement
  await user.type(notes(), 'Improved Acme latency.')
  await user.click(submit)
  expect(await screen.findByText('Retrospective saved')).toBeTruthy()
  expect(notes().value).toBe('')
  expect((screen.getByLabelText('Outline and notes') as HTMLTextAreaElement).value).toBe(outline)
  expect(screen.queryByRole('link', { name: 'Review pending card' })).toBeNull()
  expect(calls.at(-1)?.body).toEqual({
    lang: 'en', notes: 'Improved Acme latency.', captured_metrics: {}, save_to_evidence: false,
  })
  await user.type(notes(), 'Verified in production.')
  await user.click(screen.getByLabelText('Save to Evidence Vault for review'))
  await user.click(screen.getByRole('button', { name: 'Add custom metric' }))
  await user.type(screen.getByLabelText(/Metric name/), ' latency ')
  await user.click(submit)
  expect((screen.getByLabelText('Measured value') as HTMLInputElement).validity.valueMissing).toBe(true)
  expect(calls.filter(call => call.route === route)).toHaveLength(1)
  await user.type(screen.getByLabelText('Measured value'), ' 45 ms ')
  await user.click(submit)
  const link = await screen.findByRole('link', { name: 'Review pending card' })
  expect(notes().value).toBe('')
  expect(screen.queryByLabelText('Metric name')).toBeNull()
  expect(calls.at(-1)?.body).toEqual({
    lang: 'en', notes: 'Verified in production.', captured_metrics: { latency: '45 ms' }, save_to_evidence: true,
  })
  expect(link.getAttribute('href')).toBe('#evidence/pending_review')
  await user.click(link)
  expect(await screen.findByRole('heading', { name: pending.title })).toBeTruthy()
  expect(calls.at(-1)?.params.get('privacy_status')).toBe('pending_review')
})

it('lets the user select a configured cloud provider when Use LLM is enabled', async () => {
  const user = userEvent.setup()
  const calls = mockApi({
    'GET /system/status': () => ({
      ...status,
      privacy_and_llm: {
        ...status.privacy_and_llm,
        cloud_providers: [
          { id: 'deepseek', label: 'DeepSeek', model: 'deepseek-chat', configured: false, is_default: false },
          { id: 'openai', label: 'OpenAI', model: 'gpt-4o-mini', configured: true, is_default: true },
        ],
      },
    }),
    'POST /resumes/generate': body => ({ ...resume, ...body, id: 'r3' }),
  })
  window.history.replaceState(null, '', '/#resumes')
  render(<App />)
  await screen.findByRole('option', { name: /Platform Engineer/ })
  expect(screen.queryByLabelText('Model provider')).toBeNull()
  await user.click(screen.getByLabelText(/Use LLM/))
  const select = screen.getByLabelText('Model provider') as HTMLSelectElement
  const deepseekOption = screen.getByRole('option', { name: /DeepSeek/ }) as HTMLOptionElement
  expect(deepseekOption.disabled).toBe(true)
  await user.selectOptions(select, 'openai')
  await user.click(screen.getByRole('button', { name: 'Generate resume' }))
  await screen.findByRole('heading', { name: 'Platform Engineer' })
  expect(calls.find(c => c.route === 'POST /resumes/generate')?.body).toMatchObject({
    use_llm: true,
    llm_provider: 'openai',
  })
})
