import type { FormEvent } from 'react'
import { api } from '../api/client'
import type { ResumeBullet, ResumeVersionRead, StructuredResumePayload } from '../api/types'
import { useAction } from '../hooks'
import { useI18n } from '../i18n'
import { ResumeBullets } from './ResumeBullets'
import { ErrorNotice, splitList, textField } from './ui'

function editedPayload(payload: StructuredResumePayload, fields: FormData) {
  const next = {
    ...payload,
    target_title: textField(fields, 'target_title'),
    summary: textField(fields, 'summary'),
  }
  function commaList(name: string, previous: string[]) {
    const value = textField(fields, name)
    return value === previous.join(', ') ? previous : splitList(value)
  }
  const groups = payload.skill_groups
  if (groups?.some(group => group.skills.length)) {
    const edited = groups.map((group, i) => ({
      ...group,
      category: textField(fields, 'category.' + i),
      skills: commaList('skills.' + i, group.skills),
    }))
    next.skill_groups = edited
    if (edited.some((group, i) => group.skills !== groups[i].skills)) {
      next.skills = [...new Set(edited.flatMap(group => group.skills))]
    }
  } else {
    next.skills = commaList('skills', payload.skills)
  }

  function bullets(items: ResumeBullet[], index: number) {
    const texts = fields.getAll('bullet.' + index)
    return items.map((bullet, i) => ({ ...bullet, text: String(texts[i]).trim() }))
  }
  // PATCH validates both representations and rebuilds sections from edited projects.
  // Send a one-sided edit so the server can identify the source of each violation.
  if (payload.projects?.length) {
    next.projects = payload.projects.map((project, i) => {
      const edited = { ...project, title: textField(fields, 'title.' + i), bullets: bullets(project.bullets, i) }
      // Keep absent fields absent on older versions, but allow existing values to be cleared.
      for (const key of ['role_or_context', 'period', 'summary'] as const) {
        const value = textField(fields, key + '.' + i)
        if (value || project[key] !== undefined) edited[key] = value
      }
      const stack = commaList('tech_stack.' + i, project.tech_stack ?? [])
      if (stack.length || project.tech_stack) edited.tech_stack = stack
      return edited
    })
  } else {
    next.sections = payload.sections.map((section, i) => ({ ...section, bullets: bullets(section.bullets, i) }))
  }
  return next
}

export function ResumeEditor({ resume, payload, onUpdate, onCancel }: {
  resume: ResumeVersionRead
  payload: StructuredResumePayload
  onUpdate: (updated: ResumeVersionRead) => void
  onCancel: () => void
}) {
  const { t: { common, resume: copy, discovery } } = useI18n()
  const save = useAction()
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    save.run(async () => {
      const updated = await api.updateResume(resume.id, {
        name: textField(fields, 'name'),
        structured_payload: editedPayload(payload, fields),
      })
      onUpdate(updated)
    })
  }

  return (
    <form className="stack border-t pt-4" aria-label={copy.edit} autoComplete="off" onSubmit={submit}>
      <p className="help">{copy.editHint}</p>
      <fieldset disabled={save.busy} className="stack">
        <div className="field-row">
          <label className="field">{copy.version}
            <input name="name" maxLength={200} required pattern=".*\S.*" autoFocus defaultValue={resume.name} />
          </label>
          <label className="field">{copy.targetTitle}
            <input name="target_title" defaultValue={payload.target_title} />
          </label>
        </div>
        <label className="field">{copy.summary}
          <textarea name="summary" rows={4} defaultValue={payload.summary} />
        </label>
        <section className="stack gap-3 border-t pt-4">
          {payload.skill_groups?.some(group => group.skills.length) ? payload.skill_groups.map((group, i) =>
            <fieldset className="field-row sm:grid-cols-[1fr_2fr]" key={i} aria-label={group.category || copy.skills}>
              <label className="field">{copy.skillCategory}
                <input name={'category.' + i} defaultValue={group.category} />
              </label>
              <label className="field">{copy.skills}
                <input name={'skills.' + i} defaultValue={group.skills.join(', ')} />
              </label>
            </fieldset>) :
            <label className="field">{copy.skills}
              <input name="skills" defaultValue={payload.skills.join(', ')} />
            </label>}
          <p className="help">{copy.skillHint}</p>
        </section>
        {payload.projects?.length ? payload.projects.map((project, i) =>
          <fieldset className="stack border-t pt-4" key={i} aria-label={project.title || copy.projects}>
            <label className="field">{copy.projectTitle}
              <input name={'title.' + i} defaultValue={project.title} />
            </label>
            <div className="field-row">
              <label className="field">{copy.projectRole}
                <input name={'role_or_context.' + i} defaultValue={project.role_or_context} />
              </label>
              <label className="field">{copy.projectPeriod}
                <input name={'period.' + i} defaultValue={project.period} />
              </label>
            </div>
            <label className="field">{copy.projectSummary}
              <textarea name={'summary.' + i} rows={2} defaultValue={project.summary} />
            </label>
            <label className="field">{copy.projectStack}
              <input name={'tech_stack.' + i} defaultValue={project.tech_stack?.join(', ')} placeholder={discovery.stackHint} />
            </label>
            <ResumeBullets bullets={project.bullets} editGroup={i} />
          </fieldset>) : payload.sections.map((section, i) =>
            <fieldset className="stack border-t pt-4" key={i} aria-label={section.heading}>
              <h3>{section.heading}</h3>
              <ResumeBullets bullets={section.bullets} editGroup={i} />
            </fieldset>)}
      </fieldset>
      <ErrorNotice error={save.error} />
      <div className="actions justify-end border-t pt-4">
        <button type="button" className="btn" onClick={onCancel} disabled={save.busy}>{common.cancel}</button>
        <button className="btn primary" disabled={save.busy}>{save.busy ? common.saving : common.save}</button>
      </div>
    </form>
  )
}
