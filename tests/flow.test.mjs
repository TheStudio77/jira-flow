// The host's flow rules of the module door (src/flow.mjs): items and testsComment over raw facts, the flow table of
// template — no Jira, no login, no space. tests/fixtures/flow.ru.json holds the facts and the words a host shows today
// for them in ru: the module gives exactly those words, line for line.
import fs from 'node:fs'
import { assert, check, done } from './harness.mjs'
import { prepare, run, schemas } from '../src/module.mjs'
import { validate } from '../src/schema.mjs'

const FX = JSON.parse(fs.readFileSync(new URL('./fixtures/flow.ru.json', import.meta.url), 'utf8'))
const OUT = schemas.output
const fits = (v, def) => assert.deepEqual(validate(v, OUT.$defs[def], OUT), [])
const CYR = /\p{Script=Cyrillic}/u

await check('items: every branch of the status, the summary, the body and the notes — the ru words of the fixture, in input order', async () => {
  const { result } = await run({ op: 'items', lang: 'ru', args: { items: FX.items.map((x) => x.facts) } })
  assert.deepEqual([result.writes, result.events, result.error], [[], [], null])
  assert.deepEqual(result.value, FX.items.map((x) => x.want))
  assert.deepEqual(result.value.map((i) => i.to), ['Design', 'Backlog', 'Design', 'Design Review', 'To Do', 'To Do (Approved)', 'To Do (Approved)', 'To Do', 'To Do (Approved)', 'Human Testing', 'Human Testing'])
  fits(result.value, 'items')
})

await check('items: en texts by default, the same values; a work without its task does not move the issue', async () => {
  const { result } = await run({ op: 'items', args: { items: FX.items.map((x) => x.facts) } })
  const ru = FX.items.map((x) => x.want)
  const plain = (i) => ({ ...i, studio: '', next: '', summary: '', body: '', noteList: i.noteList.map((n) => n.id) })
  assert.deepEqual(result.value.map(plain), ru.map(plain))
  assert.ok(!result.value.some((i) => CYR.test(JSON.stringify(i))))
  assert.deepEqual([result.value[7].work, result.value[7].code], [null, false])
})

await check('testsComment: accepted by the host, sent back by a person, no runs — the ru comment of the fixture', async () => {
  for (const t of FX.tests) {
    const { result } = await run({ op: 'testsComment', lang: 'ru', args: t.args })
    assert.equal(result.value, t.want)
    fits(result.value, 'testsComment')
  }
  const { result } = await run({ op: 'testsComment', args: FX.tests[0].args })
  assert.ok(result.value.startsWith('## Tests report accepted') && !CYR.test(result.value))
})

await check('template: flow — the table, the tracker, the phases and the wizard rules of design-dev in lang', async () => {
  const { result } = await run({ op: 'template', lang: 'ru' })
  const f = result.value.flow
  assert.deepEqual([f.events, f.rules, f.phases], [FX.flow.events, FX.flow.rules, FX.flow.phases])
  assert.deepEqual(f.tracker.statuses, result.value.template.statuses.map((s) => s.name))
  assert.deepEqual([f.tracker.person, f.tracker.tests.accept, f.tracker.tests.rework], [['Done'], ['AI Testing', 'Human Testing'], ['In Progress']])
  fits(f, 'flow')
  const en = (await run({ op: 'template' })).result.value.flow
  assert.ok(!CYR.test(JSON.stringify(en)))
})

await check('input: the args of items and testsComment by the schema — INPUT before anything, no login or space asked', async () => {
  const no = (i, re) => assert.rejects(prepare(i), (e) => e.code === 'INPUT' && e.reason === 'INPUT_ERROR' && re.test(e.message))
  await no({ op: 'items' }, /args: items is required/)
  await no({ op: 'items', args: { items: [{ file: 'a', name: 'A', versions: [{ id: 'v1', status: 'x'.repeat(41) }] }] } }, /longer than 40/)
  await no({ op: 'testsComment', args: { report: FX.tests[0].args.report, decision: 'maybe' } }, /decision/)
  assert.deepEqual(await prepare({ op: 'items', args: { items: [FX.items[0].facts] } }), { op: 'items', space: false, login: false })
})

done('flow')
