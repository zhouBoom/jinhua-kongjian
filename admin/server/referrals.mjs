import { randomBytes } from 'node:crypto'
import { invalid } from './domain.mjs'
export async function issue({ one }, uid, kid) {
  const link = await one(
    `insert into referral_code(code,uid,kid)
    select $1,uid,kid from family where uid=$2 and kid=$3 and revoked is not true
    on conflict(uid,kid) do update set uid=excluded.uid returning code`,
    randomBytes(12).toString('hex'),
    uid,
    kid,
  )
  invalid(link, '未绑定该学员', 403)
  return link.code
}
export async function attribute({ q }, visitor, code, openid) {
  if (typeof code !== 'string' || !/^[a-f0-9]{24}$/.test(code)) return
  await q(
    `insert into referral(visitor,code) select $1,r.code from referral_code r
    join users u on u.id=r.uid where r.code=$2 and u.active and exists(select 1 from family f where f.uid=r.uid and f.kid=r.kid and f.revoked is not true) and u.openid is distinct from $3
    and not exists(select 1 from users where openid=$3)
    on conflict(visitor) do nothing`,
    visitor,
    code,
    openid,
  )
}
export async function linkFamily({ q }, visitor, guardian, kid) {
  await q(
    `update referral set guardian=$2,kid=$3,status='待首课'
    where visitor=$1 and guardian is null and not exists(select 1 from family f join users u on u.id=f.uid where f.kid=$3 and f.revoked is not true and coalesce(u.openid,'') not like 'preview:%')
    and not exists(select 1 from booking where kid=$3 and state='attended')
    and not exists(select 1 from referral where kid=$3 or guardian=$2)`,
    visitor,
    guardian,
    kid,
  )
}
export async function reward({ one, q }, kid, today, now) {
  const r = await one(
    `select r.visitor,c.uid,c.kid from referral r join referral_code c using(code)
    join users u on u.id=c.uid where r.kid=$1 and r.status='待首课' and u.active and exists(select 1 from family f where f.uid=c.uid and f.kid=c.kid and f.revoked is not true)
    and not exists(select 1 from family f where (f.uid=c.uid and f.kid=$1) or (f.uid=r.guardian and f.kid=c.kid))`,
    kid,
  )
  if (!r) return
  const { n } = await one(
    `select count(*)::int n from referral r join referral_code c using(code)
    where c.uid=$1 and to_char(r.rewarded,'YYYY-MM')=left($2,7)`,
    r.uid,
    today,
  )
  if (n >= 4) {
    await q("update referral set status='本月已达上限' where visitor=$1", r.visitor)
    return
  }
  const gift = await one(
    `insert into card(kid,sku,begins,ends,u,w) values($1,'gift',$2::date,$2::date+29,0,1) returning id`,
    r.kid,
    today,
  )
  await q("insert into ledger(cid,op,du,dw,created) values($1,'推荐赠课',0,1,$2)", gift.id, now)
  await q(
    "update referral set status='已赠课',gift=$2,rewarded=$3 where visitor=$1",
    r.visitor,
    gift.id,
    today,
  )
  await q(
    "insert into message(kid,body,created) values($1,'新学员已完成首课，获赠 1 次周内课，含今日 30 天有效。',$2)",
    r.kid,
    now,
  )
}
