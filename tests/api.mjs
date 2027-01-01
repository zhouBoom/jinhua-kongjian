import { server } from '../admin/server/index.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
export default async function run(app, pool) {
  async function login(role, persona) {
    let res = await app.inject({ method: 'POST', url: '/api/login', payload: { role, persona } })
    assert.equal(res.statusCode, 200, res.body)
    let token = res.json().token
    return async (payload, status = 200, key = randomUUID()) => {
      const get = typeof payload === 'string'
      const result = await app.inject({
        method: get ? 'GET' : 'POST',
        url: get ? '/api/state' + payload : '/api/action',
        payload: get ? undefined : payload,
        headers: { authorization: 'Bearer ' + token, 'idempotency-key': key },
      })
      assert.equal(result.statusCode, status, JSON.stringify(payload) + ' ' + result.body.slice(0, 180))
      return result.json()
    }
  }
  const a = await login('student'),
    b = await login('student', 'second'),
    c = await login('coach'),
    w = await login('admin'),
    d = await login('desk')
  await a('?kid=9', 403)
  await c({ op: 'book', kid: 7, lid: 2 }, 403)
  await d({ op: 'sale', sku: 'plus', flag: false }, 403)
  assert.equal((await c('')).orders, undefined)
  console.log('✓ 跨家庭、跨岗位隔离')
  const key = randomUUID()
  const attempts = [
    { op: 'book', lid: 2, kid: 7 },
    { op: 'book', lid: 2, kid: 9 },
  ]
  const results = await Promise.allSettled([a(attempts[0], 200, key), b(attempts[1], 200, key)])
  assert.equal(results.filter((v) => v.status === 'fulfilled').length, 1, JSON.stringify(results))
  const win = results[0].status === 'fulfilled' ? 0 : 1
  const users = [a, b],
    winner = users[win],
    loser = users[1 - win],
    k = attempts[win].kid,
    other = attempts[1 - win].kid
  await loser(attempts[1 - win], 409)
  const bid = (await winner(attempts[win], 200, key)).id
  assert.equal((await winner('')).cards[0].w, 1)
  await winner({ op: 'move', lid: 1, kid: k, bid }, 409)
  assert.equal((await winner('')).bookings[0].state, 'booked')
  await winner({ op: 'book', lid: 6, kid: k }, 409)
  console.log('✓ 末席并发、重试、满班改约回滚、同日上限')
  await loser({ op: 'queue', lid: 2, kid: other })
  await winner({ op: 'cancel', kid: k, bid })
  assert.ok((await loser('')).queue[0].until_at)
  await w({ op: 'clock', time: '14:15' })
  assert.equal((await loser('')).queue.length, 0)
  const r = await a({ op: 'book', kid: 7, lid: 2 })
  const x = await a({ op: 'book', kid: 7, lid: 13 })
  assert.equal((await a('')).cards[0].u, 5)
  await a({ op: 'book', kid: 7, lid: 15 }, 409)
  await w({ op: 'stop', lid: 13 })
  assert.equal((await a('')).cards[0].u, 6)
  await a({ op: 'buy', sku: 'week', kid: 8, lid: 3 })
  let child = await a('?kid=8')
  assert.equal(child.cards[0].ends, '2027-03-16')
  await a({ op: 'buy', sku: 'week', kid: 8, lid: 4 }, 409)
  console.log('✓ 候补过期、跨馆扣通用、待上上限、停课退还、周卡首购')
  const y = await b({ op: 'book', kid: 9, lid: 8 })
  await b({ op: 'ticket', kid: 9, kind: '病假暂停', days: 5, cid: (await b('')).cards[0].id, memo: '请假' })
  await w({ op: 'resolve', tid: (await b('')).tickets[0].id, memo: '核实', flag: true })
  const paused = await b('')
  assert.equal(paused.cards[0].ends, '2027-04-05')
  assert.equal(paused.bookings.find((v) => v.id === y.id).state, 'paused')
  await b({ op: 'book', kid: 9, lid: 8 }, 409)
  await w(
    {
      op: 'schedule',
      gym: '老馆',
      level: '基础',
      memo: '试课',
      time: '17:30',
      start: '2027-03-10',
      cap: 5,
      coach: 2,
      duration: 60,
    },
    409,
  )
  console.log('✓ 暂停顺延、解冻、排课冲突')
  await w({ op: 'clock', time: '15:30' })
  await a({ op: 'cancel', kid: 8, bid: child.bookings[0].id })
  assert.equal((await a('?kid=8')).bookings[0].state, 'cancelled')
  const late = await a({ op: 'book', kid: 8, lid: 3 })
  await w({ op: 'clock', time: '15:31' })
  await a({ op: 'cancel', kid: 8, bid: late.id })
  assert.equal((await a('?kid=8')).bookings[0].state, 'late')
  await c({ op: 'check', bid: r.id, lid: 2, flag: true }, 409)
  await w({ op: 'clock', time: '18:50' })
  await c({ op: 'check', bid: r.id, lid: 2, flag: true })
  await w({ op: 'clock', time: '19:40' })
  await c({ op: 'settle', lid: 2, ids: [] }, 409)
  for (let i = 0; i < 2; i++) await c({ op: 'settle', lid: 2, ids: [r.id] })
  assert.equal((await a('')).ledger.filter((v) => v.op === '核销').length, 1)
  const comment = { op: 'feedback', lid: 2, bid: r.id, memo: '独立完成' }
  await c({ ...comment, flag: false })
  assert.equal((await a('')).bookings.find((v) => v.id === r.id).comment, '')
  await c({ ...comment, flag: true })
  assert.equal((await a('')).bookings.find((v) => v.id === r.id).comment, '独立完成')
  assert.equal(
    (
      await pool.query(
        'select * from card c where (c.u,c.w)<>(select sum(du),sum(dw) from ledger where cid=c.id)',
      )
    ).rowCount,
    0,
  )
  console.log('✓ 两小时边界、出勤复核、结课幂等、草稿隔离、发布、全量余额对账')

  const log = await app.inject({ method: 'POST', url: '/api/login', payload: { role: 'admin' } })
  const result = await app.inject({
    method: 'POST',
    url: '/api/invite',
    headers: { authorization: 'Bearer ' + log.json().token },
    payload: { role: 'student', kid: 7 },
  })
  assert.equal(result.statusCode, 200)
  const { code: invite } = result.json()
  assert.equal(invite.length, 24)
  const production = await server(pool, false)
  const old = globalThis.fetch
  try {
    const opts = { method: 'POST', url: '/api/login', payload: { role: 'student' } }
    assert.notEqual((await production.inject(opts)).statusCode, 200)
    process.env.WX_APPID = 'mock'
    process.env.WX_SECRET = 'mock'
    globalThis.fetch = async () => ({ json: async () => ({ openid: 'fake-wx-id' }) })
    const wx = { ...opts, payload: { role: 'student', code: 'mock-code', invite } }
    const linked = await production.inject(wx)
    assert.equal(linked.statusCode, 200, linked.body)
    assert.equal((await production.inject(wx)).statusCode, 403)
    const headers = { authorization: 'Bearer ' + linked.json().token, 'idempotency-key': randomUUID() }
    assert.equal(
      (await production.inject({ method: 'GET', url: '/api/state?kid=8', headers })).statusCode,
      403,
    )
    assert.equal(
      (
        await production.inject({
          method: 'POST',
          url: '/api/action',
          payload: { op: 'clock', time: '21:00' },
          headers,
        })
      ).statusCode,
      403,
    )
    const coachLogin = { ...opts, payload: { role: 'coach', code: 'mock-code' } }
    assert.equal((await production.inject(coachLogin)).statusCode, 403)
    const coachInvite = await app.inject({
      method: 'POST',
      url: '/api/invite',
      headers: { authorization: 'Bearer ' + log.json().token },
      payload: { role: 'coach', name: '联调教练' },
    })
    assert.equal(coachInvite.statusCode, 200)
    const invitation = coachInvite.json().code
    const wrongRole = { ...opts, payload: { ...wx.payload, invite: invitation } }
    assert.equal((await production.inject(wrongRole)).statusCode, 403)
    const coachSession = await production.inject({
      ...opts,
      payload: { ...coachLogin.payload, invite: invitation },
    })
    assert.equal(coachSession.statusCode, 200, coachSession.body)
    const staffHeaders = { authorization: 'Bearer ' + coachSession.json().token }
    const readState = async (headers) => {
      const r = await production.inject({ method: 'GET', url: '/api/state', headers })
      assert.equal(r.statusCode, 200)
      return r.json()
    }
    const staffState = await readState(staffHeaders)
    const familyState = await readState(headers)
    assert.equal(staffState.user.role, 'coach')
    assert.equal(staffState.cards, undefined)
    assert.deepEqual(staffState.children, [])
    assert.equal(familyState.user.role, 'student')
    assert.deepEqual(
      familyState.children.map((c) => c.id),
      [7],
    )
    assert.notEqual(staffState.user.id, familyState.user.id)
    assert.equal((await production.inject(coachLogin)).statusCode, 200)
    console.log('✓ 同一微信双身份独立绑定、错误角色拒绝、教练与家庭数据隔离')
    console.log('✓ 正式模式禁止演示登录和调时，模拟微信兑换单次绑定码、家庭隔离')
  } finally {
    globalThis.fetch = old
    await production.close()
  }
  await (await import('./wechat.mjs')).testWechat(app, pool)
  await (await import('./operations.mjs')).operations(app, pool)
  const oldCard = (await a('?kid=7')).cards.find((x) => x.sku === 'plus')
  const start = new Date(Date.parse(oldCard.ends) + 86400000).toISOString().slice(0, 10)
  const seasonOrder = { op: 'buy', kid: 7, sku: 'season', start }
  const retry = randomUUID()
  const first = await a(seasonOrder, 200, retry)
  assert.equal((await a(seasonOrder, 200, retry)).id, first.id)
  const readSeason = async () => (await a('?kid=7')).cards.find((x) => x.id === first.id)
  assert.equal((await readSeason()).u, 6)
  const dates = (await a('?kid=7')).orders.find((x) => x.sku === 'season').offer.releases
  for (const [i, at] of dates.entries()) {
    await pool.query('update runtime set clock=$1 where id=1', [at + 'T12:00:00+08:00'])
    for (let n = 0; n < 2; n++) await w({ op: 'sale', sku: 'season', flag: true })
    const card = await readSeason()
    assert.equal(card.u, 6 * (2 + i))
    assert.equal(card.w, 2 * (2 + i))
  }
  console.log('✓ 季卡接续原卡、重复请求只开一次、跨月补发不重复、未用余额结转')
  if (pool.cloudTrial) return
  // Drop one idle connection owned by this disposable test database.
  const control = await pool.connect()
  const idle = await pool.connect()
  const pid = idle.processID
  const disconnected = new Promise((resolve) => idle.once('end', resolve))
  idle.release()
  try {
    const result = await control.query('select pg_terminate_backend($1) as dropped', [pid])
    assert.equal(result.rows[0].dropped, true)
    await disconnected
  } finally {
    control.release()
  }
  assert.equal((await app.inject('/health')).statusCode, 200)
  console.log('✓ 空闲连接断开后继续对外服务')
}
