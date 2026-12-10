// The module door of jira-flow (module.json): one call — one method of the engine, with no state of its own. The host's
// data comes in the input (the login, the saved roles, the space: its link, sync switch, links item ↔ issue, items and
// groups); the engine runs over a host made of them in memory; what the engine saved to its host comes back as writes
// (the caller keeps them), what the sync did — as events (contract/events.schema.json). The same engine as createFlow
// gives in the host's own process; here nothing outlives the call: no queue, no timers, no files.
// The login token is used only for the Authorization header of the Jira calls (src/client.mjs) and leaves nothing behind
// — not in the result, not in an error, not on disk (module.json → sync.secret names it for the hosts of the module).
// A Jira error does not throw: it is the result's error { code, message, text, retryable } — the code survives any carrier;
// a bad input throws a FlowError with code INPUT and reason INPUT_ERROR.
// shortcut: no claude-module core — the module has no model and the server's host needs only run, prepare and schemas;
// the core comes in when the module needs its policy or ledger.
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createFlow } from './engine.mjs'
import { enums } from './enums.mjs'
import { FlowError, retryable } from './errors.mjs'
import { flowOf, itemOf, testsComment } from './flow.mjs'
import { checkLang, labels } from './lang.mjs'
import { validate } from './schema.mjs'
import { describeTemplate, loadTemplate, TEMPLATE_IDS } from './template.mjs'

const read = (f) => JSON.parse(fs.readFileSync(fileURLToPath(new URL(`../contract/${f}`, import.meta.url)), 'utf8'))
export const schemas = { input: read('module.input.schema.json'), output: read('module.output.schema.json') }

// The machine: the login, the site's projects, the template and roles — no space needed.
const MACHINE = {
  overview: (f) => f.overview(),
  projects: (f, a) => f.projects(Boolean(a.fresh)),
  login: (f, a) => f.login({ site: a.site, email: a.email, token: a.token }),
  check: (f, a) => f.check({ project: a.project }),
  apply: (f, a) => f.apply({ project: a.project, dryRun: Boolean(a.dryRun) }),
  create: (f, a) => f.create({ key: a.key, name: a.name }),
  roles: (f, a) => f.roles({ project: a.project }),
  saveRoles: (f, a) => f.saveRoles({ project: a.project, roles: a.roles }),
}
// The space: the host's project whose items become issues.
const SPACE = {
  state: (f) => f.state(),
  setLink: (f, a) => f.setLink({ project: a.project }),
  epic: (f) => f.epic(),
  epics: (f) => f.epics(),
  setEpic: (f, a) => f.setEpic({ epic: a.epic, group: a.group ?? null, id: a.id ?? null, inherit: Boolean(a.inherit) }),
  sync: (f) => f.sync(),
  setSync: (f, a) => f.setSync({ on: Boolean(a.on), ids: a.ids || [] }),
  // id — one item; ids — a batch (a host that switches the sync on for hundreds of items sends them in parts: the input of
  // a call is limited)
  add: (f, a) => {
    if (!Array.isArray(a.ids)) return f.add({ id: a.id })
    let v = f.sync()
    for (const id of a.ids) v = f.add({ id })
    return v
  },
  feed: (f) => f.feed(),
  // The items that changed go to Jira now (the host waits for their changes to settle itself); the value — their links.
  push: async (f, a, h) => {
    const ids = (a.ids || []).map(String)
    f.changed(ids)
    await f.idle()
    return { links: Object.fromEntries(ids.map((id) => [id, h.links[id] || null])) }
  },
  rewrite: (f, a) => f.rewrite(a.id, { summary: a.summary, body: a.body }),
  moveIssue: (f, a) => f.moveIssue({ key: a.key, from: a.from || [], steps: a.steps || [], comment: a.comment || '' }),
}
// The host's flow rules over raw facts (src/flow.mjs) — no Jira, no login, no space; args checked by the input schema.
const RULES = {
  items: (a, lang) => a.items.map((r) => itemOf(r, lang)),
  testsComment: (a, lang) => testsComment(a.report, { decision: a.decision, mode: a.mode, by: a.by }, lang),
}
export const OPS = [...Object.keys(MACHINE), ...Object.keys(SPACE), 'template', ...Object.keys(RULES)]

const bad = (message) => new FlowError(enums.code.INPUT, message, { reason: 'INPUT_ERROR' })
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v)

// The input check without a run: the op, the login's shape, a space where the op needs one. The token's value is never
// quoted in a message.
export async function prepare(input) {
  if (!isObj(input)) throw bad('input: an object')
  if (!OPS.includes(input.op)) throw bad(`input.op: one of ${OPS.join(', ')}`)
  if (input.args !== undefined && !isObj(input.args)) throw bad('input.args: an object')
  const l = input.login
  if (l != null && (!isObj(l) || typeof l.site !== 'string' || typeof l.email !== 'string' || typeof l.token !== 'string')) throw bad('input.login: { site, email, token } as strings, or null')
  if (SPACE[input.op] && !isObj(input.space)) throw bad(`input.space: op ${input.op} needs the space`)
  if (input.lang !== undefined) checkLang(input.lang)
  if (RULES[input.op]) {
    const p = validate(input.args ?? {}, schemas.input.$defs[input.op], schemas.input, '/args')
    if (p.length) throw bad(`input.args: ${p.slice(0, 5).join('; ')}`)
  }
  return { op: input.op, space: Boolean(input.space), login: Boolean(l) }
}

// The host of the engine over the input: reads from it, every save — into it and into writes.
function hostOf(input, writes) {
  let login = input.login || null
  const roles = { ...(input.roles || {}) }
  const host = {
    name: 'module',
    // the login is the caller's: a login the engine checked against Jira becomes the login of the rest of the call and
    // goes back as the write account { site, email } — never the token, the caller has it
    account: {
      get: () => login,
      save: ({ site, email, token }) => {
        login = { site, email, token }
        writes.push({ kind: 'account', site, email })
      },
      forget: () => {},
    },
    roles: {
      get: (site, key) => roles[key] || null,
      save: (site, key, r) => {
        roles[key] = r
        writes.push({ kind: 'roles', site, project: key, roles: r })
      },
    },
  }
  const s = input.space
  if (!s) return { host, links: {} }
  let link = s.link || null
  let sync = { on: false, since: null, ...(s.sync || {}) }
  const links = { ...(s.links || {}) }
  const items = Array.isArray(s.items) ? s.items : []
  host.space = {
    id: String(s.id || ''),
    link: {
      get: () => link,
      set: (site, v) => {
        link = v
        writes.push({ kind: 'link', site, link: v })
      },
    },
    sync: {
      get: () => sync,
      set: (patch) => {
        sync = { ...sync, ...patch }
        writes.push({ kind: 'sync', sync: patch })
      },
    },
    links: {
      get: (site, id) => links[id] || null,
      put: (site, id, patch) => {
        links[id] = { ...(links[id] || {}), ...patch }
        writes.push({ kind: 'links', site, id, patch })
        return links[id]
      },
      all: () => links,
    },
    items: (id = null) => (id == null ? items : items.filter((i) => i.id === id)),
    ...(Array.isArray(s.groups) ? { groups: () => s.groups } : {}),
  }
  return { host, links }
}

// The template and the words a host shows — no Jira, no login; flow — the host's flow over design-dev (src/flow.mjs).
function template(name, lang) {
  const tpl = loadTemplate(name)
  const l = labels(lang)
  const meta = describeTemplate(tpl, lang)
  return { template: tpl, meta: { ...meta, categories: l.enum.category, columns: tpl.columns }, flow: name === 'design-dev' ? flowOf(meta, lang) : null, labels: l, enums: Object.fromEntries(Object.entries(enums).map(([k, v]) => [k, v.values])), templates: TEMPLATE_IDS }
}

// One call: { value, writes, events, error }. ctl.cancel — the engine closes, the call ends with the Jira request that
// was going; timeoutMs — the same, at the deadline. client — a Jira client instead of the login's, fetch — the fetch of the login
// check and of the site's cloudId: for a caller that runs the module in its own process (its tests: a fake Jira);
// functions, so they never come over a server (a server passes only the JSON options of its list).
export async function run(input, { ctl, timeoutMs, client = null, fetch = null } = {}) {
  await prepare(input)
  const a = input.args || {}
  const lang = checkLang(input.lang || 'en')
  if (RULES[input.op]) return { result: { value: RULES[input.op](a, lang), writes: [], events: [], error: null }, stats: {} }
  if (input.op === 'template') return { result: { value: template(a.template || 'design-dev', lang), writes: [], events: [], error: null }, stats: {} }
  const writes = []
  const events = []
  const { host, links } = hostOf(input, writes)
  const flow = createFlow({ host, emit: (event, data) => event === 'jira' && events.push(data), lang, prefix: input.prefix || 'flow', template: a.template || 'design-dev', autostart: false, settleMs: 0, ...(typeof client === 'function' ? { client } : {}), ...(typeof fetch === 'function' ? { fetch } : {}) })
  let timer = null
  const stop = new Promise((_, no) => {
    if (ctl) ctl.cancel = () => (flow.close(), no(new FlowError('CANCELED', 'canceled', { reason: 'CANCELED' })))
    if (timeoutMs > 0) timer = setTimeout(() => (flow.close(), no(new FlowError(enums.code.TIMEOUT, `no end in ${timeoutMs} ms`, { reason: 'TIMEOUT' }))), timeoutMs)
  })
  // a cancel or the deadline after the end rejects a promise nobody waits for
  stop.catch(() => {})
  try {
    const op = MACHINE[input.op] || SPACE[input.op]
    const value = await Promise.race([Promise.resolve().then(() => op(flow, a, { links })), stop])
    await Promise.race([flow.idle(), stop])
    return { result: { value: value ?? null, writes, events, error: null }, stats: {} }
  } catch (e) {
    if (e?.reason === 'CANCELED' || e?.reason === 'TIMEOUT' || e?.reason === 'INPUT_ERROR') throw e
    // a Jira error: in the result, with writes and events up to it — the caller keeps what was done
    return { result: { value: null, writes, events, error: { code: e?.code || 'JIRA', message: String(e?.message || e).slice(0, 2000), text: flow.said(e), retryable: retryable(e) } }, stats: {} }
  } finally {
    clearTimeout(timer)
    flow.close()
  }
}
