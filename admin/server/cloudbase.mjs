// Trial environments don't expose a PostgreSQL socket. Use a disposable
// server-side PostgreSQL working copy and persist each transaction atomically
// through a versioned CloudBase RPC. No SQL is accepted from clients.
import { PGlite } from '@electric-sql/pglite'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
const schema = readFileSync(new URL('schema.sql', import.meta.url), 'utf8')
const tables = [...schema.matchAll(/create table if not exists (\w+)/gi)].map((m) => m[1])
const tracking =
  `
create temp table journal (seq bigint generated always as identity, entry jsonb);
create function track() returns trigger language plpgsql as $$
begin
 insert into journal(entry) values (jsonb_build_object('t',tg_table_name,'op',tg_op,'prev',to_jsonb(old),'val',to_jsonb(new)));
 return null;
end $$;
` +
  tables
    .map(
      (t) =>
        `create trigger changes after insert or update or delete on ${t} for each row execute function track();`,
    )
    .join('\n')

export function cloudPool(env, request = fetch) {
  const { JH_ENV: id, JH_SYNC_KEY: capability, JH_PUBLISH_KEY: key } = env
  if (!/^[a-z0-9-]+$/.test(id) || !/^[a-f0-9]{64}$/.test(capability) || !key)
    throw Error('请配置云开发环境和服务凭证')
  const db = new PGlite({ parsers: { 1082: (x) => x } })
  let revision = 0,
    queue = Promise.resolve()
  async function rpc(changes = null) {
    const r = await request(`https://${id}.api.tcloudbasegateway.com/v1/rdb/rest/rpc/jinhua_sync`, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({ capability, base_revision: revision, changes }),
    })
    const data = await r.json()
    if (data.conflict) throw Object.assign(Error('数据已更新，请刷新重试'), { statusCode: 409 })
    if (!r.ok || !Number.isSafeInteger(data.revision) || !data.revision) {
      throw Object.assign(Error('数据库连接异常'), { code: data.code || 'CLOUD_DB' })
    }
    return data
  }
  async function refresh() {
    const result = await rpc()
    if (revision === result.revision) return
    const rows = result.snapshot
    await db.exec('begin')
    try {
      await db.exec(
        'drop schema public cascade; create schema public; drop table if exists pg_temp.journal;' +
          schema +
          'truncate ' +
          tables.join(',') +
          ' restart identity;',
      )
      for (const t of tables) {
        if (!Array.isArray(rows[t])) throw Error('云端数据结构不匹配')
        if (rows[t].length)
          await db.query(`insert into ${t} select * from jsonb_populate_recordset(null::${t}, $1::jsonb)`, [
            rows[t],
          ])
      }
      for (const [, t] of schema.matchAll(/create table if not exists (\w+)\s*\(\s*id serial/gi)) {
        await db.exec(`select setval('${t}_id_seq',coalesce(max(id),1),max(id) is not null) from ${t}`)
      }
      await db.exec(tracking + 'commit')
      revision = result.revision
    } catch (e) {
      await db.exec('rollback')
      throw e
    }
  }
  async function connect() {
    const prev = queue
    let unlock
    queue = new Promise((resolve) => {
      unlock = resolve
    })
    await prev
    try {
      await refresh()
    } catch (e) {
      unlock()
      throw e
    }
    return {
      release: unlock,
      async query(sql, args = []) {
        if (sql === 'COMMIT') {
          const { rows } = await db.query('select entry from journal order by seq')
          if (rows.length) {
            await db.exec('delete from journal')
            // Remote commit first. After an ambiguous network error the next
            // refresh compares revisions and discards the stale copy.
            try {
              const next = await rpc(rows.map((x) => x.entry))
              await db.exec('commit')
              revision = next.revision
            } catch (e) {
              revision = 0
              throw e
            }
            return
          }
        }
        return db.query(sql, args)
      },
    }
  }
  return Object.assign(new EventEmitter(), {
    cloudTrial: true,
    connect,
    async query(sql, args) {
      const c = await connect()
      try {
        await c.query('BEGIN')
        const result = await c.query(sql, args)
        await c.query('COMMIT')
        return result
      } catch (e) {
        await c.query('ROLLBACK')
        throw e
      } finally {
        c.release()
      }
    },
    async end() {
      await queue
      await db.close()
    },
  })
}
