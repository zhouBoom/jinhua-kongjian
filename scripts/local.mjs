import EmbeddedPostgres from 'embedded-postgres'
import { existsSync, mkdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import pg from 'pg'
import { transaction } from '../admin/server/domain.mjs'
import { server } from '../admin/server/index.mjs'
const ui = process.argv.includes('--ui')
const test = ui || process.argv.includes('--test')
mkdirSync('.data', { recursive: true, mode: 0o700 })
const path = test ? mkdtempSync(resolve('.data/test-')) : resolve('.data')
const secret = path + '/secret'
if (!existsSync(secret)) writeFileSync(secret, randomBytes(32).toString('hex'), { mode: 0o600 })
const options = { port: test ? 55479 : 55478, user: 'jh_local', password: readFileSync(secret, 'utf8') }
const postgres = new EmbeddedPostgres({
  ...options,
  databaseDir: path + '/pg',
  persistent: true,
  authMethod: 'scram-sha-256',
  postgresFlags: ['-h', '127.0.0.1', '-k', path],
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
  onLog: (s) => {
    if (/FATAL|ERROR/.test(s)) console.warn(s)
  },
})
if (!existsSync(path + '/pg/PG_VERSION')) await postgres.initialise()
await postgres.start()
const pool = new pg.Pool({ ...options, host: '127.0.0.1', database: 'postgres' })
let app, closing
async function stop() {
  if (closing) return
  closing = true
  await app?.close()
  await pool.end()
  await postgres.stop()
  if (test) rmSync(path, { recursive: true, force: true })
}
try {
  const read = (file) => readFileSync(file, 'utf8')
  if (test && process.argv.includes('--trial')) {
    await (await import('../tests/trial.mjs')).default(pool)
    await stop()
  } else {
    await transaction(pool, async ({ q, one }) => {
      await q(read('admin/server/schema.sql'))
      if (!(await one('select 1 from runtime'))) await q(read('scripts/seed.sql'))
    })
    app = await server(pool, true)
    if (test) {
      if (ui && process.argv.includes('--layout'))
        await (await import('../tests/layout.mjs')).default(app, pool)
      else if (ui) await (await import('../tests/ui.mjs')).default(app, pool)
      else await (await import('../tests/api.mjs')).default(app, pool)
      await stop()
    } else {
      await app.listen({ host: '127.0.0.1', port: 3188 })
      console.log(
        '进化空间 · 本机联调\n学员 http://127.0.0.1:3188/student/\n教练 http://127.0.0.1:3188/coach/\n馆长 http://127.0.0.1:3188/',
      )
      for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, stop)
    }
  }
} catch (e) {
  await stop()
  throw e
}
