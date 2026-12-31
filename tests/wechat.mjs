import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { server } from '../admin/server/index.mjs'

export async function testWechat(app, pool) {
  const official = await server(pool, false)
  const old = globalThis.fetch
  let openid = 'wx-first'
  let qrScene,
    phoneCalls = 0
  process.env.WX_APPID = 'mock'
  process.env.WX_SECRET = 'mock'
  process.env.COACH_PHONE_KEY = randomUUID()
  process.env.WX_PHONE_LIMIT = '2'
  const phone = '13900000000'
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('stable_token')) return Response.json({ access_token: 'mock', expires_in: 7200 })
    if (String(url).includes('getuserphonenumber')) {
      phoneCalls++
      const { code } = JSON.parse(opts.body)
      return Response.json({
        errcode: 0,
        phone_info: {
          countryCode: '86',
          purePhoneNumber: phone,
          watermark: { appid: code === 'wrong' ? 'other' : 'mock' },
        },
      })
    }
    if (String(url).includes('getwxacodeunlimit')) {
      const body = JSON.parse(opts.body)
      assert.equal(body.page, 'pages/home/index')
      qrScene = body.scene
      return new Response('img', { headers: { 'content-type': 'image/jpeg' } })
    }
    return Response.json({ openid })
  }
  let address = 0
  const post = async (api, path, payload, token, status = 200) => {
    const r = await api.inject({
      method: 'POST',
      url: '/api/' + path,
      remoteAddress: '127.0.0.' + ++address,
      payload,
      headers: { authorization: 'Bearer ' + token, 'idempotency-key': randomUUID() },
    })
    assert.equal(r.statusCode, status, path + ' ' + r.body.slice(0, 100))
    return r.json()
  }
  const login = (extra = {}, status) =>
    post(official, 'login', { role: 'auto', code: 'wx', ...extra }, null, status)
  try {
    const admin = (await post(app, 'login', { role: 'admin' })).token
    const student = (await post(app, 'login', { role: 'student' })).token
    const coach = (await post(app, 'login', { role: 'coach' })).token
    const enroll = { name: '新教练', phone }
    await post(official, 'staff-access', enroll, student, 403)
    const staff = await post(official, 'staff-access', enroll, admin)
    await post(official, 'staff-access', enroll, admin, 409)
    assert.equal((await login({ phone })).needsBinding, true)
    await login({ phoneCode: 'wrong' }, 403)
    const bound = await login({ phoneCode: 'right' })
    assert.equal(bound.role, 'coach')
    assert.equal((await login()).role, 'coach')
    assert.equal(phoneCalls, 2)
    assert.equal((await official.inject('/api/config')).json().phone, false)
    await post(official, 'staff-access', { coach: staff.id, revoke: true }, admin)
    assert.equal((await login()).role, 'student')
    assert.equal(
      (await official.inject({ url: '/api/state', headers: { authorization: 'Bearer ' + bound.token } }))
        .statusCode,
      401,
    )
    console.log('✓ 手机号授权核验、排除伪造和跨应用、自动分流、次数上限、即时撤销')
    const ref = (await post(official, 'referral', { kid: 7, qr: true }, student)).code
    assert.equal(qrScene, ref)
    assert.equal((await post(official, 'referral', { kid: 7 }, student)).code, ref)
    await post(official, 'referral', { kid: 9 }, student, 403)
    const second = (await post(official, 'referral', { kid: 8 }, student)).code
    const {
      rows: [lesson],
    } = await pool.query(
      "insert into lesson(gym,coach,starts,duration,level,topic,zone,cap,weekday,trial) values('新馆',2,'2027-03-10 16:30+08',60,'基础','测试','测试',7,true,true) returning id",
    )
    const ids = []
    for (let i = 0; i < 6; i++) {
      openid = 'newcomer-' + i
      assert.equal((await login({ ref })).needsBinding, true)
      await login({ ref: second })
      const child = await post(
        official,
        'invite',
        { role: 'student', name: '测试' + i, age: 5, level: '基础' },
        admin,
      )
      assert.equal((await login({ invite: child.code })).role, 'student')
      const {
        rows: [card],
      } = await pool.query(
        "insert into card(kid,sku,begins,ends,u,w) values($1,'week','2027-03-10','2027-03-16',0,0) returning id",
        [child.id],
      )
      const {
        rows: [b],
      } = await pool.query(
        "insert into booking(kid,lid,cid,kind,day,created,checked)values($1,$2,$3,'u','2027-03-10',now(),$4) returning id",
        [child.id, lesson.id, card.id, i < 5],
      )
      if (i < 5) ids.push(b.id)
    }
    const count = async (sql) => (await pool.query('select count(*)::int n from ' + sql)).rows[0].n
    assert.equal(await count("referral where status='待首课'"), 6)
    assert.equal(await count("ledger where op='推荐赠课'"), 0)
    for (let i = 0; i < 2; i++) await post(app, 'action', { op: 'settle', lid: lesson.id, ids }, coach)
    assert.equal(await count("referral where status='已赠课'"), 4)
    assert.equal(await count("referral where status='本月已达上限'"), 1)
    assert.equal(await count("referral where status='待首课'"), 1)
    assert.equal(
      await count(
        "ledger l join card c on c.id=l.cid where op='推荐赠课' and c.kid=7 and w=1 and u=0 and ends-begins=29",
      ),
      4,
    )
    const giftCheck = await pool.query("select kid from referral where status='待首课'")
    const confirm = { op: 'confirmTrial', kid: giftCheck.rows[0].kid }
    await post(app, 'action', confirm, coach, 403)
    await post(app, 'action', confirm, admin, 409)
    openid = 'walk-in'
    await login({ ref })
    const walk = await post(
      official,
      'invite',
      { role: 'student', name: '线下体验', age: 6, level: '基础' },
      admin,
    )
    await login({ invite: walk.code })
    const walkin = { op: 'confirmTrial', kid: walk.id }
    await post(app, 'action', walkin, admin)
    await post(app, 'action', walkin, admin, 409)
    assert.equal(await count("ledger where op='推荐赠课'"), 4)
    console.log('✓ 小程序码归属、扫码后延迟绑定、重复扫码保留首次推荐、未到不送、重复结课防重、每月最多四节')
    {
      openid = 'visitor-one'
      const guest = (await login()).guestToken
      const get = (token, path = 'discover') =>
        official.inject({ url: '/api/' + path, headers: { authorization: 'Bearer ' + token } })
      assert.equal((await get(guest, 'state')).statusCode, 401)
      assert.equal((await get('bad')).statusCode, 401)
      const lid = (
        await pool.query(`insert into lesson(gym,coach,starts,duration,level,topic,zone,cap,weekday,guest_open)
       values('新馆',2,now()+interval '2 day',60,'启蒙','不对外展示','软垫区',1,false,true) returning id`)
      ).rows[0].id
      const peek = async (token) => (await get(token)).json()
      const catalog = await peek(guest)
      assert(!JSON.stringify(catalog).includes('不对外展示'))
      assert(!catalog.products.some((p) => p.id === 'gift' || !p.price))
      const form = { gym: '新馆', mobile: '13900000001', lid, consent: true }
      await post(official, 'visit', { ...form, consent: false }, guest, 400)
      await post(official, 'visit', { ...form, gym: '老馆' }, guest, 409)
      const first = (await post(official, 'visit', form, guest)).visit
      assert.equal(first.stage, '已预约')
      await post(official, 'visit', form, guest, 409)
      openid = 'visitor-two'
      const second = (await login()).guestToken
      const view = await peek(second)
      assert.equal(view.visit, null)
      assert.equal(view.lessons.find((x) => x.id === lid).available, 0)
      assert(!JSON.stringify(view).includes(form.mobile))
      await post(official, 'visit', { cancel: first.id }, second, 409)
      await post(official, 'visit', form, second, 409)
      await post(official, 'visit', { cancel: first.id }, guest)
      assert.equal((await peek(second)).lessons.find((x) => x.id === lid).available, 1)
      const saved = (
        await post(official, 'visit', { ...form, lid: undefined, preference: '周末上午' }, second)
      ).visit
      assert.equal(saved.stage, '咨询')
      assert.equal((await peek(second)).lessons.find((x) => x.id === lid).available, 1)
      await post(official, 'visit', { cancel: saved.id }, second)
      console.log('✓ 访客可浏览、体验留位、防重复与跨户取消、意向不占座')
      await (await import('./phone.mjs')).phoneFlow({ official, post, admin, student })
    }
  } finally {
    globalThis.fetch = old
    await official.close()
  }
}
