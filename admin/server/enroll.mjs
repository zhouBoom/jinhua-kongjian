import { createHash } from 'node:crypto'
import { z } from 'zod'
import { day, domain, invalid, payload, transaction } from './domain.mjs'
import { linkFamily } from './referrals.mjs'
import { attachLead } from './visit.mjs'
import { previewAllowed } from './preview.mjs'

const form = z
  .object({
    name: z.string().trim().min(1).max(12),
    age: z.number().int().min(3).max(18),
    consent: z.literal(true),
    purchase: payload.pick({ sku: true, offer: true }).required().optional(),
  })
  .strict()

// Never accept a phone number, level, family or user ID from the profile form.
export function enroll(pool, token, body, mockPurchase) {
  const data = form.parse(body)
  const digest = createHash('sha256').update(JSON.stringify(data)).digest('hex')
  const request = 'enroll-' + createHash('sha256').update(token).digest('hex')
  return transaction(pool, async (db) => {
    const { one, q } = db
    const session = await one('select * from sessions where token=$1 and expires>now() for update', token)
    invalid(session?.visitor, '请重新登录', 401)
    if (session.uid) {
      const prior = await one(
        "select result from audit where uid=$1 and request=$2 and action='selfEnroll'",
        session.uid,
        request,
      )
      invalid(prior?.result.digest === digest, '该登录已完成建档，请重新进入', 409)
      return { kid: prior.result.kid }
    }
    const { visitor, enroll_key: key, enroll_uid: verified } = session
    const preview = !verified
    invalid(key && (!preview || previewAllowed(visitor)), '请重新登录并确认手机号', 403)
    invalid(
      !(await one('select id from child where guardian_phone_key=$1', key)),
      '此号码已有学员，请重新登录',
    )
    const user = verified
      ? await one("select id,role,active from users where id=$1 and role='student'", verified)
      : await one(
          "insert into users(name,role,openid) values('测试监护人','student',$1) on conflict(role,openid) do update set name=excluded.name returning id,role,active",
          'preview:' + key,
        )
    invalid(user?.active, '请联系场馆核对账号', 403)
    invalid(
      !(await one('select 1 from family where uid=$1 and revoked is not true', user.id)),
      '已有家庭档案，请重新登录',
    )
    const { id: kid } = await one(
      `insert into child(name,age,level,guardian_phone_key,guardian_tail,guardian_uid)
   values($1,$2,'启蒙',$3,$4,$5) returning id`,
      data.name,
      data.age,
      key,
      session.enroll_tail,
      verified,
    )
    await linkFamily(db, visitor, user.id, kid)
    await q('insert into family(uid,kid) values($1,$2)', user.id, kid)
    await attachLead(db, visitor, key, kid)
    await q(
      'update sessions set uid=$1,visitor=$2,enroll_key=null,enroll_tail=null,enroll_uid=null where token=$3',
      user.id,
      preview ? 'trial:roster:' + visitor : visitor,
      token,
    )
    const service = await domain(db, false, user, preview && mockPurchase(user))
    if (data.purchase) await service.act({ op: 'buy', kid, start: day(service.now), ...data.purchase })
    await q(
      "insert into audit(uid,request,action,target,result,created) values($1,$2,'selfEnroll',$3,$4,$5)",
      user.id,
      request,
      { kid, sku: data.purchase?.sku },
      { digest, kid },
      service.now,
    )
    return { kid }
  })
}
