import { createHmac } from 'node:crypto'
import { invalid } from './domain.mjs'

const demoKey = 'demo-only-synthetic-phone-numbers'
export function phoneKey(phone, demo) {
  invalid(typeof phone === 'string' && /^1[3-9]\d{9}$/.test(phone), '请输入有效的大陆手机号', 400)
  const key = demo ? demoKey : process.env.COACH_PHONE_KEY
  invalid(key?.length >= 32, '请先配置教练手机号匹配密钥', 409)
  return createHmac('sha256', key).update(phone).digest('hex')
}
export async function phoneEnabled(pool) {
  const limit = Number(process.env.WX_PHONE_LIMIT || 0)
  if (!Number.isSafeInteger(limit) || limit <= 0 || !(process.env.COACH_PHONE_KEY?.length >= 32)) return false
  return (await pool.query('select used from phone_budget where id=1')).rows[0]?.used < limit
}
let cached
async function wxPost(path, body) {
  return fetch('https://api.weixin.qq.com/' + path, {
    signal: AbortSignal.timeout(6500),
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}
async function wxToken() {
  const { WX_APPID: appid, WX_SECRET: secret } = process.env
  invalid(appid && secret, '请配置微信登录', 503)
  if (cached?.appid === appid && cached.until > Date.now()) return cached.token
  const result = await (
    await wxPost('cgi-bin/stable_token', {
      grant_type: 'client_credential',
      appid,
      secret,
      force_refresh: false,
    })
  ).json()
  invalid(result.access_token, '微信接口暂不可用', 503)
  cached = { appid, token: result.access_token, until: Date.now() + (result.expires_in - 180) * 1000 }
  return cached.token
}
export async function verifiedKey(pool, code) {
  invalid(typeof code === 'string' && code.length > 0 && code.length < 512, '请重新授权手机号', 400)
  invalid(await phoneEnabled(pool), '手机号验证暂不可用，请用绑定码', 409)
  const token = await wxToken()
  await reservePhone(pool)
  return exchangePhone(token, code)
}
export async function reservePhone(pool) {
  invalid(await phoneEnabled(pool), '手机号验证暂不可用', 409)
  // A shared, cumulative cap. Reserve before calling WeChat, including ambiguous failures.
  const reserved = await pool.query(
    'update phone_budget set used=used+1 where id=1 and used<$1 returning used',
    [Number(process.env.WX_PHONE_LIMIT)],
  )
  invalid(reserved.rows.length, '验证次数已达上限，请用绑定码', 409)
}
async function exchangePhone(token, code) {
  const data = await (
    await wxPost('wxa/business/getuserphonenumber?access_token=' + encodeURIComponent(token), { code })
  ).json()
  const info = data.phone_info
  invalid(
    data.errcode === 0 &&
      info?.watermark?.appid === process.env.WX_APPID &&
      String(info.countryCode) === '86',
    '微信手机号核验未通过，请重新授权或使用绑定码',
    403,
  )
  return phoneKey(info.purePhoneNumber, false)
}
export async function miniCode(scene) {
  const env_version = process.env.WX_CODE_VERSION || 'trial'
  invalid(['release', 'trial', 'develop'].includes(env_version), '请核对小程序码版本')
  const r = await wxPost('wxa/getwxacodeunlimit?access_token=' + encodeURIComponent(await wxToken()), {
    scene,
    page: 'pages/home/index',
    env_version,
    check_path: env_version === 'release',
    width: 430,
  })
  const type = r.headers.get('content-type')?.split(';')[0]
  invalid(r.ok && ['image/jpeg', 'image/png'].includes(type), '生成小程序码失败，请检查版本与微信配置')
  return 'data:' + type + ';base64,' + Buffer.from(await r.arrayBuffer()).toString('base64')
}
