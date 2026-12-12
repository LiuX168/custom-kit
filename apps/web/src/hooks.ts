import { useEffect, useEffectEvent, useReducer, useState } from 'react'

function message(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Please retry.'
}

// A changed filter invalidates both the displayed data and any earlier request.
export function useLoad<T>(load: () => Promise<T>, key = '', delay = 0) {
  const [revision, reload] = useReducer(n => n + 1, 0)
  const [state, setState] = useState<{ key: string; data?: T; error?: string; busy: boolean }>({
    key, busy: true,
  })
  const read = useEffectEvent(load)

  useEffect(() => {
    let current = true
    setState(previous => ({ key, data: previous.key === key ? previous.data : undefined, busy: true }))
    const run = () => {
      read().then(
        data => { if (current) setState({ key, data, busy: false }) },
        error => { if (current) setState({ key, error: message(error), busy: false }) },
      )
    }
    const timer = delay ? setTimeout(run, delay) : undefined
    if (!delay) run()
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [key, revision, delay])

  function update(change: (data: T) => T) {
    setState(previous => previous.key !== key || previous.data === undefined
      ? previous
      : { ...previous, data: change(previous.data) })
  }

  const view: typeof state = state.key === key ? state : { key, busy: true }
  return { ...view, reload, update }
}

export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (error) {
      setError(message(error))
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run }
}
