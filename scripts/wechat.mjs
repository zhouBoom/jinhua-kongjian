// Build one WeChat mini program from two maintained role projects.
import { readFileSync, writeFileSync, cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
const dir = mkdtempSync(resolve('student/.weixin-'))
const output = resolve('student/dist/build/weixin')
const read = (p) => readFileSync(p, 'utf8')
try {
  cpSync('student/src', dir, { recursive: true })
  mkdirSync(dir + '/pages/coach')
  const coach = read('coach/src/pages/home/index.vue').replace('/static/jump.svg', '/static/coach.svg')
  writeFileSync(dir + '/pages/coach/index.vue', coach)
  cpSync('coach/src/static/jump.svg', dir + '/static/coach.svg')
  const pages = JSON.parse(read(dir + '/pages.json'))
  pages.pages.push({ path: 'pages/coach/index', style: { navigationBarTitleText: '进化空间' } })
  writeFileSync(dir + '/pages.json', JSON.stringify(pages))
  const manifest = JSON.parse(read(dir + '/manifest.json'))
  if (process.env.WX_APPID) {
    if (!/^https:\/\//.test(process.env.VITE_API_URL || '')) throw Error('正式包须指定 HTTPS API 地址')
    manifest['mp-weixin'].appid = process.env.WX_APPID
  }
  writeFileSync(dir + '/manifest.json', JSON.stringify(manifest))
  execFileSync('npm', ['run', 'mp', '-w', 'student'], {
    env: { ...process.env, UNI_INPUT_DIR: dir, UNI_OUTPUT_DIR: output, VITE_UNIFIED: 'true' },
    stdio: 'inherit',
  })
  const pagesBuilt = JSON.parse(read(output + '/app.json')).pages
  if (pagesBuilt.length !== 2) throw Error('微信双入口未生成')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
