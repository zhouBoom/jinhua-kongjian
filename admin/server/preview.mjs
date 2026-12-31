import { createHash, randomBytes } from 'node:crypto'
import { invalid, transaction } from './domain.mjs'
import { phoneKey } from './wechat.mjs'

const hash = (value) => createHash('sha256').update(value).digest('hex')

// Only called after verifying a one-time WeChat login ticket. The preview
// client flag is a UI hint, never proof of identity.
export function previewAllowed(visitor) {
  return (
    !!process.env.JH_LOGIN_KEY &&
    !!visitor &&
    visitor === process.env.JH_PREVIEW_VISITOR &&
    Date.parse(process.env.JH_PREVIEW_UNTIL) > Date.now()
  )
}

export async function previewLogin(pool, visitor, phone, role, familyOnly) {
  invalid(previewAllowed(visitor), '仅指定的测试微信可使用手机号预览', 403)
  const key = phoneKey(phone, false)
  return transaction(pool, async ({ one, q }) => {
    const staff = await one("select id from users where role='coach' and active and coach_phone_key=$1", key)
    const coach = !!staff && !familyOnly
    invalid(role === 'auto' || (role === 'coach' && coach), '教练号码已变更，请重新登录', 403)
    let uid = coach ? staff.id : null
    if (!coach) {
      const kids = await q('select id from child where guardian_phone_key=$1 order by id', key)
      if (kids.length) {
        // Separate preview identity. No real OpenID/guardian ownership or invitations change.
        const account = await one(
          "insert into users(name,role,openid) values('测试监护人','student',$1) on conflict(role,openid) do update set name=excluded.name returning id,active",
          'preview:' + key,
        )
        invalid(account.active, '测试身份已停用', 403)
        uid = account.id
        for (const kid of kids)
          await q(
            'insert into family(uid,kid) values($1,$2) on conflict(uid,kid) do update set revoked=false',
            uid,
            kid.id,
          )
      }
    }
    const token = randomBytes(32).toString('hex')
    const expires = new Date(Math.min(Date.parse(process.env.JH_PREVIEW_UNTIL), Date.now() + 8 * 3600000))
    await q(
      'insert into sessions(token,uid,expires,visitor) values($1,$2,$3,$4)',
      hash(token),
      uid,
      expires,
      visitor,
    )
    return {
      role: coach ? 'coach' : 'student',
      preview: true,
      studentReady: !coach,
      hasCoach: !!staff,
      ...(uid ? { token } : { guestToken: token }),
    }
  })
}
