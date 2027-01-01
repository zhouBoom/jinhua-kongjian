import { strict as assert } from 'node:assert'
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')
export default async function ui(app, pool) {
  const root = await app.listen({ host: '127.0.0.1', port: 0 })
  const browser = await chromium.launch({ executablePath: process.env.JH_CHROME, headless: true })
  const capture = async (page, name) => {
    if (!process.env.JH_SHOTS) return
    await page.locator('uni-toast, .uni-toast, .snack').first().waitFor({ state: 'hidden', timeout: 5000 })
    await page.screenshot({ path: process.env.JH_SHOTS + '/' + name + '.png' })
  }
  // Exercise the actual pull gesture, including uni-app's refresh controller.
  const refresh = async (p, path = '/api/state') => {
    await p.evaluate(() => window.scrollTo(0, 0))
    await p.waitForFunction(
      () => !document.querySelector('[class*="uni-page-refresh--"]') && window.scrollY === 0,
    )
    const session = await p.context().newCDPSession(p)
    const response = p.waitForResponse((r) => r.url().includes(path), { timeout: 2500 })
    try {
      for (const y of [105, 145, 220, 310, 405, 525, 0]) {
        await session.send('Input.dispatchTouchEvent', {
          type: y === 105 ? 'touchStart' : y ? 'touchMove' : 'touchEnd',
          touchPoints: y ? [{ x: 164, y }] : [],
        })
      }
      assert.ok((await response).ok())
      await p.waitForFunction(() => !document.querySelector('[class*="uni-page-refresh--"]'))
    } finally {
      await session.detach()
    }
  }
  const errors = []
  const check = async (title, run) => {
    try {
      await run()
      console.log('PASS', title)
    } catch (e) {
      console.log('FAIL', title, e.message.slice(0, 240))
      errors.push(title)
    }
  }
  const exact = (p, t) => p.getByText(t, { exact: true }).first()
  const open = async (path, name, width = 375) => {
    const p = await browser.newPage({ viewport: { width, height: 780 } })
    p.setDefaultTimeout(3100)
    p.on('pageerror', (e) => errors.push(e.message))
    await p.goto(root + path)
    await exact(p, name).waitFor()
    return p
  }
  try {
    if (!process.argv.includes('--journey')) {
      await check('三端活跃时按需同步，闲置两分钟暂停，再次操作恢复', async () => {
        for (const path of ['/student/', '/coach/', '/']) {
          const p = await browser.newPage()
          p.setDefaultTimeout(4800)
          await p.clock.install()
          let reads = 0
          p.on('response', (r) => {
            if (r.url().includes('/api/state') && r.ok()) reads++
          })
          await p.goto(root + path)
          const web = path === '/'
          await p
            .locator(web ? '.fastlane' : '.screen .brand')
            .first()
            .waitFor()
          assert.ok(reads > 0)
          const first = reads
          const next = () => p.waitForResponse((r) => r.url().includes('/api/state') && r.ok())
          await Promise.all([next(), p.clock.fastForward(31000)])
          await p.clock.fastForward(121000)
          await p.clock.fastForward(60000)
          assert.equal(reads, first + 1)
          await Promise.all([
            next(),
            p
              .locator(web ? 'main' : '.screen')
              .first()
              .dispatchEvent(web ? 'pointerdown' : 'click'),
          ])
          assert.equal(reads, first + 2)
          await p.close()
        }
      })
      await check('云托管隔离时三端提示暂停，停止自动重试和备用绑定', async () => {
        for (const path of ['/student/', '/coach/', '/']) {
          const p = await browser.newPage()
          p.setDefaultTimeout(3500)
          let reads = 0
          await p.route('**/api/config', (r) => {
            reads++
            return r.fulfill({
              status: 503,
              json: { code: 'SERVICE_FORBIDDEN', message: 'Your server is isolated.' },
            })
          })
          await p.goto(root + path)
          await p
            .getByText(/云服务已暂停/)
            .first()
            .waitFor()
          assert.equal(reads, 1)
          assert.equal(await p.getByText(/输入.*绑定码/).count(), 0)
          await p.close()
        }
      })
      await check('后台读取遇到网关 503 自动重试，提交遇到 503 不重发', async () => {
        const p = await browser.newPage()
        p.setDefaultTimeout(6500)
        let reads = 0,
          writes = 0
        const unavailable = { status: 503, contentType: 'text/html', body: '<h1>503</h1>' }
        await p.route('**/api/config', (r) => (++reads === 1 ? r.fulfill(unavailable) : r.continue()))
        await p.route('**/api/action', (r) => {
          writes++
          return r.fulfill(unavailable)
        })
        await p.goto(root)
        await p.locator('.fastlane').getByText('新建班次').click()
        assert.equal(reads, 2)
        await exact(p, '检查冲突并发布').click()
        await p.locator('section [role=alert]').filter({ hasText: '勿重复提交' }).waitFor()
        assert.equal(writes, 1)
        await p.close()
      })
      await check('后台登录页可在桌面与手机使用，密码可切换显示', async () => {
        const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
        p.setDefaultTimeout(4000)
        await p.route('**/api/config', (route) => route.fulfill({ json: { demo: false, phone: false } }))
        await p.goto(root)
        await exact(p, '登录工作台').waitFor()
        const password = p.locator('#pass')
        await password.fill('only-a-test')
        await p.getByLabel('显示密码').click()
        assert.equal(await password.getAttribute('type'), 'text')
        await p.getByLabel('隐藏密码').click()
        assert.equal(await password.getAttribute('type'), 'password')
        await password.fill('')
        await password.blur()
        if (process.env.JH_SHOTS) await p.screenshot({ path: process.env.JH_SHOTS + '/web.png' })
        await p.setViewportSize({ width: 360, height: 760 })
        await p.reload()
        await exact(p, '登录工作台').waitFor()
        assert.equal(await p.locator('.poster').count(), 1)
        const action = await p.locator('.signin').boundingBox()
        assert.ok(action.y + action.height <= 760)
        assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        assert.ok(await p.locator('.signin').isVisible())
        if (process.env.JH_SHOTS) await p.screenshot({ path: process.env.JH_SHOTS + '/web-mobile.png' })
        await p.close()
        const w = await open('/', '消息与设置', 1440)
        if (process.env.JH_SHOTS) await w.screenshot({ path: process.env.JH_SHOTS + '/workbench.png' })
        await w.close()
      })
      await check('未绑定访客能查看课卡、切换场馆、选班并在同意后提交', async () => {
        const p = await browser.newPage({ viewport: { width: 375, height: 812 } })
        p.setDefaultTimeout(3500)
        const info = {
          today: '2027-03-10',
          venues: [{ id: '新馆' }, { id: '老馆', address: '测试地址' }],
          products: [{ id: 'week', name: '新人周卡', u: 2, w: 0, price: 12900, days: 7 }],
          lessons: [
            {
              id: 91,
              gym: '新馆',
              level: '启蒙',
              duration: 60,
              starts: '2027-03-10T17:30:00+08:00',
              available: 2,
              guest_open: true,
            },
          ],
        }
        await p.route('**/api/config', (r) => r.fulfill({ json: { demo: true, phone: true } }))
        let booking
        await p.route('**/api/login', (r) =>
          r.fulfill({ json: { role: 'student', needsBinding: true, guestToken: 'test' } }),
        )
        await p.route('**/api/discover', (r) => r.fulfill({ json: info }))
        await p.route('**/api/visit', (r) => {
          booking = r.request().postDataJSON()
          return r.fulfill({
            json: { ...info, visit: { id: 6, stage: '已预约', trial_lid: 91, memo: '新馆 · 17:30' } },
          })
        })
        await p.goto(root + '/student/')
        await p.locator('.bottom').getByText('微信手机号一键登录').waitFor()
        info.lessons[0].available = 1
        await refresh(p, '/api/discover')
        await p.locator('.discover .session').filter({ hasText: '余 1 席' }).waitFor()
        assert.equal(await p.getByText('输入绑定码', { exact: false }).count(), 0)
        await p.locator('.dock').getByText('我的').click()
        await p.locator('.backup').waitFor()
        await p.locator('.sheet .close').click()
        await p.locator('.pass').first().click()
        const sheet = p.locator('.discover .sheet')
        await sheet.getByText('仅限首购', { exact: false }).waitFor()
        await sheet.locator('.close').click()
        await p.locator('.sites').getByText('老馆', { exact: false }).click()
        await sheet.getByText('测试地址').waitFor()
        await sheet.locator('.close').click()
        await p.locator('.discover .session').first().click()
        await sheet.locator('input').fill('13900000000')
        await sheet.locator('.trial').click()
        assert.equal(booking, undefined)
        await sheet.locator('.consent').click()
        await sheet.locator('.trial').click()
        await sheet.getByText('已预留', { exact: false }).waitFor()
        assert.deepEqual(booking, { gym: '新馆', mobile: '13900000000', consent: true, lid: 91 })
        await p.close()
      })
      await check('测试登录只提交手填号码，校验错误后可重新输入、切换号码', async () => {
        const p = await browser.newPage({ viewport: { width: 375, height: 812 } })
        p.setDefaultTimeout(3800)
        p.on('pageerror', (e) => errors.push(e.message))
        let calls = []
        await p.route('**/api/config', (r) =>
          r.fulfill({ json: { demo: true, preview: true, phone: false } }),
        )
        await p.route('**/api/login', (r) => {
          const body = r.request().postDataJSON()
          calls.push(body)
          return r.fulfill({
            json: { role: 'student', preview: true, guestToken: 'test', studentReady: false },
          })
        })
        await p.route('**/api/discover', (r) =>
          r.fulfill({ json: { today: '2027-03-10', venues: [{ id: '新馆' }], products: [], lessons: [] } }),
        )
        await p.goto(root + '/student/')
        await p.locator('.bottom').getByText('手机号登录').click()
        const field = p.locator('.login-number input')
        await field.fill('123')
        await exact(p, '进入进化空间').click()
        await exact(p, '请输入正确的 11 位手机号').waitFor()
        assert.equal(calls.length, 1)
        await field.fill('')
        await field.pressSequentially('13900000009', { delay: 60 })
        assert.equal(await field.inputValue(), '13900000009')
        await exact(p, '进入进化空间').click()
        await exact(p, '号码未登记，已进入访客模式').waitFor()
        await p.locator('.bottom').getByText('手机号登录').click()
        await field.waitFor()
        assert.equal(await field.inputValue(), '')
        assert.equal(calls[1].previewPhone, '13900000009')
        assert.equal(calls[1].phoneCode, undefined)
        await p.close()
      })
      await check('新家长从卡片进入，跨登录保留报价，免登记意向完成首次购卡', async () => {
        const p = await browser.newPage({ viewport: { width: 375, height: 812 } })
        p.setDefaultTimeout(4800)
        p.on('pageerror', (e) => errors.push(e.message))
        const product = { id: 'week', name: '新人周卡', price: 12900, u: 2, w: 0, days: 7 }
        const { id, ...offer } = product
        let submitted,
          visits = 0
        const auth = (
          await app.inject({ method: 'POST', url: '/api/login', payload: { role: 'student' } })
        ).json()
        const data = (
          await app.inject({ url: '/api/state', headers: { authorization: 'Bearer ' + auth.token } })
        ).json()
        await p.route('**/api/config', async (r) => {
          await new Promise((resolve) => setTimeout(resolve, 500))
          await r.fulfill({ json: { demo: true, preview: true } })
        })
        await p.route('**/api/login', (r) => {
          const pending = !!r.request().postDataJSON().previewPhone
          return r.fulfill({
            json: {
              role: 'student',
              preview: true,
              studentReady: pending,
              canEnroll: pending,
              mockPurchase: true,
              guestToken: 'pending',
            },
          })
        })
        await p.route('**/api/discover', (r) =>
          r.fulfill({
            json: {
              today: data.today,
              venues: [{ id: '新馆' }],
              products: [
                product,
                ...['体验卡', '轻享月卡', '成长月卡', '进阶季卡'].map((name, i) => ({
                  ...product,
                  id: 'option' + i,
                  name,
                })),
              ],
              lessons: [],
            },
          }),
        )
        await p.route('**/api/visit', (r) => {
          visits++
          return r.abort()
        })
        await p.route('**/api/enroll', (r) => {
          submitted = r.request().postDataJSON()
          return r.fulfill({ json: { kid: data.kid } })
        })
        await p.route('**/api/state*', (r) => r.fulfill({ json: data }))
        await p.goto(root + '/student/')
        await p.locator('.welcome-sign').waitFor()
        if (process.env.JH_SHOTS) await p.screenshot({ path: process.env.JH_SHOTS + '/启动.png' })
        await p.locator('.pass').first().click()
        for (const [width, height] of [
          [320, 600],
          [375, 812],
        ]) {
          await p.setViewportSize({ width, height })
          const button = await p.locator('.order-pass').boundingBox()
          assert(button && button.y >= 0 && button.y + button.height <= height)
        }
        await capture(p, '访客选购')
        await p.locator('.order-pass').click()
        await p.locator('.login-number input').fill('13900000139')
        await exact(p, '进入进化空间').click()
        await p.locator('.first-offer').filter({ hasText: '129' }).waitFor()
        await p.locator('.kid-input input').fill('测试新生')
        await p.locator('.age-input input').fill('6')
        await p.locator('.finish-profile').click()
        await p.locator('.number-error').filter({ hasText: '监护人' }).waitFor()
        assert.equal(submitted, undefined)
        await p.locator('.agreement').click()
        for (const width of [320, 375, 430]) {
          await p.setViewportSize({ width, height: width === 320 ? 600 : 812 })
          await capture(p, '首次购买-' + width)
          assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        }
        await p.locator('.finish-profile').click()
        await p.locator('.heading').filter({ hasText: '我的课程卡' }).waitFor()
        assert.deepEqual(submitted, {
          name: '测试新生',
          age: 6,
          consent: true,
          purchase: { sku: id, offer: { ...offer, enabled: true } },
        })
        assert.equal(visits, 0)
        await p.close()
      })
      await check('后台手机号建档、显示尾号、解除关联，默认不签发备用码', async () => {
        const w = await open('/', '消息与设置', 1280)
        w.on('dialog', (d) => d.accept())
        await exact(w.locator('aside'), '学员管理').click()
        await w.getByText('新建学员或教练', { exact: false }).click()
        await w.locator('section input').first().fill('手机号测试')
        await w.locator('section input[type=tel]').fill('13900001234')
        await exact(w, '保存档案').click()
        const detail = w.locator('tr').filter({ hasText: '手机号测试' }).getByText('查看档案')
        await detail.click()
        await w.getByText('尾号 1234', { exact: false }).waitFor()
        await exact(w, '解除手机号关联').click()
        await w.locator('section').waitFor({ state: 'hidden' })
        await detail.click()
        await exact(w, '尚未登记手机号').waitFor()
        await w.close()
      })
      await check('馆长新增教练、签发绑定码、排课、停课并拦截重复手机号', async () => {
        const w = await open('/', '消息与设置', 1280)
        w.on('dialog', (d) => d.accept())
        const menu = (t) => exact(w.locator('aside'), t).click()
        const add = async (name) => {
          await exact(w, '新增教练').click()
          await w.locator('section input').first().fill(name)
          await w.locator('section input[type=tel]').fill('13900000003')
          await exact(w, '保存并授权').click()
        }
        await menu('消息与设置')
        await add('测试教练')
        const staff = w.locator('.row').filter({ hasText: '测试教练' })
        await staff.getByText('签发绑定码').click()
        await exact(w, '一次性绑定码').waitFor()
        assert.equal((await w.locator('section h2').innerText()).length, 24)
        await exact(w, '关闭').click()
        await menu('经营总览')
        await w.locator('.fastlane').getByText('新建班次').click()
        await w.locator('section select').nth(1).selectOption({ label: '测试教练' })
        await w.locator('section input[type=checkbox]').last().check()
        await exact(w, '检查冲突并发布').click()
        await w.locator('section').waitFor({ state: 'hidden' })
        await menu('排课与班次')
        const row = w.locator('tbody tr').filter({ hasText: '测试教练' })
        await row.getByText('查看名单').click()
        await exact(w, '停课并退回次数').click()
        await row.getByText('停课').waitFor()
        await menu('消息与设置')
        await add('重复号码')
        await exact(w, '该号码已关联其他教练').waitFor()
        assert.equal(await w.locator('.row').filter({ hasText: '重复号码' }).count(), 0)
        await w.close()
      })
      await check('馆长新增卡种、改价、学员一键买卡和订单对账、停售', async () => {
        const w = await open('/', '消息与设置', 1280)
        await exact(w, '卡种与售价').click()
        await exact(w, '＋ 新增卡种').click()
        const form = w.locator('.catalog-editor')
        await form.getByLabel('卡种名称').fill('春日训练卡')
        await form.getByLabel('售价').fill('169.50')
        await form.getByLabel('有效期').fill('23')
        await form.getByLabel('通用课次').fill('3')
        await form.getByLabel('周内课次').fill('1')
        await capture(w, '编辑卡种')
        await exact(w, '保存卡种').click()
        const row = w.locator('tr').filter({ hasText: '春日训练卡' })
        await row.getByText('编辑').click()
        await form.getByLabel('售价').fill('159.90')
        await exact(w, '保存卡种').click()
        await row.filter({ hasText: '159.9' }).waitFor()
        const p = await open('/student/', '我的预约')
        await p.locator('.student-name').click()
        await p.locator('.sheet .item').filter({ hasText: '林小满' }).click()
        await p.locator('.student-name').filter({ hasText: '林小满' }).waitFor()
        await exact(p, '购买课程').click()
        await p.locator('.sheet .card').filter({ hasText: '春日训练卡' }).getByText('选购').click()
        await p.locator('.checkout').filter({ hasText: '159.9' }).click()
        await p.locator('.card').filter({ hasText: '春日训练卡' }).filter({ hasText: '通用 3' }).waitFor()
        await row.getByText('暂停销售').click()
        await row.getByText('恢复销售').waitFor()
        await exact(w, '订单与对账').click()
        await w
          .locator('tr')
          .filter({ hasText: '春日训练卡' })
          .filter({ hasText: '模拟已付' })
          .filter({ hasText: '林小满' })
          .waitFor()
        await w.close()
        await p.close()
      })
      await check('排课日期与时段、人数联动、发布后定位和刷新保留、场馆筛选', async () => {
        const w = await open('/', '消息与设置', 1280)
        await exact(w.locator('aside'), '排课与班次').click()
        await w.getByText('＋ 新建班次').click()
        const form = w.locator('section')
        await form.getByLabel('班型').selectOption('启蒙')
        const cap = form.getByLabel('班次人数')
        assert.equal(await cap.inputValue(), '5')
        const time = form.getByLabel('开课时间')
        await exact(form, '17:30').click()
        await form.getByRole('alert').filter({ hasText: '转场' }).waitFor()
        await time.fill('21:25')
        await cap.fill('6')
        const alert = form.getByRole('alert')
        assert.match(await alert.innerText(), /20:00/)
        assert.match(await alert.innerText(), /5 人/)
        assert(await form.locator('.submit').isDisabled())
        await capture(w, 'errors')
        await cap.fill('5')
        await form.locator('.current').click()
        assert(await form.getByLabel('2027-03-15').isDisabled())
        await form.getByLabel('下个月').click()
        await form.getByLabel('2027-04-01').click()
        await time.fill('1730')
        assert.equal(await time.inputValue(), '17:30')
        await exact(form, '+5 分').click()
        assert.equal(await time.inputValue(), '17:35')
        await exact(form, '18:40').click()
        await capture(w, 'schedule')
        await w.setViewportSize({ width: 375, height: 760 })
        await w.waitForTimeout(350)
        assert(
          await form
            .locator('.submit')
            .evaluate((e) => e.getBoundingClientRect().bottom <= window.innerHeight),
        )
        await capture(w, 'small')
        assert(await form.evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
        await w.setViewportSize({ width: 1280, height: 780 })
        await exact(form, '检查冲突并发布').click()
        await w.locator('tr.published').waitFor()
        await w.reload()
        await w.locator('main h1').filter({ hasText: '排课与班次' }).waitFor()
        await w.locator('tbody tr').filter({ hasText: '18:40' }).waitFor()
        await exact(w.locator('.filters'), '老馆').click()
        await w.locator('.filter-tip button').click()
        await w.locator('tbody tr').filter({ hasText: '18:40' }).waitFor()
        await w.close()
      })
      await check('点名册跟随教练选中的日期', async () => {
        const p = await open('/coach/', '工作台')
        await p.locator('.day').nth(1).click()
        await exact(p, '点名').click()
        assert.match(await p.locator('.card').first().innerText(), /2027-03-11/)
        assert.equal(await p.getByText('点击调至开课时间').count(), 0)
      })
      await check('上课前不显示可点击的签到和结课操作', async () => {
        const p = await open('/coach/', '工作台')
        await exact(p, '点名').click()
        assert.equal(await exact(p, '签到').count(), 0)
        assert.equal(await exact(p, '核对并结课').count(), 0)
      })
      await check('仅有周内次数时老馆不能确认预约', async () => {
        await pool.query('update card set u=0 where kid=7')
        const p = await open('/student/', '我的预约')
        await p.locator('.card').filter({ hasText: '老馆' }).first().click()
        await p.locator('.sheet').waitFor()
        assert.equal(await exact(p, '确认预约').count(), 0)
        assert.match(await p.locator('.sheet').innerText(), /周内|通用次数/)
      })
      await pool.query('update card set u=6 where kid=7')
      await check('卡已到期时首页不把历史余额当作可用次数', async () => {
        await pool.query("update card set ends='2027-03-09' where kid=7")
        const p = await open('/student/', '我的预约')
        const hero = await p.locator('.hero').innerText()
        assert.match(hero, /已到期/)
        assert.doesNotMatch(hero, /剩余可预约次数/)
      })
      await pool.query("update card set ends='2027-03-31' where kid=7")
      await check('续费从原卡到期次日生效，不重叠扣费', async () => {
        const p = await open('/student/', '我的预约')
        await exact(p, '购买课程').click()
        await p.locator('.sheet .card').filter({ hasText: '轻享月卡' }).getByText('选购').click()
        await p.locator('.sheet').getByText('确认开卡').waitFor()
        assert.match(await p.locator('.sheet').innerText(), /2027-04-01/)
      })
      await check('当天已约时引导改约，不能重复确认', async () => {
        const p = await open('/student/', '我的预约')
        await p.locator('.card').filter({ hasText: '18:40' }).first().click()
        await exact(p, '确认预约').click()
        await exact(p, '查看预约').waitFor()
        await p.locator('.tabs').getByText('约课', { exact: true }).click()
        await p.locator('.card').filter({ hasText: '老馆' }).first().click()
        const panel = await p.locator('.sheet').innerText()
        assert.doesNotMatch(panel, /确认预约/)
        assert.match(panel, /已约|改约/)
      })
      await check('每张卡只显示自己的明细', async () => {
        await pool.query(
          "with g as (insert into card(kid,sku,begins,ends,u,w) values(7,'gift','2027-03-10','2027-04-08',0,1) returning id) insert into ledger(cid,op,du,dw,created) select id,'推荐赠课',0,1,now() from g",
        )
        const p = await open('/student/', '我的预约')
        await exact(p, '我的').click()
        await p.locator('.card').filter({ hasText: '推荐赠课' }).getByText('明细').click()
        const ledger = await p.locator('.sheet').innerText()
        assert.match(ledger, /推荐赠课/)
        assert.doesNotMatch(ledger, /开卡/)
      })
      await check('到期月卡续卡不受独立赠课卡阻挡', async () => {
        await pool.query("update card set ends='2027-03-09' where kid=7 and sku='plus'")
        const response = await app.inject({ method: 'POST', url: '/api/login', payload: { role: 'student' } })
        const result = await app.inject({
          method: 'POST',
          url: '/api/action',
          headers: { authorization: 'Bearer ' + response.json().token, 'idempotency-key': 'ui-renew-2027' },
          payload: { op: 'buy', kid: 7, sku: 'light', start: '2027-03-10' },
        })
        assert.equal(result.statusCode, 200, result.body)
      })
      await check('后台和两端在窄屏下不产生整页横向滚动', async () => {
        for (const [path, ready, width] of [
          ['/', '消息与设置', 768],
          ['/', '消息与设置', 1100],
          ['/student/', '我的预约', 320],
          ['/coach/', '工作台', 320],
        ]) {
          const p = await open(path, ready, width)
          const items =
            path === '/'
              ? [
                  '消息与设置',
                  '经营总览',
                  '排课与班次',
                  '学员管理',
                  '前台教务',
                  '卡种与售价',
                  '订单与对账',
                  '招生转化',
                ]
              : path === '/coach/'
                ? ['工作台', '点名', '反馈', '待办']
                : ['首页', '约课', '预约', '成长', '我的']
          for (const text of items) {
            if (path === '/') await p.locator('aside').getByText(text, { exact: true }).click()
            else await p.locator('.tabs').getByText(text, { exact: true }).click()
            const overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
            assert.equal(overflow, 0, path + ' ' + text + ' ' + width + 'px')
          }
        }
      })
    } else {
      const click = (p, t) => exact(p, t).click()
      const confirm = (p) => p.locator('uni-modal .uni-modal__btn_primary').click()
      const cardAt = (p, time) => p.locator('.card').filter({ hasText: time }).first()
      await check('学员下拉刷新保留已选日期与场馆，新发布的进阶课显示等级限制', async () => {
        const p = await browser.newPage({ viewport: { width: 375, height: 780 } })
        p.setDefaultTimeout(4500)
        await p.route('**/api/state*', async (route) => {
          const response = await route.fetch()
          const state = await response.json()
          state.user.preview = true
          state.lessons.push({
            id: 998,
            gym: '新馆',
            level: '进阶',
            duration: 60,
            starts: '2027-03-10T05:30:00Z',
            topic: '刚开课',
            teacher: '新教练',
            cap: 5,
            n: 0,
            waiting: 0,
            state: 'open',
          })
          state.lessons.push({
            id: 999,
            gym: '新馆',
            level: '进阶',
            duration: 60,
            starts: '2027-03-11T08:20:00Z',
            topic: '新发进阶课',
            teacher: '新教练',
            cap: 5,
            n: 0,
            waiting: 0,
            state: 'open',
          })
          await route.fulfill({ response, json: state })
        })
        await p.goto(root + '/student/')
        await click(p.locator('.tabs'), '约课')
        await p.locator('.card').filter({ hasText: '刚开课' }).filter({ hasText: '上课中' }).waitFor()
        await p.locator('.day').nth(1).click()
        const lesson = cardAt(p, '16:20')
        await lesson.filter({ hasText: '新发进阶课' }).waitFor()
        await p.locator('.chip').filter({ hasText: '新馆' }).click()
        await click(p, '所有等级')
        await lesson.waitFor({ state: 'hidden' })
        await click(p, '查看全部')
        await refresh(p)
        await p.locator('.chip.selected').filter({ hasText: '新馆' }).waitFor()
        await lesson.click()
        await p.locator('.sheet').filter({ hasText: '不能直接预约进阶班' }).waitFor()
        assert.equal(await p.locator('.sheet').getByText('确认预约').count(), 0)
        await p.close()
      })
      await check('只有一名学员时隐藏下拉箭头，仍可点击姓名管理学员', async () => {
        const p = await browser.newPage({ viewport: { width: 375, height: 780 } })
        p.setDefaultTimeout(4000)
        await p.route('**/api/state*', async (route) => {
          const response = await route.fetch()
          const state = await response.json()
          state.children = state.children.filter((x) => x.id === state.kid)
          await route.fulfill({ response, json: state })
        })
        await p.goto(root + '/student/')
        await exact(p, '我的预约').waitFor()
        assert.equal(await p.locator('.student-name').innerText(), '林小宇')
        assert.equal(await p.locator('.student-chevron').count(), 0)
        await p.locator('.student-name').click()
        await p.locator('.sheet .item').filter({ hasText: '林小宇' }).waitFor()
        await p.close()
      })
      await check('切换孩子、开通周卡、预约体验课并切回原学员', async () => {
        const p = await open('/student/', '我的预约')
        const name = p.locator('.student-name .bold')
        assert.equal(await name.innerText(), '林小宇')
        const arrow = p.locator('.student-chevron')
        const labelBox = await name.boundingBox()
        const arrowBox = await arrow.boundingBox()
        assert.ok(Math.abs(labelBox.y + labelBox.height / 2 - arrowBox.y - arrowBox.height / 2) < 1)
        await arrow.click()
        await p.locator('.sheet .item').filter({ hasText: '林小满' }).click()
        await name.filter({ hasText: '林小满' }).waitFor()
        await click(p, '购买课程')
        await p.locator('.sheet .card').filter({ hasText: '新人周卡' }).getByText('选购').click()
        await p.locator('.sheet .item').filter({ hasText: '只买卡，稍后约课' }).getByText('已选').waitFor()
        await p.locator('.sheet .item').filter({ hasText: '余 ' }).first().click()
        await p.locator('.sheet .checkout').click()
        await exact(p, '查看预约').waitFor()
        await click(p, '我的')
        const ticket = await p.locator('.card').filter({ hasText: '新人周卡' }).first().innerText()
        assert.match(ticket, /通用 1/)
        assert.match(ticket, /冻结 1/)
        assert.equal(await p.getByText('病假暂停').count(), 0)
        await name.click()
        await p.locator('.sheet .item').filter({ hasText: '林小宇' }).click()
        await name.filter({ hasText: '林小宇' }).waitFor()
        assert.match(await p.locator('.hero').innerText(), /成长月卡/)
      })
      await check('预约、跨馆改约、正常取消后两类余额还原', async () => {
        const p = await open('/student/', '我的预约')
        await cardAt(p, '18:40').click()
        await click(p, '确认预约')
        await click(p, '查看预约')
        await click(p, '改约')
        await cardAt(p, '老馆').click()
        await click(p, '确认改约')
        await cardAt(p, '老馆').getByText('查看预约').waitFor()
        assert.match(await cardAt(p, '老馆').innerText(), /查看预约/)
        await click(p, '查看预约')
        await click(p, '取消预约')
        await confirm(p)
        await exact(p, '查看预约').waitFor({ state: 'hidden' })
        await click(p, '我的')
        const balance = await p.locator('.card').first().innerText()
        assert.match(balance, /通用 6 · 周内 2 · 冻结 0/)
      })
      await check('学员预约同步至教练、签到、结课、草稿与发布、后台统计', async () => {
        const a = await open('/student/', '我的预约')
        const c = await open('/coach/', '工作台')
        const w = await open('/', '消息与设置', 1280)
        const tick = async (t) => {
          await w.locator('header button').first().click()
          await w.locator('section input').fill(t)
          await click(w, '同步三端')
          await exact(w, '模拟 ' + t).waitFor()
          await refresh(c)
          await exact(c, '模拟 ' + t).waitFor()
        }
        await cardAt(a, '18:40').click()
        await click(a, '确认预约')
        await exact(a, '查看预约').waitFor()
        await capture(a, '预约成功')
        await refresh(c)
        await cardAt(c, '18:40').click()
        const child = c.locator('.item').filter({ hasText: '林小宇' })
        await child.waitFor()
        await click(c, '本班点检')
        for (const field of ['区域状态', '器材状态', '上班交接'])
          await c.locator('.sheet label, .sheet uni-label').filter({ hasText: field }).first().click()
        await click(c, '完成点检')
        await exact(c, '已点检').waitFor()
        await tick('18:40')
        await child.getByText('签到').click()
        await child.getByText('已到').waitFor()
        await capture(c, '学员签到')
        assert.equal(await exact(c, '核对并结课').count(), 0)
        await tick('19:40')
        await click(c, '核对并结课')
        await confirm(c)
        await child.getByText('写反馈').click()
        await c.locator('textarea').first().fill('路线记忆练习\n连续跨越')
        await c.locator('textarea').nth(1).fill('能独立识别第一个转弯')
        await c.locator('input').first().fill('尝试连续完成两个转弯')
        await click(c, '存草稿')
        await c.locator('.sheet').waitFor({ state: 'hidden' })
        await click(a, '成长')
        await refresh(a)
        await exact(a, '待反馈').waitFor()
        assert.equal(await a.getByText('能独立识别第一个转弯').count(), 0)
        await child.getByText('写反馈').click()
        const saved = await c.locator('textarea').nth(1).inputValue()
        await click(c, '预览并发布')
        await confirm(c)
        await c.locator('.sheet').waitFor({ state: 'hidden' })
        await refresh(a)
        await a.locator('.note').filter({ hasText: '能独立识别第一个转弯' }).waitFor()
        await click(w, '刷新')
        await exact(w.locator('.metrics'), '1').waitFor()
        await capture(a, '课后反馈')
        assert.equal(saved, '能独立识别第一个转弯')
        assert.match(await a.locator('.note').first().innerText(), /尝试连续完成两个转弯/)
      })
      await check('教练按体验编号签到、撤销并复核到馆，后台同步显示', async () => {
        const lesson = (
          await pool.query(
            "insert into lesson(gym,coach,starts,duration,level,topic,zone,cap,weekday,guest_open) values('新馆',2,'2027-03-10 16:20+08',60,'基础','体验班','蓝线区',2,true,true) returning id",
          )
        ).rows[0].id
        const id = (
          await pool.query(
            "insert into lead(source,memo,stage,created,trial_lid) values('小程序体验','访客','已预约',now(),$1) returning id",
            [lesson],
          )
        ).rows[0].id
        const c = await open('/coach/', '工作台')
        await cardAt(c, '16:20').click()
        const guest = c.locator('.item').filter({ hasText: '体验 T' + id })
        await guest.getByText('签到').click()
        await guest.getByText('已到').click()
        await guest.getByText('签到').click()
        await guest.getByText('已到').waitFor()
        await capture(c, '体验签到')
        await click(c, '核对并结课')
        await confirm(c)
        await exact(c, '已结课').waitFor()
        const w = await open('/', '消息与设置', 1280)
        await exact(w, '排课与班次').click()
        await w
          .locator('tbody tr')
          .filter({ hasText: '陈教练' })
          .filter({ hasText: '16:20' })
          .getByText('查看名单')
          .click()
        assert.match(await w.locator('section').innerText(), new RegExp('T' + id + ' · 已到馆'))
        await capture(w, '后台到课')
      })
    }
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
}
