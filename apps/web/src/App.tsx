import { useEffect, useState } from 'react'
import {
  BriefcaseBusiness, FileText, FolderLock, LayoutGrid, Menu, MessagesSquare,
  RefreshCw, Server, ShieldCheck, X,
} from 'lucide-react'
import { api } from './api/client'
import { useLoad } from './hooks'
import { Overview } from './views/Overview'
import { Jobs } from './views/Jobs'
import { Evidence } from './views/Evidence'
import { Privacy } from './views/Privacy'
import { Resumes } from './views/Resumes'
import { Interviews } from './views/Interviews'

const groups = [
  { label: 'Workspace', links: [
    { id: 'overview', label: 'Overview', icon: LayoutGrid },
    { id: 'jobs', label: 'JD Inbox', icon: BriefcaseBusiness },
    { id: 'evidence', label: 'Evidence Vault', icon: FolderLock },
  ] },
  { label: 'Preparation', links: [
    { id: 'resumes', label: 'Resume Studio', icon: FileText },
    { id: 'interviews', label: 'Interview Studio', icon: MessagesSquare },
  ] },
  { label: 'System', links: [
    { id: 'privacy', label: 'Privacy Firewall', icon: ShieldCheck },
  ] },
]

function readRoute() {
  const [id, option] = window.location.hash.slice(1).split('/')
  const page = groups.flatMap(group => group.links).find(link => link.id === id)
  return { page: page ?? groups[0].links[0], option }
}

export default function App() {
  const [{ page, option }, setRoute] = useState(readRoute)
  const [menu, setMenu] = useState(false)
  const system = useLoad(api.status)
  const status = system.data

  useEffect(() => {
    function navigate() {
      setRoute(readRoute())
      setMenu(false)
      document.documentElement.scrollTop = 0
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') setMenu(false)
    }
    window.addEventListener('hashchange', navigate)
    window.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('hashchange', navigate)
      window.removeEventListener('keydown', escape)
    }
  }, [])

  useEffect(() => { document.title = page.label + ' · custom-kit' }, [page])

  return (
    <div className="min-h-dvh lg:pl-[238px]">
      <a className="sr-only z-50 bg-white p-3 focus:not-sr-only focus:absolute" href="#main"
        onClick={event => { event.preventDefault(); document.getElementById('main')?.focus() }}>
        Skip to content
      </a>
      <aside className="sticky top-0 z-20 flex flex-col border-b bg-white lg:fixed lg:bottom-0 lg:left-0 lg:w-[238px] lg:border-r lg:border-b-0">
        <div className="flex items-center justify-between px-5 py-3.5 lg:px-6 lg:pt-7 lg:pb-9">
          <a href="#overview" onClick={() => setMenu(false)}
            className="flex items-center gap-2.5 text-[1.26rem] font-bold tracking-[-.055em] text-ink">
            <img src="/mark.svg" width="34" height="34" alt="" />
            custom-kit
          </a>
          <button type="button" className="icon-btn lg:hidden" aria-label="Toggle navigation"
            aria-expanded={menu} aria-controls="navigation" onClick={() => setMenu(!menu)}>
            {menu ? <X size={21} /> : <Menu size={21} />}
          </button>
        </div>
        <div id="navigation" className={`${menu ? 'flex' : 'hidden'} max-h-[calc(100dvh-64px)] flex-1 flex-col justify-between overflow-y-auto px-4 lg:flex lg:max-h-none`}>
          <nav aria-label="Main" className="space-y-7 py-2 lg:py-0">
            {groups.map(group => (
              <div key={group.label}>
                <p className="eyebrow mb-2.5 px-3">{group.label}</p>
                <div className="space-y-1">
                  {group.links.map(({ id, label, icon: Icon }) => (
                    <a key={id} href={`#${id}`} onClick={() => setMenu(false)}
                      aria-current={page.id === id ? 'page' : undefined} className="nav-link">
                      <Icon size={18} />{label}
                    </a>
                  ))}
                </div>
              </div>
            ))}
          </nav>
          <div className="mt-8 mb-5 flex items-center justify-between gap-1 border-t px-2 pt-5">
            <div>
              <div className="flex items-center gap-2 text-[.82rem] font-medium text-ink" role="status">
                <span className={`dot ${status ? 'bg-emerald-600' : system.error ? 'bg-red-500' : 'bg-gray-400'}`} />
                {status ? 'API connected' : system.error ? 'API unavailable' : 'Connecting…'}
              </div>
              <p className="mt-1 text-xs text-muted">
                {status ? `v${status.version} · ${status.environment}` : 'custom-kit API'}
              </p>
            </div>
            {status ? <Server size={18} className="text-muted" /> :
              <button className="icon-btn" type="button" aria-label="Retry API connection" onClick={system.reload} disabled={system.busy}>
                <RefreshCw size={16} />
              </button>}
          </div>
        </div>
      </aside>
      {menu && <button type="button" aria-label="Dismiss menu" onClick={() => setMenu(false)}
        className="fixed inset-0 z-10 bg-slate-950/25 lg:hidden" />}
      <main id="main" tabIndex={-1} className="mx-auto flex w-full max-w-[1420px] flex-col gap-5 px-4 py-6 outline-none sm:gap-6 sm:px-7 sm:py-8 xl:px-10 xl:py-10 2xl:px-14">
        {page.id === 'overview' && <Overview system={system} />}
        {page.id === 'jobs' && <Jobs showForm={option === 'add'} />}
        {page.id === 'evidence' && <Evidence option={option} />}
        {page.id === 'privacy' && <Privacy />}
        {page.id === 'resumes' && <Resumes />}
        {page.id === 'interviews' && <Interviews initialResume={option} />}
      </main>
    </div>
  )
}
