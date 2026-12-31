const cloud = require('wx-server-sdk')
const { randomBytes, createHmac } = require('node:crypto')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

async function verifyPhone({ cloudID, phoneCode }, appid) {
  const valid = (value) => typeof value === 'string' && value.length > 0 && value.length < 512
  let info
  if (valid(cloudID)) {
    const { list } = await cloud.getOpenData({ list: [cloudID] })
    info = list?.[0]?.data ?? list?.[0]
  } else if (valid(phoneCode)) {
    const result = await cloud.openapi.phonenumber.getPhoneNumber({ code: phoneCode })
    if (result.errCode || result.errcode) throw Error('verify')
    info = result.phoneInfo || result.phone_info
  }
  if (
    (info?.watermark?.appid || info?.watermark?.appId) !== appid ||
    String(info.countryCode) !== '86' ||
    !/^1[3-9]\d{9}$/.test(info.purePhoneNumber)
  )
    throw Error('invalid')
  return createHmac('sha256', process.env.COACH_PHONE_KEY).update(info.purePhoneNumber).digest('hex')
}
exports.main = async (event = {}) => {
  const { OPENID, APPID } = cloud.getWXContext()
  const key = process.env.JH_LOGIN_KEY
  if (!key || !OPENID || !APPID || APPID !== process.env.JH_MINI_ID) throw Error('请从进化空间小程序登录')
  function ticket(...claims) {
    const body = Buffer.from(
      JSON.stringify([APPID, OPENID, Date.now(), randomBytes(16).toString('hex'), ...claims]),
    ).toString('base64url')
    return body + '.' + createHmac('sha256', key).update(body).digest('hex')
  }
  if (!event.cloudID && !event.phoneCode) return ticket()
  try {
    if (!(process.env.COACH_PHONE_KEY?.length >= 32)) throw Error('config')
    const res = await fetch(new URL('/api/phone-reserve', process.env.JH_API_ORIGIN), {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket: ticket('reserve') }),
    })
    if (!res.ok || !(await res.json()).ok) return { phoneError: '手机号验证暂不可用，可稍后再试或使用备用码' }
    return ticket('phone', await verifyPhone(event, APPID))
  } catch {
    return { phoneError: '微信手机号核验失败，请重试或使用备用码' }
  }
}
