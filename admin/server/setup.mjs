// Run once with a migration account. Never loads the local fixture.
import pg from 'pg'
import { readFileSync } from 'node:fs'
import { promisify } from 'node:util'
import { randomBytes, scrypt } from 'node:crypto'
const { DATABASE_URL, ADMIN_LOGIN, ADMIN_PASSWORD } = process.env
if (!DATABASE_URL) throw Error('DATABASE_URL 未设置')
const pool = new pg.Pool({ connectionString: DATABASE_URL })
const c = await pool.connect()
try {
  await c.query('BEGIN')
  await c.query(readFileSync(new URL('schema.sql', import.meta.url), 'utf8'))
  if (ADMIN_LOGIN || ADMIN_PASSWORD) {
    if (!ADMIN_LOGIN || !ADMIN_PASSWORD || ADMIN_PASSWORD.length < 16)
      throw Error('需同时配置初始账号和至少 16 位密码')
    const salt = randomBytes(16).toString('hex')
    const secret = salt + ':' + (await promisify(scrypt)(ADMIN_PASSWORD, salt, 64)).toString('hex')
    const result = await c.query(
      "insert into users(name,role,login,password)values('馆长','admin',$1,$2) on conflict(login) do nothing",
      [ADMIN_LOGIN, secret],
    )
    console.log(result.rowCount ? '初始馆长账号已创建' : '已存在账号，保留原配置')
  }
  await c.query('COMMIT')
} catch (e) {
  await c.query('ROLLBACK')
  throw e
} finally {
  c.release()
  await pool.end()
}
