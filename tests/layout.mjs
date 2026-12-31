import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'

export default async function layout(app) {
  const url = await app.listen({ host: '127.0.0.1', port: 0 })
  const browser = await chromium.launch({ executablePath: process.env.JH_CHROME, headless: true })
  const folder = process.env.JH_SHOTS
  if (folder) mkdirSync(folder, { recursive: true })
  let count = 0
  const errors = []
  const page = async (path, guest = false) => {
    const p = await browser.newPage({ viewport: { width: 375, height: 760 } })
    p.setDefaultTimeout(3800)
    p.on('pageerror', (err) => errors.push(err.message))
    if (guest) {
      await p.route('**/api/config', (r) => r.fulfill({ json: { demo: true, preview: true } }))
      await p.route('**/api/login', (r) =>
        r.fulfill({ json: { role: 'student', preview: true, guestToken: 'test' } }),
      )
      const info = {
        today: '2027-03-10',
        venues: [{ id: '新馆', address: '测试地址' }, { id: '老馆' }],
        products: [
          { id: 'week', name: '新人周卡', u: 2, w: 0, price: 12900, days: 7 },
          { id: 'mini', name: '轻享月卡', u: 5, w: 0, price: 29900, days: 30 },
        ],
        lessons: [
          {
            id: 1,
            gym: '新馆',
            level: '基础',
            duration: 60,
            starts: '2027-03-10T17:30:00+08:00',
            available: 4,
            guest_open: true,
          },
        ],
      }
      await p.route('**/api/discover', (r) => r.fulfill({ json: info }))
      await p.route('**/api/visit', (r) =>
        r.fulfill({
          json: { ...info, visit: { id: 6, stage: '已预约', trial_lid: 1, memo: '新馆 · 17:30' } },
        }),
      )
    }
    await p.goto(url + '/' + path + '/')
    await p.locator(guest ? '.dock' : '.tabs').waitFor()
    return p
  }
  const snap = async (p, id) => {
    await p.locator('uni-toast, .uni-toast').first().waitFor({ state: 'hidden' })
    if (['settle', 'publish'].includes(id)) {
      await p.locator('uni-modal .uni-modal__btn_primary').waitFor()
      await p
        .locator('uni-modal')
        .evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)))
    }
    for (const [width, height] of [
      [320, 640],
      [430, 890],
      [375, 760],
    ]) {
      await p.setViewportSize({ width, height })
      const problems = await p.evaluate(async () => {
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
        const out = []
        for (const e of document.querySelectorAll(
          '.screen,.mask,.sheet,.tabs,.card,.brand,.button,.chip,.day,.period,.pill,.entry-link,.session,.link,.item,.dock,.pass,.quick,.title,.metric,.bottom,.dates,.student-profile,.ic,.shortcuts,.sheet-head,.quiet-link,.field,.hero',
        )) {
          const rect = e.getBoundingClientRect()
          if (!rect.width) continue
          if (rect.left < -1 || rect.right > innerWidth + 1 || e.scrollWidth > e.clientWidth + 1)
            out.push(e.className + ' 越界 ' + (e.innerText || '').slice(0, 10))
          if (
            e.matches('.pill,.link,.sm,.period,.chip,.entry-link,.quiet-link') &&
            e.clientHeight >
              parseFloat(getComputedStyle(e).lineHeight) * 1.7 +
                parseFloat(getComputedStyle(e).paddingTop) +
                parseFloat(getComputedStyle(e).paddingBottom)
          )
            out.push('折行 ' + e.innerText)
        }
        for (const img of document.images)
          if (img.complete && !img.naturalWidth)
            out.push('图片加载失败 ' + img.getAttribute('src')?.slice(-45))
        return [...new Set(out)]
      })
      count++
      if (problems.length) errors.push(id + ' ' + width + ' ' + problems.join(','))
      if (folder && width !== 430) await p.screenshot({ path: folder + '/' + width + '-' + id + '.png' })
    }
  }
  const close = async (p) => p.locator('.sheet .close, .sheet .title .ic').first().click()
  const tab = async (p, t) => p.locator('.tabs').getByText(t, { exact: true }).click()
  try {
    const a = await page('student')
    for (const [i, t] of ['首页', '约课', '预约', '成长', '我的'].entries()) {
      await tab(a, t)
      await snap(a, 's' + i)
    }
    for (const [i, t] of [
      '明细',
      '切换学员',
      '订单与售后',
      '我的申请',
      '请假规则',
      '服务消息',
      '场馆指引',
      '病假暂停',
      '出勤申诉',
    ].entries()) {
      const el = a.locator('.card .item,.card .link').filter({ hasText: t }).first()
      await el.click()
      await a.locator('.sheet').waitFor()
      await snap(a, 'm' + i)
      await close(a)
    }
    await tab(a, '首页')
    await a.locator('.quick').nth(1).click()
    await snap(a, 'purchase')
    await a.locator('.sheet .item').filter({ hasText: '续费季卡' }).click()
    await snap(a, 'season')
    await close(a)
    await a.locator('.quick').nth(1).click()
    await a.locator('.sheet .sm').first().click()
    await snap(a, 'confirm')
    await close(a)
    await tab(a, '约课')
    for (const [i, h] of ['17:30', '18:40'].entries()) {
      await a.locator('.card').filter({ hasText: h }).first().click()
      await snap(a, 'book' + i)
      await close(a)
    }
    await a.locator('.day').nth(5).click()
    await a.getByText('登记想上的时段', { exact: true }).click()
    await snap(a, 'preference')
    await close(a)
    const c = await page('coach')
    for (const [i, t] of ['工作台', '点名', '反馈', '待办'].entries()) {
      await tab(c, t)
      await snap(c, 'c' + i)
    }
    for (let i = 0; i < 4; i++) {
      await c.locator('.card .item').nth(i).click()
      await snap(c, 'task' + i)
      await close(c)
    }
    await tab(c, '工作台')
    await c.getByText('课前点检', { exact: true }).click()
    await snap(c, 'inspect')
    await close(c)
    const act = async (p, text) => p.getByText(text, { exact: true }).first().click()
    const at = (p, time) => p.locator('.card').filter({ hasText: time }).first()
    await tab(a, '约课')
    await a.locator('.day').first().click()
    await at(a, '18:40').click()
    await act(a, '确认预约')
    await a.getByText('查看预约').waitFor()
    await act(a, '查看预约')
    await snap(a, 'reservation')
    await act(a, '改约')
    await snap(a, 'move')
    await act(a, '退出改约')
    await c.reload()
    await at(c, '18:40').click()
    await act(c, '本班点检')
    for (const t of ['区域状态', '器材状态', '上班交接'])
      await c.locator('.sheet uni-label').filter({ hasText: t }).first().click()
    await act(c, '完成点检')
    await c.getByText('已点检').waitFor()
    const tick = async (t) => {
      await c.locator('.brand .time').click()
      await act(c, t)
      await c.getByText('模拟 ' + t).waitFor()
    }
    const child = c.locator('.item').filter({ hasText: '林小宇' })
    await tick('18:40')
    await child.getByText('签到').click()
    await child.getByText('已到').waitFor()
    await tick('19:40')
    await act(c, '核对并结课')
    await snap(c, 'settle')
    await c.locator('uni-modal .uni-modal__btn_primary').click()
    await child.getByText('写反馈').click()
    await c.locator('textarea').first().fill('路线记忆')
    await c.locator('textarea').nth(1).fill('能够独立记住路线')
    await c.locator('input').first().fill('下次尝试连续完成两次')
    await snap(c, 'write')
    await act(c, '存草稿')
    await c.locator('.sheet').waitFor({ state: 'hidden' })
    await tab(c, '反馈')
    await snap(c, 'draft')
    await act(c, '编辑草稿')
    await act(c, '预览并发布')
    await snap(c, 'publish')
    await c.locator('uni-modal .uni-modal__btn_primary').click()
    await c.locator('.sheet').waitFor({ state: 'hidden' })
    await act(c, '已发布')
    await snap(c, 'published')
    await a.reload()
    await tab(a, '成长')
    await a.locator('.note').waitFor()
    await snap(a, 'growth')
    const g = await page('student', true)
    await snap(g, 'guest')
    for (let i = 0; i < 4; i++) {
      await g.locator('.dock-btn').nth(i).click()
      await snap(g, 'g' + i)
      await close(g)
    }
    await g.locator('.bottom .trial').click()
    await snap(g, 'login')
    await g.getByText('关闭', { exact: true }).first().click()
    await g.locator('.discover .session').first().click()
    await g.locator('.consent').click()
    await snap(g, 'trial')
    await g.locator('.sheet input').fill('13900000000')
    await g.locator('.sheet .trial').click()
    await g.getByText('已预留', { exact: false }).waitFor()
    await snap(g, 'receipt')
  } finally {
    await browser.close()
    console.log(count, '个页面与尺寸组合', errors.length, '个异常', errors.slice(0, 12))
  }
  assert.deepEqual(errors, [])
}
