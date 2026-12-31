// Run only inside the new, disposable local PostgreSQL created by local.mjs --test.
import { readFileSync } from 'node:fs'
import { randomBytes, createHash } from 'node:crypto'
import { cloudPool } from '../admin/server/cloudbase.mjs'
import { server } from '../admin/server/index.mjs'
import assert from 'node:assert/strict'
import run from './api.mjs'

export default async function trial(db) {
  const read = (path) => readFileSync(path, 'utf8')
  const secret = randomBytes(32).toString('hex')
  const env = { JH_ENV: 'offline', JH_SYNC_KEY: secret, JH_PUBLISH_KEY: 'offline' }
  await db.query(
    'create role anon; create role authenticated; create role service_role; create schema jinhua;',
  )
  await db.query(
    'begin; set local search_path=jinhua;' +
      read('admin/server/schema.sql') +
      read('scripts/seed.sql') +
      ';commit;',
  )
  await db.query(read('admin/server/cloudbase.sql'))
  await db.query('insert into jinhua.sync_state(singleton,digest) values(true,$1)', [
    createHash('sha256').update(secret).digest('hex'),
  ])
  const rpc = async (_, { body }) => {
    const { capability, base_revision, changes } = JSON.parse(body)
    const { rows } = await db.query('select public.jinhua_sync($1,$2,$3) as data', [
      capability,
      base_revision,
      changes && JSON.stringify(changes),
    ])
    return Response.json(rows[0].data)
  }
  const a = cloudPool(env, rpc),
    b = cloudPool(env, rpc)
  const app = await server(a, true)
  try {
    await run(app, a)
    const x = await a.connect(),
      y = await b.connect()
    try {
      for (const c of [x, y]) {
        await c.query('BEGIN')
        await c.query("update venue set address='trial' where id='新馆'")
      }
      await x.query('COMMIT')
      await assert.rejects(y.query('COMMIT'), (e) => e.statusCode === 409)
      await y.query('ROLLBACK')
    } finally {
      x.release()
      y.release()
    }
    assert.equal((await b.query("select address from venue where id='新馆'")).rows[0].address, 'trial')
    console.log('✓ 跨实例冲突拒绝与数据库重新同步')
  } finally {
    await app.close()
    await a.end()
    await b.end()
  }
}
