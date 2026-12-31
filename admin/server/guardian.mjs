import { randomBytes } from 'node:crypto'
import { invalid, transaction } from './domain.mjs'
import { linkFamily } from './referrals.mjs'
import { phoneKey } from './wechat.mjs'

export async function saveGuardian(pool, admin, body, demo) {
  invalid(admin.role === 'admin', '仅馆长可配置监护人', 403)
  const { kid, name, level, age, phone, revoke } = body
  const key = revoke === true ? null : phoneKey(phone, demo)
  return transaction(pool, async ({ one, q }) => {
    let id = kid
    if (id == null && key) {
      invalid(typeof name === 'string' && name.trim().length && name.length <= 24, '请填写学员姓名', 400)
      invalid(
        Number.isInteger(age) && age >= 3 && age <= 18 && ['基础', '启蒙', '进阶'].includes(level),
        '请核对分级和年龄',
        400,
      )
      id = (
        await one('insert into child(name,level,age) values($1,$2,$3) returning id', name.trim(), level, age)
      ).id
    }
    invalid(Number.isInteger(id), '请选择学员', 400)
    const child = await one('select guardian_phone_key,guardian_uid from child where id=$1', id)
    invalid(child, '学员不存在', 404)
    if (key === child.guardian_phone_key) return { ok: true, id }
    if (child.guardian_phone_key) {
      const preview = await one(
        "select id from users where role='student' and openid=$1",
        'preview:' + child.guardian_phone_key,
      )
      if (preview) {
        await q('update family set revoked=true where uid=$1 and kid=$2', preview.id, id)
        await q('delete from sessions where uid=$1', preview.id)
      }
    }
    if (child.guardian_uid) {
      // Keep referral history and all independently granted family members intact.
      await q('update family set revoked=true where uid=$1 and kid=$2', child.guardian_uid, id)
      await q('delete from sessions where uid=$1', child.guardian_uid)
    }
    await q(
      'update child set guardian_phone_key=$1,guardian_tail=$2,guardian_uid=null where id=$3',
      key,
      key ? phone.slice(-4) : null,
      id,
    )
    await q('update invitation set expires=now() where kid=$1 and used is null', id)
    await q(
      'insert into audit(uid,request,action,target,created) values($1,$2,$3,$4,now())',
      admin.id,
      randomBytes(16).toString('hex'),
      key ? 'guardianPhone' : 'guardianRevoke',
      { kid: id },
    )
    return { ok: true, id }
  })
}

export async function studentAccount(db, { openid, key, visitor, staff, inviteKid }) {
  const { one, q } = db
  let user = await one("select * from users where role='student' and openid=$1", openid)
  const matches = key
    ? await q('select id from child where guardian_phone_key=$1 and guardian_uid is null order by id', key)
    : []
  if (!user && (inviteKid || matches.length || (key && !staff))) {
    user = await one("insert into users(name,role,openid) values('监护人','student',$1) returning *", openid)
  }
  if (!user) return {}
  invalid(user.active, '账号已停用', 403)
  let linked = !!(await one('select 1 from family where uid=$1 and revoked is not true', user.id))
  if (inviteKid) matches.push({ id: inviteKid })
  for (const { id } of matches) {
    if (!linked && !staff) await linkFamily(db, visitor, user.id, id)
    await q(
      'insert into family(uid,kid) values($1,$2) on conflict(uid,kid) do update set revoked=false',
      user.id,
      id,
    )
    if (key) {
      await q('update child set guardian_uid=$1 where id=$2', user.id, id)
      await q('update invitation set expires=now() where kid=$1 and used is null', id)
    }
    linked = true
  }
  return { user, linked }
}
