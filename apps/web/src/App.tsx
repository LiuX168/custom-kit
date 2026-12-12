import { useEffect, useState } from 'react'
import {
  BriefcaseBusiness, FileText, FolderLock, FolderSearch, Languages, LayoutGrid, Menu, MessagesSquare,
  RefreshCw, Server, ShieldCheck, X,
} from 'lucide-react'
import { api } from './api/client'
import { CloudProvidersProvider } from './components/ui'
import { useLoad } from './hooks'
import { I18nProvider, useI18n } from './i18n'
import { Overview } from './views/Overview'
import { Jobs } from './views/Jobs'
import { Discovery } from './views/Discovery'
import { Evidence } from './views/Evidence'
import { Privacy } from './views/Privacy'
import { Resumes } from './views/Resumes'
import { Interviews } from './views/Interviews'

const groups = [
  { label: 'workspace', links: [
    { id: 'overview', icon: LayoutGrid },
    { id: 'jobs', icon: BriefcaseBusiness },
    { id: 'discovery', icon: FolderSearch },
    { id: 'evidence', icon: FolderLock },
  ] },
  { label: 'preparation', links: [
    { id: 'resumes', icon: FileText },
    { id: 'interviews', icon: MessagesSquare },
  ] },
  { label: 'system', links: [
    { id: 'privacy', icon: ShieldCheck },
  ] },
] as const

function readRoute() {
  const [id, option] = window.location.hash.slice(1).split('/')
  const page = groups.flatMap(group => group.links.map(link => link.id)).find(key => key === id)
  return { page: page ?? 'overview', option }
}

export default function App() {
  return <I18nProvider><Workbench /></I18nProvider>
}

function Workbench() {
  const { locale, setLocale, t: { nav } } = useI18n()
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

  useEffect(() => { document.title = nav[page] + ' · custom-kit' }, [page, nav])

  return (
    <div className="min-h-dvh lg:pl-[238px]">
      <a className="sr-only z-50 bg-white p-3 focus:not-sr-only focus:absolute" href="#main"
        onClick={event => { event.preventDefault(); document.getElementById('main')?.focus() }}>
        {nav.skip}
      </a>
      <aside className="sticky top-0 z-20 flex flex-col border-b bg-white lg:fixed lg:bottom-0 lg:left-0 lg:w-[238px] lg:border-r lg:border-b-0">
        <div className="flex items-center justify-between px-5 py-3.5 lg:px-6 lg:pt-7 lg:pb-9">
          <a href="#overview" onClick={() => setMenu(false)}
            className="flex items-center gap-2.5 text-[1.26rem] font-bold tracking-[-.055em] text-ink">
            <img src="/mark.svg" width="34" height="34" alt="" />
            custom-kit
          </a>
          <button type="button" className="icon-btn lg:hidden" aria-label={nav.menu}
            aria-expanded={menu} aria-controls="navigation" onClick={() => setMenu(!menu)}>
            {menu ? <X size={21} /> : <Menu size={21} />}
          </button>
        </div>
        <div id="navigation" className={`${menu ? 'flex' : 'hidden'} max-h-[calc(100dvh-64px)] flex-1 flex-col justify-between overflow-y-auto px-4 lg:flex lg:max-h-none`}>
          <nav aria-label={nav.main} className="space-y-7 py-2 lg:py-0">
            {groups.map(group => (
              <div key={group.label}>
                <p className="eyebrow mb-2.5 px-3">{nav[group.label]}</p>
                <div className="space-y-1">
                  {group.links.map(({ id, icon: Icon }) => (
                    <a key={id} href={`#${id}`} onClick={() => setMenu(false)}
                      aria-current={page === id ? 'page' : undefined} className="nav-link">
                      <Icon size={18} />{nav[id]}
                    </a>
                  ))}
                </div>
              </div>
            ))}
          </nav>
          <footer className="mt-8 mb-5 space-y-4 border-t pt-4">
            <button type="button" title={nav.switchLanguage} aria-label="中文 / EN"
              className="btn w-full gap-2.5 py-2" onClick={() => setLocale(locale === 'zh' ? 'en' : 'zh')}>
              <Languages size={16} className="text-muted" />
              <span lang="zh-CN" className={locale === 'zh' ? 'font-semibold text-accent' : 'text-muted'}>中文</span>
              <span className="text-slate-400">/</span>
              <span lang="en" className={locale === 'en' ? 'font-semibold text-accent' : 'text-muted'}>EN</span>
            </button>
            <div className="flex items-center justify-between gap-1 px-2">
              <div>
                <div className="flex items-center gap-2 text-[.82rem] font-medium text-ink" role="status">
                  <span className={`dot ${status ? 'bg-emerald-600' : system.error ? 'bg-red-500' : 'bg-gray-400'}`} />
                  {status ? nav.connected : system.error ? nav.unavailable : nav.connecting}
                </div>
                <p className="mt-1 text-xs text-muted">
                  {status ? `v${status.version} · ${nav.environment[status.environment]}` : 'custom-kit API'}
                </p>
              </div>
              {status ? <Server size={18} className="text-muted" /> :
                <button className="icon-btn" type="button" aria-label={nav.retry} onClick={system.reload} disabled={system.busy}>
                  <RefreshCw size={16} />
                </button>}
            </div>
          </footer>
        </div>
      </aside>
      {menu && <button type="button" aria-label={nav.dismiss} onClick={() => setMenu(false)}
        className="fixed inset-0 z-10 bg-slate-950/25 lg:hidden" />}
      <CloudProvidersProvider providers={status?.privacy_and_llm.cloud_providers ?? []}>
        <main id="main" tabIndex={-1} className="mx-auto flex w-full max-w-[1420px] flex-col gap-5 px-4 py-6 outline-none sm:gap-6 sm:px-7 sm:py-8 xl:px-10 xl:py-10 2xl:px-14">
          {page === 'overview' && <Overview system={system} />}
          {page === 'jobs' && <Jobs showForm={option === 'add'} />}
          {page === 'discovery' && <Discovery />}
          {page === 'evidence' && <Evidence option={option} />}
          {page === 'privacy' && <Privacy />}
          {page === 'resumes' && <Resumes />}
          {page === 'interviews' && <Interviews initialResume={option} />}
        </main>
      </CloudProvidersProvider>
    </div>
  )
}
