import { createHmac, timingSafeEqual, createHash } from 'node:crypto'
import { invalid } from './domain.mjs'
export async function consumeTicket(pool, ticket, purpose = 'login') {
  const key = process.env.JH_LOGIN_KEY
  const valid = (ok) => invalid(ok, '微信授权已失效，请重试', 401)
  valid(
    key?.length >= 32 && typeof ticket === 'string' && /^[A-Za-z0-9_-]{40,512}\.[0-9a-f]{64}$/.test(ticket),
  )
  const [body, signature] = ticket.split('.')
  valid(timingSafeEqual(createHmac('sha256', key).update(body).digest(), Buffer.from(signature, 'hex')))
  const [appid, openid, at, nonce, kind = 'login', digest] = JSON.parse(
    Buffer.from(body, 'base64url').toString(),
  )
  valid(appid === process.env.WX_APPID && openid && nonce && Math.abs(Date.now() - at) < 90000)
  valid(kind === purpose || (purpose === 'login' && kind === 'phone' && /^[a-f0-9]{64}$/.test(digest)))
  // A nonce marker has no user and can never serve as an authenticated session.
  const id = 'wx:' + createHash('sha256').update(nonce).digest('hex')
  const result = await pool.query(
    `with expired as (delete from sessions where expires<now())
    insert into sessions(token,expires) values($1,now()+interval '4 minutes') on conflict do nothing returning token`,
    [id],
  )
  valid(result.rows.length === 1)
  return { openid, phone: kind === 'phone' ? digest : null }
}
