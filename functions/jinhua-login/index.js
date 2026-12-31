const cloud = require('wx-server-sdk')
const { randomBytes, createHmac } = require('node:crypto')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

// PG cloud calls can require a separate, least-privilege CAM identity.
// Never derive this identity or accept a phone number from the caller.
function phoneClient() {
  const { JH_WX_CALL_ID: secretId, JH_WX_CALL_KEY: secretKey } = process.env
  if (!secretId && !secretKey) return cloud
  if (!secretId || !secretKey) throw Error('config')
  return cloud.createNewInstance({ env: cloud.DYNAMIC_CURRENT_ENV, secretId, secretKey })
}

const valid = (value) => typeof value === 'string' && value.length > 0 && value.length < 512
function failure(stage, error) {
  // Only pass a bounded error code to the mini program. SDK errors may contain personal data.
  const raw = String(error?.errCode ?? error?.errcode ?? error?.code ?? '')
  const code = /^-?[1-9][0-9]{0,6}$/.test(raw) ? raw : ''
  if (error?.message === 'config') return { phoneError: '云端手机号配置不完整（配置）' }
  const msg = String(error?.errMsg || error?.message || '')
  if (/not authorized to perform operation|unauthorizedoperation/i.test(msg))
    return { phoneError: '云账号缺少调用权限（云授权）' }
  if (/INVALID_ACCESS_TOKEN|JsonWebTokenError/.test(msg))
    return { phoneError: '微信云调用鉴权失败（云凭证）' }
  if (code === '-604101') return { phoneError: '云函数缺少微信接口权限（权限）' }
  if (stage === 'reserve') return { phoneError: '验证服务连接失败（预检）' }
  if (stage === 'data') return { phoneError: '手机号来源或格式校验未通过（数据）' }
  return { phoneError: '微信核验失败（' + stage + (code || '异常') + '）' }
}

async function verifyPhone(event, appid) {
  const { cloudID, phoneCode } = event
  const byCode = valid(phoneCode)
  let info
  try {
    const api = phoneClient()
    if (byCode) {
      const result = await api.openapi.phonenumber.getPhoneNumber({ code: phoneCode })
      if (Number(result.errCode ?? result.errcode ?? 0) !== 0) return failure('C', result)
      info = result.phoneInfo ?? result.phone_info
    } else {
      const { list } = await api.getOpenData({ list: [cloudID] })
      info = list?.[0]?.data ?? list?.[0]
    }
  } catch (error) {
    return failure(byCode ? 'C' : 'D', error)
  }
  const number = info?.purePhoneNumber ?? info?.pure_phone_number
  if (
    (info?.watermark?.appid || info?.watermark?.appId) !== appid ||
    String(info?.countryCode ?? info?.country_code) !== '86' ||
    typeof number !== 'string' ||
    !/^1[3-9]\d{9}$/.test(number)
  )
    return failure('data')
  return createHmac('sha256', process.env.COACH_PHONE_KEY).update(number).digest('hex')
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
  if (!valid(event.cloudID) && !valid(event.phoneCode)) return { phoneError: '微信授权无效，请重新授权' }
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
  } catch (error) {
    return failure('reserve', error)
  }
  const proof = await verifyPhone(event, APPID)
  return typeof proof === 'string' ? ticket('phone', proof) : proof
}
