// Build one WeChat mini program from two maintained role projects.
import { readFileSync, writeFileSync, cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
const dir = mkdtempSync(resolve('student/.weixin-'))
const output = resolve(process.env.WX_APPID ? 'dist/进化空间' : 'student/dist/build/weixin')
const read = (p) => readFileSync(p, 'utf8')
try {
  cpSync('student/src', dir, { recursive: true })
  mkdirSync(dir + '/pages/coach')
  const coach = read('coach/src/pages/home/index.vue').replace('/static/jump.svg', '/static/coach.svg')
  writeFileSync(dir + '/pages/coach/index.vue', coach)
  cpSync('coach/src/static/jump.svg', dir + '/static/coach.svg')
  const pages = JSON.parse(read(dir + '/pages.json'))
  pages.pages.push({
    path: 'pages/coach/index',
    style: JSON.parse(read('coach/src/pages.json')).pages[0].style,
  })
  writeFileSync(dir + '/pages.json', JSON.stringify(pages))
  const manifest = JSON.parse(read(dir + '/manifest.json'))
  const { WX_APPID, VITE_WX_ENV, VITE_WX_SERVICE, VITE_API_URL } = process.env
  if (WX_APPID || VITE_WX_ENV || VITE_WX_SERVICE || VITE_API_URL) {
    if (!/^wx[0-9a-f]{16}$/i.test(WX_APPID || '')) throw Error('请设置正确的小程序 WX_APPID')
    if (VITE_WX_ENV || VITE_WX_SERVICE) {
      if (VITE_API_URL || !/^[\w-]+$/.test(VITE_WX_ENV || '') || !/^[\w-]+$/.test(VITE_WX_SERVICE || ''))
        throw Error('云托管模式请同时指定环境 ID 和服务名，并清空 VITE_API_URL')
    } else if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(VITE_API_URL || '')) {
      throw Error('正式包须指定云环境和服务名或 HTTPS API 地址')
    }
    manifest['mp-weixin'].appid = WX_APPID
  }
  writeFileSync(dir + '/manifest.json', JSON.stringify(manifest))
  execFileSync('npm', ['run', 'mp', '-w', 'student'], {
    env: { ...process.env, UNI_INPUT_DIR: dir, UNI_OUTPUT_DIR: output, VITE_UNIFIED: 'true' },
    stdio: 'inherit',
  })
  const pagesBuilt = JSON.parse(read(output + '/app.json')).pages
  for (const page of pagesBuilt) {
    if (!JSON.parse(read(output + '/' + page + '.json')).enablePullDownRefresh)
      throw Error(page + ' 未启用下拉刷新')
  }
  if (pagesBuilt.join(',') !== 'pages/home/index,pages/coach/index') throw Error('微信双入口未生成')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
