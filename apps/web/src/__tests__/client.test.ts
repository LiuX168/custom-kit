import { describe, expect, it, vi } from 'vitest'
import { allPages, api, ApiError } from '../api/client'

describe('FastAPI errors', () => {
  it('keeps the server detail, code and status on a failed approval', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json(
      { error_code: 'privacy_violation', detail: 'Approve this card first.' }, { status: 403 },
    ))
    await expect(api.approveEvidence('c1', { privacy_status: 'approved_sanitized' }))
      .rejects.toMatchObject({ name: 'ApiError', message: 'Approve this card first.', code: 'privacy_violation', status: 403 })
  })

  it('explains validation failures without echoing rejected text', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({
      detail: [{ loc: ['body', 'raw_content'], msg: 'String too short', input: 'private' }],
    }, { status: 422 }))
    await expect(api.createJD({ title: 'Engineer', raw_content: 'private' })).rejects.toMatchObject({
      message: 'raw_content — String too short', status: 422,
    })
  })

  it('handles broken proxies, malformed responses and offline connections', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response('<html>Proxy error</html>', { status: 502 }))
      .mockResolvedValueOnce(new Response('<html>wrong base</html>'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await expect(api.status()).rejects.toThrow(/HTTP 502/)
    await expect(api.status()).rejects.toThrow(/未收到有效的 JSON/)
    await expect(api.status()).rejects.toThrow(/无法连接到 API/)
  })

  it('exposes a PDF rendering error before starting a download', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({
      error_code: 'pdf_render', detail: 'Install Chrome, Chromium or Edge.',
    }, { status: 503 }))
    await expect(api.download('r', 'pdf')).rejects.toBeInstanceOf(ApiError)
  })
})

describe('route and payload mapping', () => {
  it('handles IDs, query parameters, optional filters, and empty 204 responses', async () => {
    vi.mocked(fetch).mockImplementation(async (_url, init) =>
      init?.method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json([]))
    await api.status()
    await api.auditLogs({ tier: 'local_sensitive', limit: 10, offset: 0 })
    await api.listRules(false)
    await api.listJDs({ role_category: 'sdet', location: 'Remote' })
    await api.profile('C++ / QA')
    await api.listEvidence({ privacy_status: 'local_only', source_type: undefined })
    await api.metricPrompts('a/b')
    await api.listResumes({ target_jd_id: 'j1' })
    await api.listQuestions({ resume_version_id: 'r', category: 'jd_gap' })
    await expect(api.deleteJD('job 1')).resolves.toBeUndefined()
    expect(vi.mocked(fetch).mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
      ['/api/v1/system/status', 'GET'],
      ['/api/v1/system/audit-logs?tier=local_sensitive&limit=10&offset=0', 'GET'],
      ['/api/v1/privacy/rules?enabled_only=false', 'GET'],
      ['/api/v1/jds?role_category=sdet&location=Remote&lang=zh', 'GET'],
      ['/api/v1/jds/profile?role_category=C%2B%2B+%2F+QA&lang=zh', 'GET'],
      ['/api/v1/evidence?privacy_status=local_only', 'GET'],
      ['/api/v1/evidence/a%2Fb/metric-prompts?lang=zh', 'GET'],
      ['/api/v1/resumes?target_jd_id=j1', 'GET'],
      ['/api/v1/interviews?resume_version_id=r&category=jd_gap', 'GET'],
      ['/api/v1/jds/job%201', 'DELETE'],
    ])
  })

  it('uses JSON bodies for writes and distinct target fields on diagnosis and generation', async () => {
    vi.mocked(fetch).mockImplementation(async () => Response.json({}))
    await api.parseJD('j', { use_llm: false })
    await api.batchParseJDs({ jd_ids: ['j'], only_unparsed: true })
    await api.scanGit({ repo_path: 'C:/app' })
    await api.createEvidence({ title: '项目', source_ref: 'local', raw_content: '记录' })
    await api.updateEvidence('e', { metrics: { latency: '80 ms' } })
    await api.approveEvidence('e', { privacy_status: 'approved_sanitized' })
    await api.preview({ text: 'demo' })
    await api.diagnose({ jd_id: 'j' })
    await api.generateResume({ name: 'Sample', target_jd_id: 'j' })
    await api.generateQuestions({ resume_version_id: 'r' })
    await api.practiceQuestion('q', { answer: '回答' })
    await api.saveRetrospective('q', { notes: '复盘' })
    await api.updateQuestion('q', { answer_outline: 'Notes' })
    expect(vi.mocked(fetch).mock.calls.map(([url, init]) => {
      expect(init?.headers).toEqual({ 'Content-Type': 'application/json' })
      return [url, init?.method, JSON.parse(String(init?.body))]
    })).toEqual([
      ['/api/v1/jds/j/parse', 'POST', { use_llm: false }],
      ['/api/v1/jds/batch-parse', 'POST', { jd_ids: ['j'], only_unparsed: true, lang: 'zh' }],
      ['/api/v1/evidence/scan/git', 'POST', { lang: 'zh', repo_path: 'C:/app' }],
      ['/api/v1/evidence', 'POST', { lang: 'zh', title: '项目', source_ref: 'local', raw_content: '记录' }],
      ['/api/v1/evidence/e', 'PATCH', { metrics: { latency: '80 ms' } }],
      ['/api/v1/evidence/e/approval', 'PATCH', { privacy_status: 'approved_sanitized' }],
      ['/api/v1/privacy/preview', 'POST', { text: 'demo' }],
      ['/api/v1/resumes/diagnose', 'POST', { lang: 'zh', jd_id: 'j' }],
      ['/api/v1/resumes/generate', 'POST', { lang: 'zh', name: 'Sample', target_jd_id: 'j' }],
      ['/api/v1/interviews/generate', 'POST', { lang: 'zh', resume_version_id: 'r' }],
      ['/api/v1/interviews/q/practice', 'POST', { lang: 'zh', answer: '回答' }],
      ['/api/v1/interviews/q/retrospective', 'POST', { lang: 'zh', notes: '复盘' }],
      ['/api/v1/interviews/q', 'PATCH', { answer_outline: 'Notes' }],
    ])
  })

  it('paginates beyond the server limit', async () => {
    const load = vi.fn().mockResolvedValueOnce(Array.from({ length: 200 }, (_, n) => n))
      .mockResolvedValueOnce([200, 201])
    expect(await allPages(load)).toHaveLength(202)
    expect(load).toHaveBeenLastCalledWith({ limit: 200, offset: 200 })
  })

  it.each(['https://api.example.test/', 'https://api.example.test/api/v1/'])(
    'uses the configured API base %s for requests and exports', async base => {
      vi.stubEnv('VITE_API_BASE_URL', base)
      vi.resetModules()
      const { api: configured } = await import('../api/client')
      vi.mocked(fetch).mockResolvedValueOnce(Response.json([]))
      await configured.listJDs()
      expect(fetch).toHaveBeenCalledWith('https://api.example.test/api/v1/jds?lang=zh', expect.anything())
      expect(configured.exportUrl('r/42', 'pdf')).toBe('https://api.example.test/api/v1/resumes/r%2F42/export?format=pdf')
    },
  )
})

describe('discovery streams', () => {
  it('decodes split UTF-8, CRLF and multiline data, ignoring comments and unknown events', async () => {
    const bytes = new TextEncoder().encode(': heartbeat\r\nevent: future_event\r\ndata: skip\r\n\r\n'
      + 'event: error\r\ndata: {"detail":"连接中断",\r\ndata: "error_code":"OFFLINE"}')
    const stream = new ReadableStream({
      start(controller) {
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte))
        controller.close()
      },
    })
    vi.mocked(fetch).mockResolvedValueOnce(new Response(stream))
    const listener = vi.fn()
    await api.streamDiscoveryApproval('s/1', { approved: false, lang: 'en' }, listener)
    expect(listener).toHaveBeenCalledExactlyOnceWith({
      event: 'error', data: { detail: '连接中断', error_code: 'OFFLINE' },
    })
    expect(fetch).toHaveBeenCalledWith('/api/v1/discovery/sessions/s%2F1/approve-command/stream',
      expect.objectContaining({
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify({ approved: false, lang: 'en' }),
      }))
  })

  it('distinguishes HTTP errors, malformed frames and an incomplete stream', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json({ detail: 'Session not found' }, { status: 404 }))
      .mockResolvedValueOnce(new Response('event: user\ndata: invalid\n\n'))
      .mockResolvedValueOnce(new Response('event: done\ndata: {}\n\n'))
      .mockResolvedValueOnce(new Response(': heartbeat\n\n'))
      .mockResolvedValueOnce(new Response(null))
    const send = () => api.streamDiscoveryMessage('session', { message: 'Hello' }, vi.fn())
    await expect(send()).rejects.toMatchObject({ status: 404, message: 'Session not found' })
    await expect(send()).rejects.toThrow(/JSON/)
    await expect(send()).rejects.toThrow(/连接中断/)
    await expect(send()).rejects.toThrow(/连接中断/)
    await expect(send()).rejects.toThrow(/连接中断/)
  })

  it('preserves an abort before opening a stream', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(api.streamDiscoveryMessage('s', { message: 'Hello' }, vi.fn(), controller.signal))
      .rejects.toMatchObject({ name: 'AbortError' })
    expect(fetch).not.toHaveBeenCalled()
  })
})
