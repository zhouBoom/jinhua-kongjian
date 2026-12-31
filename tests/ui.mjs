import { strict as assert } from 'node:assert'
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')
export default async function ui(app, pool) {
  const root = await app.listen({ host: '127.0.0.1', port: 0 })
  const browser = await chromium.launch({ executablePath: process.env.JH_CHROME, headless: true })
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
        assert.equal(await exact(p, '核对并结课 →').count(), 0)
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
      await check('有效期重叠的月卡不提供开卡确认', async () => {
        const p = await open('/student/', '我的预约')
        await exact(p, '购买课程').click()
        await p.locator('.sheet .card').filter({ hasText: '轻享月卡' }).getByText('查看').click()
        await p.locator('.sheet').getByText('确认开卡').waitFor()
        assert.doesNotMatch(await p.locator('.sheet').innerText(), /模拟开卡/)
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
        await p.locator('.card').filter({ hasText: '推荐赠课' }).getByText('明细 ›').click()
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
      const refresh = async (p) => {
        const response = p.waitForResponse((r) => r.url().includes('/api/state'))
        await p.locator('.brand .tap').last().click()
        assert.ok((await response).ok())
      }
      const confirm = (p) => p.locator('uni-modal .uni-modal__btn_primary').click()
      const cardAt = (p, time) => p.locator('.card').filter({ hasText: time }).first()
      await check('切换孩子、开通周卡、预约体验课并切回原学员', async () => {
        const p = await open('/student/', '我的预约')
        await p.getByText('林小宇 ﹀').click()
        await p.locator('.sheet .item').filter({ hasText: '林小满' }).click()
        await p.getByText('林小满 ﹀').waitFor()
        await click(p, '购买课程')
        await p.locator('.sheet .card').filter({ hasText: '新人周卡' }).getByText('查看').click()
        await p.locator('.sheet .button').last().click()
        await confirm(p)
        await exact(p, '查看预约').waitFor()
        await click(p, '我的')
        const ticket = await p.locator('.card').filter({ hasText: '新人周卡' }).first().innerText()
        assert.match(ticket, /通用 1/)
        assert.match(ticket, /冻结 1/)
        assert.equal(await p.getByText('病假暂停').count(), 0)
        await p.getByText('林小满 ﹀').click()
        await p.locator('.sheet .item').filter({ hasText: '林小宇' }).click()
        await p.getByText('林小宇 ﹀').waitFor()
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
        await refresh(c)
        await cardAt(c, '18:40').click()
        const child = c.locator('.item').filter({ hasText: '林小宇' })
        await child.waitFor()
        await click(c, '本班点检 ›')
        for (const field of ['区域状态', '器材状态', '上班交接'])
          await c.locator('.sheet label, .sheet uni-label').filter({ hasText: field }).first().click()
        await click(c, '完成点检')
        await exact(c, '已点检').waitFor()
        await tick('18:40')
        await child.getByText('签到').click()
        await child.getByText('✓ 已到').waitFor()
        assert.equal(await exact(c, '核对并结课 →').count(), 0)
        await tick('19:40')
        await click(c, '核对并结课 →')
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
        assert.equal(saved, '能独立识别第一个转弯')
        assert.match(await a.locator('.note').first().innerText(), /尝试连续完成两个转弯/)
      })
    }
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
}
