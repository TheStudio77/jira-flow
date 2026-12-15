// npm test [-- --all | --base <ref>] [--why]: the tests/*.test.mjs the change reaches, at once, each in its own process,
// in lane blocks, a big or slow one in parts — the one runner of claude-module (rule Zh8); no network, no Jira.
import { runAll } from 'claude-module/testing'

await runAll(new URL('.', import.meta.url))
