import { attachLead } from './visit.mjs'
import { createHash, randomBytes } from 'node:crypto'
import { invalid, transaction } from './domain.mjs'
import { phoneKey } from './wechat.mjs'

const hash = (value) => createHash('sha256').update(value).digest('hex')

// A signed WeChat ticket identifies the visitor, not the owner of the phone.
// Only enable this on a time-limited test deployment with synthetic data.
export function previewEnabled() {
  const env = process.env
  return (
    env.JH_PREVIEW_MODE === 'roster' &&
    !!env.JH_LOGIN_KEY &&
    Date.parse(env.JH_PREVIEW_UNTIL) > Date.now() &&
    env.WX_CLOUD_PHONE === '0' &&
    env.WX_PHONE_LIMIT === '0'
  )
}
export const previewAllowed = (visitor) =>
  typeof visitor === 'string' && /^[0-9a-f]{64}$/.test(visitor) && previewEnabled()

export async function previewLogin(pool, visitor, phone, role, familyOnly) {
  invalid(previewAllowed(visitor), '体验登录已关闭', 403)
  const key = phoneKey(phone, false)
  return transaction(pool, async ({ one, q }) => {
    const staff = await one("select id from users where role='coach' and active and coach_phone_key=$1", key)
    const coach = !!staff && !familyOnly
    invalid(role === 'auto' || (role === 'coach' && coach), '教练号码已变更，请重新登录', 403)
    let uid = coach ? staff.id : null
    if (!coach && (await one('select 1 from child where guardian_phone_key=$1', key))) {
      // Keep the temporary family separate from permanent WeChat bindings.
      const account = await one(
        "insert into users(name,role,openid) values('测试监护人','student',$1) on conflict(role,openid) do update set name=excluded.name returning id,active",
        'preview:' + key,
      )
      invalid(account.active, '测试身份已停用', 403)
      uid = account.id
      await q(
        `update family set revoked=true where uid=$1 and revoked is not true
      and not exists(select 1 from child where id=family.kid and guardian_phone_key=$2)`,
        uid,
        key,
      )
      await q(
        'insert into family(uid,kid) select $1,id from child where guardian_phone_key=$2 on conflict(uid,kid) do update set revoked=false',
        uid,
        key,
      )
    }
    if (!coach && uid) {
      const kids = await q('select kid from family where uid=$1 and revoked is not true', uid)
      if (kids.length === 1) await attachLead({ q, one }, visitor, key, kids[0].kid)
    }
    const token = randomBytes(32).toString('hex')
    const expires = new Date(Math.min(Date.parse(process.env.JH_PREVIEW_UNTIL), Date.now() + 8 * 3600000))
    await q(
      'insert into sessions(token,uid,expires,visitor,enroll_key,enroll_tail) values($1,$2,$3,$4,$5,$6)',
      hash(token),
      uid,
      expires,
      uid ? 'trial:roster:' + visitor : visitor,
      uid ? null : key,
      uid ? null : phone.slice(-4),
    )
    return {
      role: coach ? 'coach' : 'student',
      preview: true,
      studentReady: !coach,
      canEnroll: !uid,
      hasCoach: !!staff,
      ...(uid ? { token } : { guestToken: token }),
    }
  })
}

// Recheck revocation in the same transaction that handles the user's data.
// Lesson and booking permissions are always enforced in domain.mjs.
export async function assertPreviewSession(db, user, token) {
  if (!user.preview) return
  invalid(
    previewEnabled() &&
      (await db.one(
        `select 1 from sessions s join users u on u.id=s.uid where s.token=$1 and u.id=$2 and u.active
     and s.expires>now() and s.visitor like 'trial:roster:%' and u.role=$3 and (
       (u.role='coach' and u.coach_phone_key is not null)
       or (u.role='student' and (select bool_and(coalesce(u.openid='preview:'||c.guardian_phone_key,false))
          from family f join child c on f.kid=c.id where f.uid=u.id and f.revoked is not true))
     )`,
        token,
        user.id,
        user.role,
      )),
    '登录已过期',
    401,
  )
}
