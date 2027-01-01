import { previewAllowed, previewLogin, previewEnabled, assertPreviewSession } from './preview.mjs'
import { enroll } from './enroll.mjs'
import { visitRoutes, myVisit, attachLead } from './visit.mjs'
import { consumeTicket } from './ticket.mjs'
import { phoneEnabled, reservePhone, phoneKey, verifiedKey, miniCode } from './wechat.mjs'
import { saveGuardian, studentAccount } from './guardian.mjs'
import { issue, attribute } from './referrals.mjs'
import Fastify from 'fastify'
import { readdirSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import rate from '@fastify/rate-limit'
import { randomBytes, createHash, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import pg from 'pg'
import { domain, transaction, invalid, payload } from './domain.mjs'
pg.types.setTypeParser(1082, (x) => x)
const hash = (x) => createHash('sha256').update(x).digest('hex')
const getToken = (req) => hash((req.headers.authorization || '').replace(/^Bearer /, ''))
const dir = (x) => fileURLToPath(new URL(x, import.meta.url))
export async function server(pool, demo = false) {
  // pg removes the disconnected idle client itself. An unhandled pool error
  // would otherwise take down every active family and coach session.
  if (!pool.listenerCount('error')) {
    pool.on('error', (err) => console.warn('database connection released', err.code || err.name))
  }
  const app = Fastify({ bodyLimit: 16384 })
  await app.register(rate, { global: false })
  app.addHook('onRequest', async (req, res) => {
    if (demo) invalid(/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || ''), '仅限本机', 403)
    if (req.url.startsWith('/api')) res.header('Cache-Control', 'no-store')
    res.header('X-Content-Type-Options', 'nosniff').header('X-Frame-Options', 'DENY')
  })
  app.setErrorHandler((e, req, res) => {
    const status = e.name === 'ZodError' ? 400 : e.code === '23505' ? 409 : e.statusCode || 500
    if (status === 500) console.error('request failure', req.id, e.code || e.name, demo ? e.message : '')
    res.code(status).send({
      error:
        status >= 500
          ? '服务暂不可用，请稍后重试'
          : status === 400
            ? '参数不正确'
            : e.code === '23505'
              ? '存在重复记录'
              : e.message,
      ref: req.id,
    })
  })
  visitRoutes(app, pool, demo, getToken)
  app.get('/health', async () => {
    await pool.query('select 1')
    return { ok: true }
  })
  app.get('/api/config', async () => ({
    demo,
    preview: !demo && previewEnabled(),
    cloudPhone: !demo && !!process.env.JH_LOGIN_KEY && process.env.WX_CLOUD_PHONE === '1',
    cloudLogin: !demo && !!process.env.JH_LOGIN_KEY,
    phone: !demo && (await phoneEnabled(pool)),
  }))
  app.post('/api/phone-reserve', { config: { rateLimit: { max: 20, timeWindow: 60000 } } }, async (req) => {
    invalid(!demo && process.env.WX_CLOUD_PHONE === '1', '手机号验证未开启', 403)
    await consumeTicket(pool, req.body?.ticket, 'reserve')
    await reservePhone(pool)
    return { ok: true }
  })
  app.post(
    '/api/login',
    { config: { rateLimit: { max: demo ? 300 : 12, timeWindow: 60000 } } },
    async (req) => {
      const { role, code, login, password, persona, invite, phoneCode, ref } = req.body || {}
      let row
      if (demo) {
        const who = {
          student: persona === 'second' ? 8 : 1,
          coach: [2, 3, 4, 5, 6].includes(persona) ? persona : 2,
          admin: 7,
          desk: 9,
        }[role]
        row = (await pool.query('select * from users where id=$1', [who])).rows[0]
      } else if (['auto', 'student', 'coach'].includes(role)) {
        const appid = process.env.WX_APPID,
          secret = process.env.WX_SECRET
        invalid(typeof code === 'string', '请使用微信登录', 401)
        let openid, proof
        if (process.env.JH_LOGIN_KEY) {
          const ticket = await consumeTicket(pool, code)
          openid = ticket.openid
          proof = ticket.phone
          invalid(
            !proof || (process.env.WX_CLOUD_PHONE === '1' && role === 'auto' && !invite && !phoneCode),
            '请重新授权',
            403,
          )
        } else {
          invalid(appid && secret, '请配置微信登录', 503)
          const url = new URL('https://api.weixin.qq.com/sns/jscode2session')
          url.search = new URLSearchParams({ appid, secret, js_code: code, grant_type: 'authorization_code' })
          const wxResult = await (await fetch(url, { signal: AbortSignal.timeout(6000) })).json()
          openid = wxResult.openid
          invalid(openid, '微信授权失败', 401)
        }
        const visitor = hash(appid + ':' + openid)
        const preview = req.body.preview === true && previewAllowed(visitor)
        if (req.body.previewPhone !== undefined) {
          invalid(preview && !proof && !invite && !phoneCode, '仅限有效的体验登录', 403)
          if (ref) await transaction(pool, (db) => attribute(db, visitor, ref, openid))
          const session = await previewLogin(
            pool,
            visitor,
            req.body.previewPhone,
            role,
            req.body.familyOnly === true,
          )
          return { ...session, mockPurchase: mockPurchase(session) }
        }
        if (ref) await transaction(pool, (db) => attribute(db, visitor, ref, openid))
        invalid(!phoneCode || (!invite && !proof && !!secret && role === 'auto'), '请重新授权', 403)
        const key = proof || (phoneCode ? await verifiedKey(pool, phoneCode) : null)
        return transaction(pool, async (db) => {
          const { one, q } = db
          let staff = await one("select * from users where role='coach' and openid=$1 and active", openid)
          if (staff && key && staff.coach_phone_key !== key) {
            await q('update users set openid=null where id=$1', staff.id)
            await q('delete from sessions where uid=$1', staff.id)
            staff = null
          }
          if (!staff && key) {
            staff = await one(
              "update users set openid=$1 where role='coach' and coach_phone_key=$2 and openid is null and active returning *",
              openid,
              key,
            )
            if (staff)
              await q('update invitation set expires=now() where coach=$1 and used is null', staff.id)
          }
          let link
          if (invite) {
            invalid(typeof invite === 'string' && invite.length === 24, '绑定码无效', 403)
            link = await one(
              "update invitation set used=now() where digest=$1 and ($2='auto' or role=$2) and used is null and expires>now() returning *",
              hash(invite),
              role,
            )
            invalid(link, '绑定码无效或已过期', 403)
          }
          const target =
            link?.role ||
            (role === 'auto' ? (staff && req.body.familyOnly !== true ? 'coach' : 'student') : role)
          const family =
            target === 'student' || key
              ? await studentAccount(db, {
                  openid,
                  key,
                  visitor,
                  staff,
                  inviteKid: link?.role === 'student' ? link.kid : null,
                })
              : {}
          let current = target === 'coach' ? staff : family.user
          if (link && target === 'coach') {
            invalid(!current, '微信已绑定教练')
            current = await one(
              "update users set openid=$1 where id=$2 and role='coach' and openid is null and active returning *",
              openid,
              link.coach,
            )
            invalid(current, '教练已绑定或停用')
          }
          if (!family.linked && target === 'student' && role === 'auto') {
            const guestToken = randomBytes(32).toString('hex')
            await q(
              "insert into sessions(token,visitor,expires,enroll_key,enroll_uid) values($1,$2,now()+interval '8 hours',$3,$4)",
              hash(guestToken),
              visitor,
              key,
              key ? current?.id : null,
            )
            return {
              role: 'student',
              preview,
              studentReady: !!current,
              canEnroll: !!(key && current),
              needsBinding: !current,
              hasCoach: Boolean(staff),
              guestToken,
            }
          }
          if (key && family.linked) {
            const kids = await q(
              'select kid from family where uid=$1 and revoked is not true',
              family.user.id,
            )
            if (kids.length === 1) await attachLead(db, visitor, key, kids[0].kid)
          }
          invalid(current?.active, '账号未绑定或已停用，请联系馆长', 403)
          const token = randomBytes(32).toString('hex')
          await q(
            "insert into sessions(token,uid,expires,visitor) values($1,$2,now()+interval '8 hours',$3)",
            hash(token),
            current.id,
            visitor,
          )
          return { token, preview, role: target, hasCoach: Boolean(staff) || target === 'coach' }
        })
      } else if (role === 'admin' && typeof login === 'string' && typeof password === 'string') {
        row = (await pool.query("select * from users where login=$1 and role in('admin','desk')", [login]))
          .rows[0]
        const [salt, key] = (row?.password || 'unknown:').split(':')
        const bytes = await promisify(scrypt)(password, salt, 64)
        invalid(key && timingSafeEqual(bytes, Buffer.from(key, 'hex')), '账号或密码有误', 401)
      }
      invalid(row?.active, '账号未绑定或已停用，请联系馆长', 403)
      const token = randomBytes(32).toString('hex')
      await pool.query("insert into sessions values($1,$2,now()+interval '8 hours')", [hash(token), row.id])
      return { token }
    },
  )
  app.post('/api/logout', async (req) => {
    await pool.query('delete from sessions where token=$1', [getToken(req)])
    return { ok: true }
  })
  // Never infer permission to simulate payments from a client flag.
  const mockPurchase = (u) =>
    !demo &&
    u.role === 'student' &&
    previewEnabled() &&
    !!process.env.WX_APPID &&
    process.env.JH_MOCK_PURCHASE_APPID === process.env.WX_APPID
  app.post('/api/enroll', { config: { rateLimit: { max: 12, timeWindow: 60000 } } }, (req) =>
    enroll(pool, getToken(req), req.body, mockPurchase),
  )
  const auth = async (req) => {
    const {
      rows: [user],
    } = await pool.query(
      `select u.id,u.name,u.role,coalesce(s.visitor like 'trial:%',false) as preview, s.visitor like 'trial:roster:%' as roster from users u join sessions s on s.uid=u.id where token=$1 and expires>now() and active`,
      [getToken(req)],
    )
    invalid(user, '登录已过期', 401)
    if (user.preview) invalid(user.roster && previewEnabled(), '登录已过期', 401)
    delete user.roster
    if (!user.preview) delete user.preview
    return user
  }
  app.post('/api/guardian-access', async (req) => saveGuardian(pool, await auth(req), req.body || {}, demo))
  app.post('/api/staff-access', async (req) => {
    const admin = await auth(req)
    invalid(admin.role === 'admin', '仅馆长可配置教练', 403)
    const { coach, phone, revoke, name } = req.body || {}
    const key = revoke === true ? null : phoneKey(phone, demo)
    return transaction(pool, async ({ one, q }) => {
      let id = coach
      if (!id && key) {
        invalid(typeof name === 'string' && name.trim().length && name.length <= 24, '请填写教练姓名', 400)
        id = (await one("insert into users(name,role) values($1,'coach') returning id", name.trim())).id
      }
      invalid(Number.isInteger(id), '请选择教练', 400)
      const user = await one(
        "select id,coach_phone_key from users where id=$1 and role='coach' and active",
        id,
      )
      invalid(user, '未找到教练', 404)
      if (key && user.coach_phone_key === key) return { ok: true }
      invalid(
        !key || !(await one('select id from users where coach_phone_key=$1', key)),
        '该号码已关联其他教练',
      )
      await q(
        'update users set coach_phone_key=$1,phone_tail=$2,openid=case when $4 and coach_phone_key is null and $1::text is not null then openid else null end where id=$3',
        key,
        key ? phone.slice(-4) : null,
        id,
        previewEnabled(),
      )
      await q('delete from sessions where uid=$1', id)
      await q('update invitation set expires=now() where coach=$1 and used is null', id)
      await q(
        'insert into audit(uid,request,action,target,created) values($1,$2,$3,$4,now())',
        admin.id,
        randomBytes(16).toString('hex'),
        key ? 'staffPhone' : 'staffRevoke',
        { coach: id },
      )
      return { ok: true, id }
    })
  })
  app.post('/api/referral', { config: { rateLimit: { max: 20, timeWindow: 60000 } } }, async (req) => {
    const user = await auth(req)
    invalid(user.role === 'student' && Number.isInteger(req.body?.kid), '请先绑定学员', 403)
    const code = await transaction(pool, async (db) => {
      await assertPreviewSession(db, user, getToken(req))
      return issue(db, user.id, req.body.kid)
    })
    const image = req.body.qr && !demo ? await miniCode(code) : null
    return { code, image }
  })
  app.post('/api/invite', { config: { rateLimit: { max: 30, timeWindow: 60000 } } }, async (req) => {
    const user = await auth(req)
    invalid(user.role === 'admin', '需要馆长权限', 403)
    const { role, name, level, age, kid, coach } = req.body || {}
    invalid(['coach', 'student'].includes(role), '角色无效', 400)
    return transaction(pool, async ({ q, one }) => {
      let target
      if (role === 'student' && Number.isInteger(kid))
        target = await one('select id from child where id=$1', kid)
      else if (role === 'coach' && Number.isInteger(coach))
        target = await one(
          "select id from users where role='coach' and active and openid is null and id=$1",
          coach,
        )
      else {
        invalid(typeof name === 'string' && name.trim().length > 0 && name.length <= 24, '请填姓名', 400)
        if (role === 'student') {
          invalid(
            Number.isInteger(age) && age >= 3 && age <= 18 && ['启蒙', '基础', '进阶'].includes(level),
            '请核对年龄和级别',
            400,
          )
          target = await one(
            'insert into child(name,level,age) values($1,$2,$3) returning id',
            name.trim(),
            level,
            age,
          )
        } else target = await one("insert into users(name,role)values($1,'coach') returning id", name.trim())
      }
      invalid(target, '查无记录或教练已绑定')
      const id = target.id,
        code = randomBytes(12).toString('hex')
      await q(
        'update invitation set expires=now() where role=$1 and (kid=$2 or coach=$2) and used is null',
        role,
        id,
      )
      await q(
        "insert into invitation(digest,role,kid,coach,created_by,expires)values($1,$2,$3,$4,$5,now()+interval '15 minutes')",
        hash(code),
        role,
        role === 'student' ? id : null,
        role === 'coach' ? id : null,
        user.id,
      )
      await q(
        "insert into audit(uid,request,action,target,created)values($1,$2,'invite',$3,now())",
        user.id,
        randomBytes(16).toString('hex'),
        { role, id },
      )
      return { code, id }
    })
  })
  app.get('/api/state', async (req) => {
    const u = await auth(req)
    return transaction(
      pool,
      async (db) => {
        await assertPreviewSession(db, u, getToken(req))
        const state = await (
          await domain(db, demo, u, mockPurchase(u))
        ).state(req.query.kid ? Number(req.query.kid) : undefined)
        if (!demo && u.role === 'student') {
          const entry = await db.one('select visitor from sessions where token=$1', getToken(req))
          state.visit = await myVisit(
            db,
            entry?.visitor?.replace(/^trial:roster:/, ''),
            state.now,
            state.kid,
            !u.preview,
          )
        }
        return state
      },
      false,
    )
  })
  app.post('/api/action', async (req) => {
    const u = await auth(req),
      a = payload.parse(req.body),
      key = req.headers['idempotency-key']
    invalid(typeof key === 'string' && /^[\w-]{8,100}$/.test(key), '缺少请求编号', 400)
    return transaction(pool, async (db) => {
      if (u.role === 'coach')
        invalid(
          await db.one(
            'select 1 from sessions where uid=$1 and token=$2 and expires>now()',
            u.id,
            getToken(req),
          ),
          '登录已过期',
          401,
        )
      await assertPreviewSession(db, u, getToken(req))
      const prev = await db.one('select result from audit where uid=$1 and request=$2', u.id, key)
      if (prev) {
        invalid(prev.result.digest === hash(JSON.stringify(a)), '请求编号已被使用')
        return prev.result
      }
      const service = await domain(db, demo, u, mockPurchase(u))
      await service.tick()
      const value = await service.act(a)
      if (a.op === 'clock') await (await domain(db, demo, u, mockPurchase(u))).tick()
      const result = {
        ok: true,
        id: typeof value === 'number' ? value : null,
        digest: hash(JSON.stringify(a)),
      }
      const { kid, lid, bid, tid, cid, sku } = a
      await db.q(
        'insert into audit(uid,action,request,created,target,result)values($1,$2,$3,$4,$5,$6)',
        u.id,
        a.op,
        key,
        service.now,
        {
          kid,
          lid,
          bid,
          tid,
          cid,
          sku,
          ...(a.op === 'catalog' ? { before: a.previous, after: a.offer } : {}),
        },
        result,
      )
      return result
    })
  })
  const run = () => transaction(pool, async (db) => (await domain(db, demo)).tick())
  // A scaled-to-zero trial has no continuous worker. Run time-based
  // transitions on demand and avoid keeping the shared database busy.
  if (pool.cloudTrial) {
    let last = 0
    app.addHook('preHandler', async (req) => {
      if (req.url.startsWith('/api/state') && req.headers.authorization && Date.now() - last >= 30000) {
        await auth(req)
        await run()
        last = Date.now()
      }
    })
  } else {
    const timer = setInterval(() => run().catch((e) => console.error('scheduler', e.code)), 30000)
    timer.unref()
    app.addHook('onClose', async () => clearInterval(timer))
  }
  for (const [prefix, path] of [
    ['/student/', '../../student/dist/build/h5'],
    ['/coach/', '../../coach/dist/build/h5'],
    ['/', '../dist'],
  ]) {
    if (!existsSync(dir(path))) continue
    const types = {
      '.js': 'text/javascript',
      '.html': 'text/html',
      '.css': 'text/css',
      '.svg': 'image/svg+xml',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.woff2': 'font/woff2',
      '.ttf': 'font/ttf',
    }
    for (const file of readdirSync(dir(path), { recursive: true })) {
      const type = types[extname(file)]
      if (!type) continue
      const body = readFileSync(join(dir(path), file))
      const serve = async (req, res) => res.type(type).send(body)
      app.get(prefix + file.replaceAll('\\', '/'), serve)
      if (file === 'index.html') app.get(prefix, serve)
    }
  }
  return app
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.env.DATABASE_URL && !process.env.JH_ENV) throw Error('请设置 DATABASE_URL')
  const pool = process.env.JH_ENV
    ? (await import('./cloudbase.mjs')).cloudPool(process.env)
    : new pg.Pool({
        connectionString: process.env.DATABASE_URL,
        max: 8,
        connectionTimeoutMillis: 5000,
      })
  // Allow the trial login page to load while the in-memory copy synchronizes.
  // Health checks and all authenticated operations still wait for the real database.
  const warmup = () => pool.query('select 1 from users limit 1')
  if (!pool.cloudTrial) await warmup()
  const app = await server(pool)
  await app.listen({ host: '0.0.0.0', port: Number(process.env.PORT || 8080) })
  if (pool.cloudTrial) warmup().catch((e) => console.warn('initial database sync failed', e.code || e.name))
  process.once('SIGTERM', async () => {
    await app.close()
    await pool.end()
  })
}
