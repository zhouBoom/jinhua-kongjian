// Runs after the seed scenarios, on the disposable PostgreSQL or cloud-adapter test pool.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { server } from '../admin/server/index.mjs'

export async function operations(app, pool) {
  const real = await server(pool, false)
  const old = globalThis.fetch
  const req = async (api, path, body, token, status = 200, key = randomUUID()) => {
    const res = await api.inject({
      url: '/api/' + path,
      method: body ? 'POST' : 'GET',
      payload: body,
      headers: { authorization: 'Bearer ' + token, 'idempotency-key': key },
    })
    assert.equal(res.statusCode, status, path + ' ' + (body?.op || '') + ' ' + (res.json().error || ''))
    return res.json()
  }
  const state = (token) => req(app, 'state', undefined, token)
  const act = (token, data, status, key) => req(app, 'action', data, token, status, key)
  const manager = (await req(app, 'login', { role: 'admin' })).token
  const other = (await req(app, 'login', { role: 'coach' })).token
  const desk = (await req(app, 'login', { role: 'desk' })).token
  const setDay = async (d) =>
    pool.query('update runtime set clock=$1 where id=1', ['2027-03-' + d + 'T09:00:00+08:00'])
  const time = (time) => act(manager, { op: 'clock', time })
  try {
    await setDay(11)
    globalThis.fetch = async (url) =>
      Response.json({ openid: 'qa-' + new URL(url).searchParams.get('js_code') })
    const login = (code, invite, status) => req(real, 'login', { role: 'auto', code, invite }, null, status)
    const invite = (body) => req(real, 'invite', body, manager)
    const staff = await invite({ role: 'coach', name: '测试教练' })
    const replacement = await invite({ role: 'coach', coach: staff.id })
    await login('teacher', staff.code, 403)
    const teacher = (await login('teacher', replacement.code)).token
    assert.equal((await login('teacher')).role, 'coach')
    assert.equal((await state(teacher)).user.id, staff.id)
    await login('stranger', replacement.code, 403)
    const family = async (code) => {
      const kid = await invite({ role: 'student', name: code, level: '基础', age: 7 })
      const user = (await login(code, kid.code)).token
      const buy = { op: 'buy', sku: 'plus', kid: kid.id, start: '2027-03-11' }
      await req(real, 'action', buy, user, 409)
      await act(user, buy)
      return {
        user,
        kid: kid.id,
        do: (data, status, key) => act(user, { ...data, kid: kid.id }, status, key),
        read: () => state(user),
      }
    }
    const a = await family('qa-A'),
      b = await family('qa-B')
    const schedule = {
      op: 'schedule',
      gym: '新馆',
      level: '基础',
      start: '2027-03-11',
      time: '10:00',
      duration: 60,
      cap: 1,
      coach: staff.id,
      memo: '教练联调',
      guest: true,
    }
    await act(desk, schedule, 403)
    const result = await act(manager, { ...schedule, level: '启蒙', time: '21:25', cap: 6 }, 409)
    assert.match(result.error, /20:00/)
    assert.match(result.error, /5 人/)
    for (const change of [{ start: '2027-03-15' }, { cap: 7 }, { duration: 90 }, { coach: 7 }])
      await act(manager, { ...schedule, ...change }, 409)
    const published = await act(manager, schedule)
    for (const change of [{ coach: 3 }, { time: '11:09' }, { time: '11:29', gym: '老馆' }])
      await act(manager, { ...schedule, ...change }, 409)
    await act(manager, { ...schedule, time: '11:30', gym: '老馆' })
    const [one, two] = (await state(teacher)).lessons
    assert.equal(one.gym, '新馆')
    assert.equal(two.gym, '老馆')
    assert.equal((await state(teacher)).lessons.length, 2)
    const lid = one.id
    assert.equal(published.id, lid)
    await act(other, { op: 'inspect', lid }, 403)
    await act(teacher, { op: 'inspect', lid })
    assert.equal((await state(teacher)).lessons[0].checked, true)
    console.log('✓ 新教练换码、自动识别、家长建档、排课成功、周一/容量/场地/跨馆转场边界、本人点检')
    const first = await a.do({ op: 'book', lid })
    await b.do({ op: 'queue', lid })
    await b.do({ op: 'leave', lid })
    assert.equal((await b.read()).queue.length, 0)
    await b.do({ op: 'queue', lid })
    await a.do({ op: 'cancel', bid: first.id })
    assert.equal((await a.read()).bookings[0].state, 'late')
    assert.equal((await a.read()).cards[0].w, 2)
    assert((await b.read()).queue[0].until_at)
    await a.do({ op: 'book', lid }, 409)
    const { id: bid } = await b.do({ op: 'book', lid })
    assert.equal((await a.read()).bookings[0].state, 'filled')
    assert.equal((await b.read()).queue.length, 0)
    assert.equal((await b.read()).cards[0].w, 1)
    await a.do({ op: 'cancel', bid }, 409)
    await time('10:00')
    const check = { op: 'check', bid, lid, flag: true }
    await act(other, check, 403)
    await act(teacher, { ...check, lid: two.id }, 409)
    await act(teacher, check)
    await act(teacher, check)
    assert.equal((await state(manager)).lessons.find((l) => l.id === lid).arrived, 1)
    await act(teacher, { ...check, flag: false })
    assert.equal((await state(manager)).lessons.find((l) => l.id === lid).arrived, 0)
    await act(teacher, check)
    const settle = { op: 'settle', lid, ids: [bid] }
    await act(teacher, settle, 409)
    await time('11:00')
    await act(teacher, { ...settle, ids: [] }, 409)
    await act(teacher, settle)
    await act(teacher, settle)
    await act(teacher, { ...check, flag: false }, 409)
    assert.equal((await b.read()).ledger.filter((x) => x.op === '核销').length, 1)
    assert.equal((await b.read()).cards[0].w, 1)
    const feedback = { op: 'feedback', lid, bid, memo: '完成跨越练习', flag: true }
    await act(other, feedback, 403)
    await act(teacher, feedback)
    await act(teacher, feedback, 409)
    assert.equal((await b.read()).bookings[0].comment, feedback.memo)
    console.log(
      '✓ 候补退出与确认、晚取消补位免记、跨班拒签、重复签到与撤销、过早结课、复核冲突、单次核销、反馈锁定',
    )
    const miss = async (lid) => {
      const { id } = await a.do({ op: 'book', lid })
      await time('12:30')
      await act(teacher, { op: 'settle', lid, ids: [] })
      const s = await a.read()
      assert.equal(s.bookings[0].state, 'missed')
      assert.equal(s.cards[0].u, 6)
      await act(teacher, { op: 'feedback', lid, bid: id, flag: true, memo: '不应发布' }, 409)
      return id
    }
    const missed = await miss(two.id)
    assert.ok((await a.read()).messages.some((m) => m.body.includes('首次占位异常')))
    await setDay(12)
    await act(manager, { ...schedule, start: '2027-03-12', gym: '老馆', time: '11:30' })
    await miss((await state(teacher)).lessons.at(-1).id)
    const ticket = async (kind) =>
      (await state(manager)).tickets.find((t) => t.kid === a.kid && t.kind === kind)
    const approve = (tid, status) =>
      act(manager, { op: 'resolve', tid, flag: true, memo: '核实完成' }, status)
    const review = await ticket('限制复核')
    assert.ok(review)
    assert.equal((await a.read()).children[0].limited, null)
    await approve(review.id)
    await approve(review.id, 409)
    assert.equal(new Date((await a.read()).children[0].limited).toISOString(), '2027-03-19T04:30:00.000Z')
    const upcoming = (await a.read()).lessons.filter(
      (l) =>
        l.gym === '新馆' &&
        l.level === '基础' &&
        l.starts.startsWith('2027-03-1') &&
        l.starts > '2027-03-13' &&
        l.starts < '2027-03-15',
    )
    const tomorrow = upcoming[0].id,
      following = upcoming.find((l) => l.starts.startsWith('2027-03-14')).id
    await a.do({ op: 'book', lid: tomorrow })
    await a.do({ op: 'book', lid: following }, 409)
    await a.do({ op: 'ticket', kind: '申诉', bid: missed, memo: '核对出勤' })
    await approve((await ticket('申诉')).id)
    assert.equal((await a.read()).children[0].limited, null)
    await a.do({ op: 'book', lid: following })
    assert.equal((await a.read()).cards[0].u, 4)
    await act(teacher, { op: 'ticket', kind: '代班', memo: '试运行代班申请' })
    const reqId = (await state(teacher)).tickets.find((t) => t.kind === '代班').id
    await approve(reqId)
    assert.equal((await state(teacher)).tickets.find((t) => t.id === reqId).reply, '核实完成')
    console.log('✓ 爽约退还、首次提醒、两次复核、限约七天、申诉解限、教练申请与馆长处理')
    await act(manager, { ...schedule, start: '2027-03-12', time: '14:30', cap: 3 })
    const trial = (await state(teacher)).lessons.at(-1)
    const guests = [],
      visitorTokens = []
    for (let i = 0; i < 3; i++) {
      const token = (await login('guest-' + i)).guestToken
      const result = await req(
        app,
        'visit',
        { gym: '新馆', lid: trial.id, mobile: '1390000000' + i, consent: true },
        token,
      )
      guests.push(result.visit.id)
      visitorTokens.push(token)
    }
    const stats = async () => (await state(manager)).lessons.find((v) => v.id === trial.id)
    assert.equal((await stats()).n, 3)
    const arrive = { op: 'stage', kind: '已到馆', tid: guests[0] }
    await act(manager, arrive, 409)
    await time('14:30')
    const visit = async () => (await req(app, 'discover', undefined, visitorTokens[0])).visit
    assert.equal((await visit())?.id, guests[0], '开课后仍应能向教练出示编号')
    await req(app, 'visit', { cancel: guests[0] }, visitorTokens[0], 409)
    await act(manager, arrive)
    assert.equal((await visit()).stage, '已到馆')
    assert.equal((await stats()).arrived, 1, '后台标记访客到馆后，实到应为 1')
    const entry = { op: 'guestCheck', lid: trial.id, tid: guests[1], flag: true }
    await act(other, entry, 403)
    await act(teacher, { ...entry, tid: 999999 }, 409)
    await act(teacher, entry)
    await act(teacher, { ...entry, flag: false })
    assert.equal((await stats()).arrived, 1)
    await act(teacher, entry)
    const roster = (await state(teacher)).visits
    assert.equal(roster.length, 3)
    assert(!roster.some((x) => 'visitor' in x || 'mobile' in x))
    assert.equal((await state(other)).visits.length, 0)
    assert.equal((await a.read()).visits, undefined)
    await time('15:30')
    assert.equal(await visit(), null)
    const end = { op: 'settle', lid: trial.id, ids: [], guestIds: guests.slice(0, 2) }
    await act(teacher, { ...end, guestIds: [] }, 409)
    await act(teacher, end)
    await act(teacher, entry, 409)
    assert.equal((await stats()).arrived, 2)
    assert.equal((await stats()).n, 3)
    assert.equal((await state(manager)).leads.find((x) => x.id === guests[2]).stage, '未到场')
    console.log('✓ 体验预约与会员共用容量、馆长和教练到馆同步、访客信息隔离、缺席复核和统计')
  } finally {
    globalThis.fetch = old
    await real.close()
  }
}
