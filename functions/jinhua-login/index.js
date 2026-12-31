const cloud = require('wx-server-sdk')
const { randomBytes, createHmac } = require('node:crypto')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
exports.main = async () => {
  const { OPENID, APPID } = cloud.getWXContext()
  const key = process.env.JH_LOGIN_KEY
  if (!key || !OPENID || APPID !== process.env.JH_MINI_ID) throw Error('请从进化空间小程序登录')
  const body = Buffer.from(
    JSON.stringify([APPID, OPENID, Date.now(), randomBytes(16).toString('hex')]),
  ).toString('base64url')
  return body + '.' + createHmac('sha256', key).update(body).digest('hex')
}
