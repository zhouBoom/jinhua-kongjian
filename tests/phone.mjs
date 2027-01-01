import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'

// Exercise the deployed cloud handler with a simulated WeChat runtime and the real API/database.
export async function phoneFlow({ official, post, admin, student }) {
  const env = process.env,
    prev = { ...env }
  Object.assign(env, {
    JH_LOGIN_KEY: randomUUID(),
    JH_MINI_ID: env.WX_APPID,
    WX_CLOUD_PHONE: '1',
    WX_PHONE_LIMIT: '20',
    JH_API_ORIGIN: 'https://test.invalid',
  })
  try {
    let OPENID = 'ordinary',
      phone = '13900000123'
    const info = () => ({ watermark: { appid: env.WX_APPID }, countryCode: '86', purePhoneNumber: phone })
    const runtime = {
      init() {},
      getWXContext: () => ({ APPID: env.WX_APPID, OPENID }),
      getOpenData: async ({ list }) => ({
        list: list.map((id) => ({ data: id === 'trusted' ? info() : {} })),
      }),
      openapi: {
        phonenumber: {
          getPhoneNumber: async ({ code }) => ({ phoneInfo: code === 'verified' ? info() : null }),
        },
      },
    }
    const load = createRequire(import.meta.url)
    const entry = {}
    const fnEnv = { ...env, JH_WX_CALL_ID: 'test-id', JH_WX_CALL_KEY: 'test-key' }
    runtime.createNewInstance = ({ secretId, secretKey }) => {
      assert.equal(secretId, fnEnv.JH_WX_CALL_ID)
      assert.equal(secretKey, fnEnv.JH_WX_CALL_KEY)
      return runtime
    }
    const fetch = async (url, { body }) => {
      const data = await post(official, 'phone-reserve', JSON.parse(body))
      return Response.json(data)
    }
    vm.runInNewContext(readFileSync(new URL('../functions/jinhua-login/index.js', import.meta.url), 'utf8'), {
      exports: entry,
      process: { env: fnEnv },
      require: (name) => (name === 'wx-server-sdk' ? runtime : load(name)),
      Buffer,
      fetch,
      URL,
      AbortSignal,
    })
    const login = async (event = {}, extra = {}, status) =>
      post(official, 'login', { role: 'auto', code: await entry.main(event), ...extra }, null, status)
    const verify = () => login({ cloudID: 'trusted' })
    const state = async (token, status = 200) => {
      const res = await official.inject({ url: '/api/state', headers: { authorization: 'Bearer ' + token } })
      assert.equal(res.statusCode, status)
      return res.json()
    }
    const save = (data, who = admin, status) => post(official, 'guardian-access', data, who, status)
    assert((await entry.main({ cloudID: 'unknown', phone })).phoneError)
    const verifyCode = runtime.openapi.phonenumber.getPhoneNumber
    for (const [errCode, hint] of [
      [-501001, '云凭证'],
      [-604101, '权限'],
      [40029, 'C40029'],
    ]) {
      runtime.openapi.phonenumber.getPhoneNumber = async () => {
        throw { errCode, errMsg: (errCode === -501001 ? 'INVALID_ACCESS_TOKEN ' : '') + phone }
      }
      const r = await entry.main({ phoneCode: 'invalid', cloudID: 'trusted' })
      assert(r.phoneError.includes(hint) && !r.phoneError.includes(phone))
    }
    runtime.openapi.phonenumber.getPhoneNumber = async () => {
      throw { errCode: -501001, errMsg: 'not authorized to perform operation (tcb:*)' }
    }
    const denied = await entry.main({ phoneCode: 'invalid' })
    assert.equal(denied.phoneError, '云账号缺少调用权限（云授权）')
    runtime.openapi.phonenumber.getPhoneNumber = verifyCode
    const code = await entry.main({ phoneCode: 'verified' })
    assert(!Buffer.from(code.split('.')[0], 'base64url').toString().includes(phone))
    const first = await login({}, { code })
    assert(first.studentReady && !first.needsBinding && first.guestToken)
    await login({}, { code }, 401)
    assert((await login()).studentReady)
    const child = { name: '测试学员', age: 6, level: '基础', phone }
    await save(child, student, 403)
    const { id } = await save(child)
    const sibling = await save({ ...child, name: '同一家庭' })
    const member = await verify()
    const kids = (await state(member.token)).children
    assert.deepEqual(
      kids.map((x) => x.id),
      [id, sibling.id],
    )
    assert(!JSON.stringify(kids).includes('guardian_'))
    assert.equal((await state(admin)).children.find((x) => x.id === id).guardian_tail, phone.slice(-4))
    await post(official, 'referral', { kid: id }, member.token)
    OPENID = 'different-wx'
    assert((await verify()).guestToken)
    await save({ kid: id, revoke: true })
    await state(member.token, 401)
    OPENID = 'ordinary'
    assert.deepEqual(
      (await state((await login()).token)).children.map((x) => x.id),
      [sibling.id],
    )
    await post(official, 'staff-access', { phone, name: '双身份' }, admin)
    assert.equal((await login({ phone }, { phone })).role, 'student')
    assert.equal((await verify()).role, 'coach')
    assert.equal((await login()).role, 'coach')
    assert.equal((await login({}, { familyOnly: true })).role, 'student')
    phone = '13900000456'
    assert.equal((await verify()).role, 'student')
    assert.equal((await login()).role, 'student')
    await save({ kid: id, phone })
    OPENID = 'new-parent'
    assert.equal((await state((await verify()).token)).children[0].id, id)
    console.log('✓ 云函数模拟手机号授权、默认学员、同户多孩、换号撤权、教练双身份、票据防重放')
    OPENID = 'preview-owner'
    const preview = (previewPhone, extra = {}, status) =>
      login({}, { preview: true, previewPhone, ...extra }, status)
    const teacherNumber = '13900002811',
      testNumber = '13900002812'
    const staff = await post(official, 'staff-access', { name: '测试教练', phone: teacherNumber }, admin)
    const testKid = await save({ ...child, phone: testNumber })
    env.JH_PREVIEW_UNTIL = new Date(Date.now() + 60000).toISOString()
    env.WX_PHONE_LIMIT = '0'
    env.WX_CLOUD_PHONE = '0'
    delete env.JH_PREVIEW_MODE
    await preview(teacherNumber, {}, 403)
    env.JH_PREVIEW_MODE = 'roster'
    assert.equal((await official.inject({ url: '/api/config' })).json().preview, true)
    await post(official, 'login', { role: 'auto', preview: true, previewPhone: teacherNumber }, null, 401)
    assert((await preview()).preview)
    await preview('invalid', {}, 400)
    assert.equal((await preview(teacherNumber)).role, 'coach')
    assert.equal((await preview(teacherNumber, { familyOnly: true })).role, 'student')
    OPENID = 'another-account'
    assert((await preview()).preview)
    const c = await preview(teacherNumber, { role: 'coach' })
    assert.equal((await state(c.token)).user.id, staff.id)
    const linked = await preview(testNumber)
    assert.deepEqual(
      (await state(linked.token)).children.map((x) => x.id),
      [testKid.id],
    )
    const checkout = async (body, status, token = linked.token) =>
      post(official, 'action', body, token, status)
    const catalog = async (body, status) =>
      post(official, 'action', { op: 'catalog', ...body }, admin, status)
    const offer = { name: '课卡试验', u: 4, w: 1, days: 21, price: 12550, enabled: true }
    await checkout({ op: 'catalog', offer }, 403)
    await catalog({ offer: { ...offer, u: 0, w: 0 } }, 409)
    await catalog({ offer })
    await catalog({ offer }, 409)
    const read = () => state(linked.token)
    const base = await read()
    const sku = base.products.find((x) => x.name === offer.name).id
    const buy = { op: 'buy', kid: testKid.id, sku, start: base.today, offer }
    env.JH_MOCK_PURCHASE_APPID = 'another-app'
    await checkout(buy, 409)
    env.JH_MOCK_PURCHASE_APPID = env.WX_APPID
    assert.equal((await read()).mockPurchase, true)
    await checkout({ ...buy, kid: id }, 403)
    await checkout({ ...buy, offer: { ...offer, price: 1 } }, 409)
    await checkout(buy)
    await checkout(buy, 409)
    const changed = { ...offer, name: '改价后', price: 23500, days: 60, w: 6 }
    await catalog({ sku, previous: offer, offer: changed })
    await catalog({ sku, previous: offer, offer }, 409)
    const result = await read()
    assert.equal(result.cards.length, 1)
    assert.equal(result.cards[0].issued_name, offer.name)
    assert.equal(result.cards[0].w, 1)
    assert.equal(Date.parse(result.cards[0].ends) - Date.parse(result.cards[0].begins), 20 * 86400000)
    assert.equal(result.orders.length, 1)
    assert.equal(result.orders[0].cents, offer.price)
    assert.equal(result.orders[0].status, '模拟已付')
    const nextStart = new Date(Date.parse(base.today) + 21 * 86400000).toISOString().slice(0, 10)
    await checkout({ ...buy, start: nextStart }, 409)
    await checkout({ ...buy, start: nextStart, offer: changed })
    await post(official, 'action', { op: 'sale', flag: false, sku }, admin)
    await checkout({ ...buy, offer: changed }, 409)
    await post(official, 'action', { op: 'sale', flag: true, sku: 'gift' }, admin, 409)
    console.log('✓ 卡种增改、重复与越权拦截、换 AppID 禁用、云端模拟购卡、历史快照、续费与停售')
    const guest = await preview('13900000999')
    assert(guest.guestToken && !guest.token && guest.studentReady && guest.canEnroll && !guest.hasCoach)
    await state(guest.guestToken, 401)
    const discover = async () =>
      (
        await official.inject({
          url: '/api/discover',
          headers: { authorization: 'Bearer ' + guest.guestToken },
        })
      ).json()
    const before = await discover()
    const when = new Date(before.today)
    when.setUTCDate(when.getUTCDate() + 2)
    if (when.getUTCDay() === 1) when.setUTCDate(when.getUTCDate() + 1)
    const published = await post(
      official,
      'action',
      {
        op: 'schedule',
        gym: '新馆',
        level: '基础',
        coach: staff.id,
        start: when.toISOString().slice(0, 10),
        time: '08:00',
        cap: 6,
        duration: 60,
        memo: '新班次联动',
      },
      admin,
    )
    const lesson = (x) => x.id === published.id
    assert(!before.lessons.some(lesson))
    assert((await discover()).lessons.some(lesson))
    assert.equal((await state(linked.token)).lessons.find(lesson).topic, '新班次联动')
    const own = (await state(c.token)).lessons
    assert(own.some(lesson) && own.every((l) => l.coach === staff.id))
    const intent = await post(
      official,
      'visit',
      { gym: '新馆', consent: true, preference: '周末下午', mobile: '13900000999' },
      guest.guestToken,
    )
    const ticket = intent.visit.id
    const findLead = async () => (await state(admin)).leads.find((x) => x.id === ticket)
    assert.equal((await findLead()).stage, '咨询')
    const { id: week, ...quote } = before.products.find((p) => p.id === 'week')
    const profile = {
      name: '自助学员',
      age: 6,
      consent: true,
      purchase: { sku: week, offer: { ...quote, enabled: true } },
    }
    const register = (body, status, session = guest.guestToken) =>
      post(official, 'enroll', body, session, status)
    await register(profile, 403, (await preview()).guestToken)
    await register({ ...profile, level: '进阶' }, 400)
    await register({ ...profile, consent: false }, 400)
    await register(
      { ...profile, purchase: { sku: week, offer: { ...profile.purchase.offer, price: 1 } } },
      409,
    )
    assert.equal((await findLead()).kid, null)
    const enrolled = await register(profile)
    assert.deepEqual(await register(profile), enrolled)
    const home = await state(guest.guestToken)
    assert.equal(home.children.length, 1)
    assert.equal(home.children[0].level, '启蒙')
    assert.equal(home.orders.length, 1)
    assert.equal(home.cards[0].kid, enrolled.kid)
    assert.equal(home.visit, null)
    assert.equal((await findLead()).kid, enrolled.kid)
    assert.equal((await findLead()).stage, '已购卡')
    assert.equal((await state((await preview('13900000999')).token)).kid, enrolled.kid)
    const fresh = await preview('13900000998')
    const result2 = await register({ name: '首次建档', age: 7, consent: true }, 200, fresh.guestToken)
    assert.equal((await state(fresh.guestToken)).kid, result2.kid)
    assert.equal((await state(fresh.guestToken)).orders.length, 0)
    console.log('✓ 无档案自助注册、购卡原子绑定、意向可见与转化、登录复用、无授权和改价拦截')
    const otherCoach = await preview('13900000123')
    assert.equal(otherCoach.role, 'coach')
    assert(!(await state(otherCoach.token)).lessons.some(lesson))
    await post(official, 'action', { op: 'inspect', lid: published.id }, otherCoach.token, 403)
    await post(official, 'action', { op: 'inspect', lid: published.id }, c.token)
    await post(official, 'action', { op: 'book', lid: published.id, kid: id }, linked.token, 403)
    assert.deepEqual(
      (await state((await preview('13900000123', { familyOnly: true })).token)).children.map((x) => x.id),
      [sibling.id],
    )
    assert.equal((await state((await preview(phone)).token)).kid, id)
    assert.equal((await login()).role, 'student')
    await preview(testNumber, { role: 'coach' }, 403)
    await preview(teacherNumber, { preview: false }, 403)
    const secondKid = await save({ ...child, phone: testNumber })
    assert.deepEqual(
      (await state((await preview(testNumber)).token)).children.map((x) => x.id),
      [testKid.id, secondKid.id],
    )
    await save({ kid: testKid.id, phone: '13900002813' })
    await state(linked.token, 401)
    assert.equal((await state((await preview(testNumber)).token)).kid, secondKid.id)
    await save({ kid: secondKid.id, revoke: true })
    assert((await preview(testNumber)).guestToken)
    await post(official, 'staff-access', { coach: staff.id, phone: '13900002814' }, admin)
    await state(c.token, 401)
    assert((await preview(teacherNumber)).guestToken)
    const replaced = await preview('13900002814')
    assert((await state(replaced.token)).lessons.some(lesson))
    await post(official, 'staff-access', { coach: staff.id, revoke: true }, admin)
    await state(replaced.token, 401)
    env.JH_PREVIEW_UNTIL = new Date(Date.now() - 1).toISOString()
    await preview('13900000123', {}, 403)
    await state(otherCoach.token, 401)
    console.log('✓ 后台登记即登录、同号多孩、双身份、跨户隔离、发布后访客学员教练同步、换号撤权、到期关闭')
  } finally {
    for (const key of [
      'JH_MOCK_PURCHASE_APPID',
      'JH_PREVIEW_MODE',
      'JH_PREVIEW_UNTIL',
      'JH_LOGIN_KEY',
      'JH_MINI_ID',
      'WX_CLOUD_PHONE',
      'WX_PHONE_LIMIT',
      'JH_API_ORIGIN',
    ]) {
      if (prev[key] === undefined) delete env[key]
      else env[key] = prev[key]
    }
  }
}
