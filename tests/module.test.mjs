// The module door (src/module.mjs): one call — one method of the engine over the host's data in the input; no network.
// A bad input is refused before the engine (code INPUT, reason INPUT_ERROR); a Jira error is the result's error, and the
// login token is never in a result or an error; the template comes without a login.
import { assert, check, done } from './harness.mjs'
import { OPS, prepare, run, schemas } from '../src/module.mjs'

const TOKEN = 'secret-token-1234567890'

await check('input: an op not of the list, a login of the wrong shape, a space op without the space — INPUT before the engine', async () => {
  const no = (i, re) => assert.rejects(prepare(i), (e) => e.code === 'INPUT' && e.reason === 'INPUT_ERROR' && re.test(e.message) && !e.message.includes(TOKEN))
  await no({ op: 'drop' }, /input\.op/)
  await no({ op: 'overview', login: { site: 'a.atlassian.net', token: TOKEN } }, /input\.login/)
  await no({ op: 'feed' }, /input\.space/)
  assert.deepEqual(schemas.input.properties.op.enum.sort(), [...OPS].sort())
})

await check('template: the template, its texts in lang and the enum values — no login, no writes', async () => {
  const { result } = await run({ op: 'template', lang: 'ru' })
  assert.ok(result.value.templates.includes('design-dev'))
  assert.ok(result.value.meta.statuses.length > 0)
  assert.ok(result.value.enums.event.includes('created'))
  assert.deepEqual([result.value.labels.enum.category.new != null, result.writes, result.error], [true, [], null])
})

await check('a Jira error is the result error, the token is nowhere in it; a space op without a login writes nothing', async () => {
  const { result } = await run({ op: 'login', args: { site: 'not a site', email: 'a@b.c', token: TOKEN } })
  assert.equal(result.error.code, 'INPUT')
  assert.ok(!JSON.stringify(result).includes(TOKEN))
  const s = await run({ op: 'push', args: { ids: ['a'] }, space: { id: 'p', sync: { on: false }, items: [{ id: 'a', summary: 'A', status: 'To Do' }] } })
  assert.deepEqual([s.result.value, s.result.writes, s.result.error], [{ links: { a: null } }, [], null])
})

await check('client: a caller in its own process gives a Jira client — the call goes to it, not to the network', async () => {
  const seen = []
  const client = () => ({ get: async (p) => (seen.push(p), { values: [{ key: 'ABC', name: 'Abc', projectTypeKey: 'software', style: 'next-gen' }] }) })
  const { result } = await run({ op: 'projects', login: { site: 'a.atlassian.net', email: 'a@b.c', token: TOKEN } }, { client })
  assert.deepEqual([result.error, result.value.map((p) => p.key), seen.length > 0], [null, ['ABC'], true])
})

await check('login: a login Jira knows comes back as the write account — site and email, not the token', async () => {
  const fetch = async (url, init) => ({ ok: true, status: 200, text: async () => JSON.stringify(String(url).includes('/myself') ? { displayName: 'Me' } : {}), headers: new Map(), init })
  const { result } = await run({ op: 'login', args: { site: 'https://Two.atlassian.net/', email: 'a@b.c', token: TOKEN } }, { fetch })
  assert.deepEqual(result.writes.filter((w) => w.kind === 'account'), [{ kind: 'account', site: 'two.atlassian.net', email: 'a@b.c' }])
  assert.ok(!JSON.stringify(result).includes(TOKEN))
})

await check('add { ids }: a batch of items goes to Jira in one call, each as add { id } would', async () => {
  const space = { id: 'p', link: { project: 'AB' }, sync: { on: true, since: '2026-01-01T00:00:00Z' }, items: [{ id: 'a', summary: 'A', status: 'To Do' }, { id: 'b', summary: 'B', status: 'To Do' }] }
  const client = () => ({ get: async () => Promise.reject(Object.assign(new Error('down'), { code: 'NETWORK' })), post: async () => Promise.reject(new Error('down')) })
  const { result } = await run({ op: 'add', args: { ids: ['a', 'b'] }, login: { site: 'a.atlassian.net', email: 'a@b.c', token: TOKEN }, space }, { client })
  const pending = result.writes.filter((w) => w.kind === 'links' && w.patch.pending).map((w) => w.id)
  assert.deepEqual([result.error, pending, typeof result.value.on], [null, ['a', 'b'], 'boolean'])
})

done('module')
