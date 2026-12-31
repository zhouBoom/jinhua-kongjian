import { createHash, randomBytes } from 'node:crypto'
import { invalid, transaction } from './domain.mjs'
import { phoneKey } from './wechat.mjs'

const hash = (value) => createHash('sha256').update(value).digest('hex')
const id = (v) => Number.isSafeInteger(v) && v > 0
const digest = (v) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)

// Only a signed one-time WeChat ticket can reach this path. The client flag
// controls presentation. No client-supplied phone may select a real account.
function group() {
  const env = process.env
  if (
    !env.JH_LOGIN_KEY ||
    !(Date.parse(env.JH_PREVIEW_UNTIL) > Date.now()) ||
    env.WX_CLOUD_PHONE !== '0' ||
    env.WX_PHONE_LIMIT !== '0'
  )
    return null
  let g
  try {
    g = JSON.parse(env.JH_PREVIEW_GROUP)
  } catch {
    return null
  }
  if (
    !id(g?.coach) ||
    !id(g.kid) ||
    !digest(g.coachKey) ||
    !digest(g.kidKey) ||
    g.coachKey === g.kidKey ||
    !Array.isArray(g.kids) ||
    !g.kids.every(id) ||
    !g.kids.includes(g.kid) ||
    !Array.isArray(g.lessons) ||
    !g.lessons.length ||
    !g.lessons.every(id)
  )
    return null
  return g
}
export const previewAllowed = (visitor) => digest(visitor) && !!group()

export async function previewLogin(pool, visitor, phone, role, familyOnly) {
  const g = group()
  invalid(digest(visitor) && g, '体验登录已关闭', 403)
  const key = phoneKey(phone, false)
  return transaction(pool, async ({ one, q }) => {
    const staff =
      key === g.coachKey &&
      (await one(
        "select id from users where id=$1 and role='coach' and active and openid is null and coach_phone_key=$2",
        g.coach,
        key,
      ))
    const coach = !!staff && !familyOnly
    invalid(role === 'auto' || (role === 'coach' && coach), '教练号码已变更，请重新登录', 403)
    let uid = coach ? staff.id : null
    if (
      key === g.kidKey &&
      (await one(
        'select id from child where id=$1 and guardian_phone_key=$2 and guardian_uid is null',
        g.kid,
        key,
      ))
    ) {
      const account = await one(
        "insert into users(name,role,openid) values('测试监护人','student',$1) on conflict(role,openid) do update set name=excluded.name returning id,active",
        'preview:' + key,
      )
      invalid(account.active, '测试身份已停用', 403)
      uid = account.id
      await q('update family set revoked=true where uid=$1 and kid<>$2 and revoked is not true', uid, g.kid)
      await q(
        'insert into family(uid,kid) values($1,$2) on conflict(uid,kid) do update set revoked=false',
        uid,
        g.kid,
      )
    }
    const token = randomBytes(32).toString('hex')
    const expires = new Date(Math.min(Date.parse(process.env.JH_PREVIEW_UNTIL), Date.now() + 8 * 3600000))
    await q(
      'insert into sessions(token,uid,expires,visitor) values($1,$2,$3,$4)',
      hash(token),
      uid,
      expires,
      uid ? 'trial:' + visitor : visitor,
    )
    return {
      role: coach ? 'coach' : 'student',
      preview: true,
      studentReady: !coach && !!uid,
      hasCoach: !!staff,
      ...(uid ? { token } : { guestToken: token }),
    }
  })
}

// Evaluate under the same transaction as state/action. A mixed roster must
// never be exposed or settled by someone using a shared test identity.
export async function previewScope(db, user, action) {
  if (!user.preview) return null
  const g = group()
  invalid(g, '体验登录已关闭', 401)
  const staff = user.role === 'coach'
  const valid = staff
    ? user.id === g.coach &&
      (await db.one(
        'select 1 from users where id=$1 and active and openid is null and coach_phone_key=$2',
        user.id,
        g.coachKey,
      ))
    : user.role === 'student' &&
      (await db.one(
        `select 1 from users u join family f on f.uid=u.id join child c on c.id=f.kid
       where u.id=$1 and u.openid=$2 and c.id=$3 and c.guardian_uid is null and c.guardian_phone_key=$4
       and f.revoked is not true and not exists(select 1 from family where uid=u.id and kid<>c.id and revoked is not true)`,
        user.id,
        'preview:' + g.kidKey,
        g.kid,
        g.kidKey,
      ))
  invalid(valid, '测试身份已变更，请重新登录', 401)
  const allowed = await db.q(
    `select id from lesson l where l.coach=$1 and l.id=any($2::int[])
     and not exists(select 1 from booking b where b.lid=l.id and not(b.kid=any($3::int[])))
     and not exists(select 1 from queue w where w.lid=l.id and not(w.kid=any($3::int[])))
     and not exists(select 1 from lead v where v.trial_lid=l.id and v.stage in ('已预约','已到馆','已购卡','未到场'))`,
    g.coach,
    g.lessons,
    g.kids,
  )
  const ids = new Set(allowed.map((x) => x.id))
  if (action) {
    const ok = '仅支持操作指定的测试班次'
    if (action.kid != null) invalid(!staff && action.kid === g.kid, ok, 403)
    if (action.lid != null) invalid(ids.has(action.lid), ok, 403)
    if (action.bid != null) {
      const booking = await db.one('select kid,lid from booking where id=$1', action.bid)
      invalid(booking && ids.has(booking.lid) && (staff || booking.kid === g.kid), ok, 403)
    }
  }
  return ids
}
