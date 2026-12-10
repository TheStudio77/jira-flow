// The host's flow over the design-dev template, as rules: which event of the host leads an item's issue to which status
// (the flow table), which statuses only a person sets and how a tests-report decision moves an issue (the tracker), the
// rules a wizard shows; and, from the raw facts of an item (its versions, its code handoff, its code work), the status
// its issue goes to, its summary, its short description and its notes. No Jira, no state: facts in, values out; every
// text a person reads is a key of locales/ (flow.*).
import { labelOf, textOf } from './lang.mjs'

// The flow table: event → status of the template. from — who sets the status, not the host's own event: code — the
// code work was taken; tests — a decision on a tests report; human — a person in Jira (Done — only a person).
const ROWS = [
  ['request', 'Design'],
  ['more', 'Design'],
  ['ready', 'Design Review'],
  ['failed', 'Design'],
  ['main', 'Design Approved'],
  ['approved', 'To Do'],
  ['toCode', 'To Do (Approved)'],
  ['taken', 'In Progress', 'code'],
  ['marked', 'Human Testing'],
  ['testsAccepted', 'Human Testing', 'tests'],
  ['testsRework', 'In Progress', 'tests'],
  ['accepted', 'Done', 'human'],
  ['canceled', 'Backlog'],
]
// A tests-report decision: the statuses it may move an issue out of, and through which it leads it.
const TESTS = { from: ['In Progress', 'AI Testing', 'Human Testing'], accept: ['AI Testing', 'Human Testing'], rework: ['In Progress'] }

// The flow table, the tracker and the wizard's rules in lang; tpl — the template described in lang (describeTemplate).
export function flowOf(tpl, lang) {
  const t = (k) => textOf(`flow.${k}`, lang)
  const events = ROWS.map(([id, to, from]) => ({ event: t(`event.${id}`), studio: t(`state.${id}`), to, act: t(`act.${id}`), ...(from ? { from } : {}) }))
  return {
    events,
    tracker: { statuses: tpl.statuses.map((s) => s.name), person: events.filter((r) => r.from === 'human').map((r) => r.to), tests: TESTS },
    phases: { design: t('phase.design'), dev: t('phase.dev') },
    rules: [[t('rule.issue'), t('rule.issue.text')], [t('rule.summary'), t('rule.summary.text')], [t('rule.body'), t('rule.body.text')], ['Done', tpl.rules[0]]],
  }
}

// One item from its raw facts: { file, section, name, versions: [{ id, status, createdAt, fixing, notes }], main,
// handoff: { id, status, ver, ref, marked, createdAt } | null, work: { task, key, at } | null } — work of the main
// version. The value: where its issue goes (to), what the host shows (studio, next), the issue's summary and body, the
// record's facts and its notes for comments (noteList: { id, text }, an id — to write each note once).
export function itemOf(r, lang) {
  const t = (k, vars) => textOf(`flow.item.${k}`, lang, vars)
  const vers = r.versions
  const main = r.main || null
  const h = r.handoff || null
  const busy = vers.filter((v) => ['queued', 'running'].includes(v.status) || v.fixing)
  const ready = vers.filter((v) => v.status === 'ready')
  const notes = ready.filter((v) => v.id !== main).reduce((n, v) => n + (v.notes || 0), 0)
  // the code work counts only with its task: a work without one (going, ended with nothing) does not move the issue
  const w = r.work?.task ? r.work : null
  const time = (v) => v.createdAt || ''
  let to
  let studio
  let next = ''
  if (h?.status === 'done') [to, studio, next] = ['Human Testing', t('studio.done', { ver: h.ver || '' }), t('next.done')]
  else if (w) [to, studio, next] = ['To Do (Approved)', t('studio.work', { main, key: w.key ? ` · ${w.key}` : '' }), t('next.work')]
  else if (h) [to, studio, next] = ['To Do (Approved)', t('studio.handoff', { ver: h.ver || '' }), t('next.handoff')]
  else if (main) [to, studio, next] = ['To Do', t('studio.main', { main }), t('next.main')]
  else if (busy.length) [to, studio, next] = ['Design', t('studio.busy', { ids: busy.map((v) => v.id) }), t('next.busy')]
  else if (ready.length) [to, studio, next] = ['Design Review', t('studio.ready', { ids: ready.map((v) => v.id) }), t('next.ready')]
  else if (vers.every((v) => v.status === 'canceled')) [to, studio] = ['Backlog', t('studio.canceled')]
  else [to, studio, next] = ['Design', t('studio.failed'), t('next.failed')]
  const i = {
    file: r.file,
    section: r.section || '',
    name: r.name,
    studio,
    to,
    next,
    type: 'Task',
    summary: t('summary', { section: r.section || t('noSection'), name: r.name }),
    versions: vers.length,
    notes,
    code: Boolean(h || w),
    ready: ready.map((v) => v.id),
    main,
    handoff: h ? { id: h.id, status: h.status, ver: h.ver || null, ref: h.ref || null, marked: h.marked || null } : null,
    work: w ? { task: w.task, ver: main, key: w.key || null } : null,
    firstAt: vers.map(time).filter(Boolean).sort()[0] || null,
    at: [...vers.map(time), h?.createdAt || '', w?.at || ''].sort().pop() || null,
  }
  // mark — the handoff's "where the changes are" mark: a tests decision holds while it stays the same
  i.mark = h?.status === 'done' ? `${h.id}@${h.marked || ''}` : null
  i.body = t('body', { name: i.name, inSection: i.section ? ` (${i.section})` : '', where: [i.section, i.name].filter(Boolean).join(' › '), file: i.file, studio })
  i.noteList = notesOf(i, lang)
  return i
}

function notesOf(i, lang) {
  const t = (k, vars) => textOf(`flow.note.${k}`, lang, vars)
  const out = []
  for (const v of i.ready) out.push({ id: `ready:${v}`, text: t('ready', { ver: v, versions: i.versions }) })
  if (i.main) out.push({ id: `main:${i.main}`, text: t('main', { main: i.main }) })
  const w = i.work
  // one comment per work task: a retry or a new run of the same task does not repeat it
  if (w) out.push({ id: `work:${w.task}`, text: t('work', { ver: w.ver, key: w.key ? ` (${w.key})` : '' }) })
  const h = i.handoff
  if (h) out.push({ id: `handoff:${h.id}`, text: h.ver ? t('handoff.ver', { id: h.id, ver: h.ver }) : t('handoff', { id: h.id }) })
  if (h?.status === 'done') out.push({ id: `done:${h.id}`, text: t('done', { ref: h.ref ? `: ${h.ref}` : '' }) })
  return out
}

// The comment on a tests-report decision (Markdown): who decided, the verdict, the runs, conditions, blockers, what to
// redo, the manual check plan, the gates. report — the report record { id, result, input: { runs }, decision: { remarks } }.
export function testsComment(report, { decision, mode, by }, lang) {
  const t = (k, vars) => textOf(`flow.tests.${k}`, lang, vars)
  const r = report.result
  const f = r.facts
  const who = mode === 'auto' ? t('auto') : by || t('person')
  const runs = (report.input?.runs || []).map((x) =>
    t('run', {
      id: x.id,
      state: x.summary ? t('run.summary', { passed: x.summary.passed, total: x.summary.total, failed: x.summary.failed ? t('run.failed', { failed: x.summary.failed }) : '' }) : x.status,
      commit: x.commit ? t('run.commit', { commit: x.commit.slice(0, 7) }) : '',
    }),
  )
  const remarks = report.decision?.remarks || []
  const lines = [
    t(decision === 'accept' ? 'accepted' : 'rework'),
    t('who', { who }),
    t('verdict', { verdict: labelOf('testsRecommendation', r.recommendation, lang), runs: f.runs, passed: f.passed, failed: f.failed }),
    '',
    r.summary,
    ...(runs.length ? ['', t('runs'), ...runs] : []),
    ...(r.conditions.length ? ['', t('conditions'), ...r.conditions.map((c) => t('condition', { what: c.what, gate: c.gate }))] : []),
    ...(r.blockers.length ? ['', t('blockers'), ...r.blockers.map((b) => `- ${b}`)] : []),
    ...(remarks.length ? ['', t('remarks'), ...remarks.map((x) => `- ${x}`)] : []),
    '',
    t('manual'),
    ...(r.manual.length ? r.manual.map((m) => `- ${m.step} — ${m.expect}`) : [t('manual.none')]),
    '',
    t('gates', { gates: r.gates.map((g) => `${g.gate} — ${labelOf('testsGate', g.status, lang)}`).join('; ') }),
    t('where', { id: report.id }),
  ]
  return lines.join('\n')
}
