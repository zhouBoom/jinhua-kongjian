import { z } from 'zod'
import { invalid, transaction, domain, day } from './domain.mjs'
import { phoneKey } from './wechat.mjs'
// Only claim an intent for the same signed visitor AND the same contact.
// A trial reservation retains its attendance stage even after a purchase.
export async function attachLead(db, visitor, key, kid) {
  const item = await db.one(
    `select id,mobile from lead where visitor=$1 and kid is null and mobile is not null
     and stage not in ('已取消','已购卡') order by id desc limit 1`,
    visitor,
  )
  if (item && /^1[3-9]\d{9}$/.test(item.mobile) && phoneKey(item.mobile, false) === key)
    await db.q('update lead set kid=$1 where id=$2', kid, item.id)
}

const week = 7 * 86400000
const visit = z
  .object({
    gym: z.enum(['新馆', '老馆']),
    lid: z.number().int().positive().optional(),
    preference: z.enum(['周二至周五', '周末上午', '周末下午', '时间灵活']).optional(),
    mobile: z
      .string()
      .trim()
      .regex(/^1[3-9]\d{9}$/),
    consent: z.literal(true),
  })
  .strict()
export async function myVisit(db, visitor, now, kid = null, includeUnlinked = false) {
  if (!visitor) return null
  return (
    (await db.one(
      `select a.id,a.memo,a.stage,a.trial_lid,l.starts, (l.starts is null or l.starts>$2::timestamptz) as cancellable from lead a left join lesson l on l.id=a.trial_lid
   where a.visitor=$1 and ($3::int is null or a.kid=$3 or (a.kid is null and $4)) and (
    (a.trial_lid is null and a.stage in ('咨询','已预约') and a.created>$2::timestamptz-interval '7 days')
    or (l.state='open' and a.stage in ('已预约','已到馆','已购卡')
        and l.starts + l.duration * interval '1 minute' > $2)
   )
   order by a.id desc limit 1`,
      visitor,
      now,
      kid,
      includeUnlinked,
    )) || null
  )
}
async function catalog(db, visitor, now) {
  const products = await db.q(
    "select id,name,price,u,w,days from product where enabled and id<>'gift' order by price",
  )
  const venues = await db.q('select id,address,guide,phone,latitude,longitude from venue order by id')
  const lessons = await db.q(
    `select l.id,l.gym,l.level,l.starts,l.duration,l.guest_open,
    greatest(0,l.cap-(select count(*) from booking where lid=l.id and state in ('booked','attended','missed'))
      -(select count(*) from queue where lid=l.id)
      -(select count(*) from lead where trial_lid=l.id and stage in ('已预约','已到馆','已购卡')))::int as available
    from lesson l where state='open' and starts>$1 and starts<$2 order by starts,id`,
    now,
    new Date(day(+now + week) + 'T00:00:00+08:00'),
  )
  return { today: day(now), products, venues, lessons, visit: await myVisit(db, visitor, now) }
}
export function visitRoutes(app, pool, demo, getToken) {
  async function identity(req, db, write) {
    const record = await db.one(
      'select visitor,uid from sessions where token=$1 and expires>now()',
      getToken(req),
    )
    invalid(record?.visitor && (!write || !record.uid), '请重新登录后再试', 401)
    return record.visitor?.replace(/^trial:roster:/, '')
  }
  app.get('/api/discover', async (req) =>
    transaction(
      pool,
      async (db) => {
        const visitor = await identity(req, db, false)
        return catalog(db, visitor, (await domain(db, demo)).now)
      },
      false,
    ),
  )
  app.post('/api/visit', { config: { rateLimit: { max: 25, timeWindow: 60000 } } }, async (req) =>
    transaction(pool, async (db) => {
      const cancel = req.body?.cancel
      const visitor = await identity(req, db, !cancel)
      const service = await domain(db, demo)
      const now = service.now
      const existing = await myVisit(db, visitor, now)
      if (cancel) {
        invalid(existing && existing.id === cancel, '记录已更新，请刷新')
        invalid(existing.cancellable, '已开课，不能取消体验')
        await db.q("update lead set stage='已取消',mobile=null where id=$1", cancel)
        if (existing.trial_lid) await service.releaseVisit(existing.trial_lid)
      } else {
        const a = visit.parse(req.body)
        invalid(!existing, '已有预约或意向，请先查看记录')
        const recent = await db.one(
          "select count(*)::int n from lead where visitor=$1 and created>$2::timestamptz-interval '1 day'",
          visitor,
          now,
        )
        invalid(recent.n < 6, '今天操作次数已达上限，请联系场馆')
        let memo = a.gym + ' · ' + (a.preference || '时间灵活')
        if (a.lid) {
          const l = (await catalog(db, visitor, now)).lessons.find((x) => x.id === a.lid)
          invalid(
            l?.guest_open && l.duration === 60 && l.gym === a.gym && l.available > 0,
            '班次已满或未开放体验，请重新选择',
          )
          invalid(
            !(await db.one(
              "select 1 from lead where trial_lid=$1 and mobile=$2 and stage in ('已预约','已到馆','已购卡')",
              a.lid,
              a.mobile,
            )),
            '请联系场馆核实预约',
          )
          memo =
            l.gym +
            ' · ' +
            new Date(+l.starts + 28800000).toISOString().slice(5, 16).replace('T', ' ') +
            ' · ' +
            l.level +
            '班'
        }
        await db.q(
          "insert into lead(source,memo,stage,created,visitor,trial_lid,mobile) values('小程序体验',$1,$2,$3,$4,$5,$6)",
          memo,
          a.lid ? '已预约' : '咨询',
          now,
          visitor,
          a.lid || null,
          a.mobile,
        )
      }
      return catalog(db, visitor, now)
    }),
  )
}
