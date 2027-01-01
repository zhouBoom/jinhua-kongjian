import { classErrors, conflict, startsAt, weekday, zoneFor } from './schedule.mjs'
import { reward } from './referrals.mjs'
import { z } from 'zod'
export const invalid = (condition, msg, code = 409) => {
  if (!condition) throw Object.assign(new Error(msg), { statusCode: code })
}
export const day = (t) => new Date(+new Date(t) + 28800000).toISOString().slice(0, 10)
const min = 60000,
  D = 86400000,
  add = (t, n) => day(+new Date(t) + n * D)
const clock = (t) => new Date(+new Date(t) + 28800000).toISOString().slice(5, 16).replace('T', ' ')
const id = z.number().int().positive(),
  str = z.string().trim().min(1).max(300)
const terms = z
  .object({
    name: z.string().trim().min(1).max(24),
    price: z.number().int().min(1).max(99999999),
    u: z.number().int().min(0).max(999),
    w: z.number().int().min(0).max(999),
    days: z.number().int().min(0).max(3660),
    enabled: z.boolean(),
  })
  .strict()
const matches = (p, t) => t && Object.keys(terms.shape).every((key) => t[key] === p[key])
export const payload = z
  .object({
    op: str,
    offer: terms.optional(),
    previous: terms.optional(),
    kid: id.optional(),
    lid: id.optional(),
    bid: id.optional(),
    cid: id.optional(),
    tid: id.optional(),
    coach: id.optional(),
    cap: id.max(8).optional(),
    days: id.max(7).optional(),
    gym: z.enum(['新馆', '老馆']).optional(),
    sku: str.optional(),
    kind: str.optional(),
    memo: str.optional(),
    name: str.optional(),
    level: z.enum(['启蒙', '基础', '进阶']).optional(),
    start: z.iso.date().optional(),
    time: z.iso.time({ precision: -1 }).optional(),
    flag: z.boolean().optional(),
    guest: z.boolean().optional(),
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
    duration: z.union([z.literal(60), z.literal(90)]).optional(),
    ids: z.array(id).max(8).optional(),
    guestIds: z.array(id).max(8).optional(),
    address: str.optional(),
    phone: str.optional(),
  })
  .strict()

// Serialize short venue mutations across instances. DB constraints are a second line of defence.
export async function transaction(pool, work, write = true) {
  const c = await pool.connect()
  try {
    await c.query(write ? 'BEGIN' : 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    await c.query("SET LOCAL statement_timeout='5s'")
    if (write) await c.query('select pg_advisory_xact_lock(753813)')
    const q = async (sql, ...args) => (await c.query(sql, args)).rows
    const one = async (...args) => (await q(...args))[0]
    let value = await work({ q, one })
    await c.query('COMMIT')
    return value
  } catch (e) {
    await c.query('ROLLBACK')
    throw e
  } finally {
    c.release()
  }
}

export async function domain({ q, one }, demo, user, mockPurchase = false) {
  const simulated = demo || mockPurchase
  const now = demo ? (await one('select clock from runtime where id=1')).clock : new Date()
  const today = day(now),
    uid = user?.id,
    role = user?.role
  const requireRole = (...roles) => invalid(roles.includes(role), '当前身份没有操作权限', 403)
  const child = async (k) => {
    const row = await one(
      'select * from child where id=$1 and exists(select 1 from family where uid=$2 and kid=$1 and revoked is not true)',
      k,
      uid,
    )
    invalid(row, '未绑定该学员', 403)
    return row
  }
  const notice = (k, txt, key = null) =>
    q(
      'insert into message(kid,body,created,dedup) values($1,$2,$3,$4) on conflict do nothing',
      k,
      txt,
      now,
      key,
    )
  const lesson = async (lid) => {
    let l = await one('select * from lesson where id=$1 for update', lid)
    invalid(l, '班次不存在')
    return l
  }
  const seats = async (l) =>
    l.cap -
    (
      await one(
        `select (count(*)+(select count(*) from lead where trial_lid=$1 and stage in ('已预约','已到馆','已购卡')))::int n from booking where lid=$1 and state in ('booked','attended','missed')`,
        l.id,
      )
    ).n
  async function fill(l) {
    if (l.state !== 'open' || l.starts - now <= 30 * min) return
    const queue = await q('select * from queue where lid=$1 order by id', l.id)
    let n = (await seats(l)) - queue.filter((v) => v.until_at).length
    for (const v of queue.filter((v) => !v.until_at)) {
      if (n-- <= 0) break
      await q('update queue set until_at=$1 where id=$2', new Date(+now + 15 * min), v.id)
      await notice(
        v.kid,
        clock(l.starts) + ' ' + l.gym + ' 候补有位，请在 ' + clock(+now + 15 * min) + ' 前确认',
      )
    }
  }
  async function tick() {
    // Catch up when a scaled-to-zero service wakes after a release date.
    for (const batch of await q(
      `select c.id,c.kid,o.offer,c.begins from card c join orders o on o.id=c.oid
      where c.sku='season' and o.offer ? 'releases' and c.begins<=$1 and c.ends>=$1`,
      today,
    )) {
      for (const [i, at] of batch.offer.releases.entries()) {
        if (at > today) continue
        const op = '季卡第' + (i + 2) + '期'
        if (await one('select 1 from ledger where cid=$1 and op=$2', batch.id, op)) continue
        const u = batch.offer.u / 3,
          w = batch.offer.w / 3
        await q('update card set u=u+$1,w=w+$2 where id=$3', u, w, batch.id)
        await q('insert into ledger(cid,op,du,dw,created) values($1,$2,$3,$4,$5)', batch.id, op, u, w, now)
        await notice(batch.kid, op + '已到账')
      }
    }
    let expired = await q(
      `delete from queue x using lesson l where x.lid=l.id and (x.until_at<=$1 or l.starts<=$1) returning x.*`,
      now,
    )
    for (const x of expired) {
      await notice(x.kid, '候补结束，未扣次数')
      await fill(await lesson(x.lid))
    }
    for (const x of await q(
      `select b.id,b.kid,l.starts,l.gym from booking b join lesson l on l.id=b.lid where b.state='booked' and l.starts>$1 and l.starts<=$2 and not exists(select 1 from message where dedup='class-'||b.id)`,
      now,
      new Date(+now + 180 * min),
    ))
      await notice(x.kid, clock(x.starts) + ' ' + x.gym + ' 即将开课，请核对最新预约。', 'class-' + x.id)
    for (const x of await q(
      `select * from card where ends>=$1::date and ends-$1::date<=case when sku='week' then 2 else 7 end and not exists(select 1 from message where dedup='due-'||card.id||'-'||card.ends)`,
      today,
    ))
      await notice(x.kid, '课程卡将于 ' + x.ends + ' 到期，请及时查看余量。', 'due-' + x.id + '-' + x.ends)
  }
  const eligible = async (k, l, exclude = 0) => {
    const d = day(l.starts),
      person = await one('select * from child where id=$1', k)
    invalid(
      l.state === 'open' && l.starts > now && l.starts - now <= 7 * D,
      '仅可约未来 168 小时内的开放班次',
    )
    invalid(l.level === person.level && l.duration === 60, '请选同级 60 分钟课程')
    let other = await q(
      `select b.* from booking b where kid=$1 and id<>$2 and state in ('booked','attended','missed')`,
      k,
      exclude,
    )
    invalid(!other.some((x) => x.day === d), '当天已约过课，两馆合计每天一节')
    invalid(
      other.filter((x) => x.state === 'booked').length < (person.limited > now ? 1 : 2),
      '已达待上课上限',
    )
    const card = await one(
      `select * from card where kid=$1 and $2::date between begins and ends and (pause_start is null or $2::date not between pause_start and pause_end)
 and (u>0 or ($3 and w>0)) and (sku<>'week' or $4)
 order by ($3 and w>0) desc, ends,id limit 1 for update`,
      k,
      d,
      l.weekday,
      l.trial,
    )
    invalid(card, '没有适用卡或次数不足，请检查有效期、暂停期和场次')
    return { card, kind: l.weekday && card.w ? 'w' : 'u' }
  }
  async function record(b, op, n) {
    let du = b.kind === 'u' ? n : 0,
      dw = b.kind === 'w' ? n : 0
    await q('update card set u=u+$1,w=w+$2 where id=$3', du, dw, b.cid)
    await q(
      'insert into ledger(cid,bid,op,du,dw,created) values($1,$2,$3,$4,$5,$6)',
      b.cid,
      b.id,
      op,
      du,
      dw,
      now,
    )
  }
  async function book(k, l, queue = false) {
    const { card, kind } = await eligible(k, l),
      line = await q('select * from queue where lid=$1 order by id', l.id)
    const mine = line.find((x) => x.kid === k),
      free = await seats(l)
    if (queue) {
      invalid(!mine && free <= line.length && l.starts - now > 30 * min, '已排队、有余位或已转人工')
      await q('insert into queue(kid,lid) values($1,$2)', k, l.id)
      await notice(k, clock(l.starts) + ' 已加入候补，不占用次数')
      return
    }
    invalid(free > 0 && (mine?.until_at > now || free > line.length), '名额不足或候补邀请已失效')
    const b = await one(
      'insert into booking(kid,lid,cid,kind,day,created) values($1,$2,$3,$4,$5,$6) returning *',
      k,
      l.id,
      card.id,
      kind,
      day(l.starts),
      now,
    )
    await q('delete from queue where kid=$1 and lid=$2', k, l.id)
    await record(b, '冻结', -1)
    await q(
      "update booking set state='filled' where id=(select id from booking where lid=$1 and state='late' order by id limit 1)",
      l.id,
    )
    await notice(k, clock(l.starts) + ' ' + l.gym + ' 预约成功，冻结 1 次' + (kind === 'w' ? '周内' : '通用'))
    return b.id
  }
  async function cancel(b, forced) {
    invalid(b?.state === 'booked', '预约状态已变化')
    let l = await lesson(b.lid)
    invalid(l.starts > now, '已开课，需人工核对')
    let state = forced || (l.starts - now < 120 * min ? 'late' : 'cancelled')
    await q('update booking set state=$1 where id=$2', state, b.id)
    await record(b, '解冻', 1)
    await notice(
      b.kid,
      clock(l.starts) +
        ' ' +
        ({ late: '晚取消待核', stopped: '场馆停课', paused: '病假暂停' }[state] || '取消成功') +
        '，原次数已退回',
    )
    if (!forced || forced === 'paused') await fill(l)
    return state
  }
  async function review(k, source) {
    let { n } = await one(
      `select (count(*) filter(where b.state='missed') + (count(*) filter(where b.state='late'))/2)::int n from booking b join lesson l on b.lid=l.id where kid=$1 and l.state='closed' and b.day between $2::date-29 and $2::date`,
      k,
      today,
    )
    if (!source) {
      if (n < 2) await q('update child set limited=null where id=$1', k)
      return n
    }
    if (n === 1) await notice(k, '首次占位异常提醒，请提前取消或提交申诉。', 'warning-' + source.id)
    if (
      n >= 2 &&
      !(await one("select id from ticket where kid=$1 and kind='限制复核' and status='待处理'", k)) &&
      !(await one('select id from child where id=$1 and limited>$2', k, now))
    )
      await q(
        "insert into ticket(uid,kid,kind,memo,created,bid) values($1,$2,'限制复核','请复核近 30 天的占位异常',$3,$4)",
        uid,
        k,
        now,
        source.id,
      )
    return n
  }
  async function act(a) {
    let { op, kid: k, lid, bid, cid, tid, sku, memo, kind, flag } = a
    if (op === 'clock') {
      invalid(demo, '仅限本地测试', 403)
      let t = new Date(today + 'T' + a.time + ':00+08:00')
      invalid(t > now, '时间只能向前')
      await q('update runtime set clock=$1 where id=1', t)
      return
    }
    if (['book', 'move', 'cancel', 'queue', 'leave', 'buy', 'shift', 'read'].includes(op)) {
      requireRole('student')
      await child(k)
      if (op === 'read') return q('update message set seen=true where kid=$1', k)
      if (op === 'shift') {
        const c = await one(
          `select c.*,o.created from card c join orders o on c.oid=o.id where c.id=$1 and c.kid=$2 and not shifted and c.sku not in ('week','gift','season') and c.begins>$3::date`,
          cid,
          k,
          today,
        )
        invalid(c && a.start >= today && a.start <= add(c.created, 6), '生效日不可修改')
        invalid(
          !(await one(
            "select 1 from card where kid=$1 and id<>$2 and sku<>'gift' and begins <= $3::date+($4::date-$5::date) and ends >= $3::date",
            k,
            cid,
            a.start,
            c.ends,
            c.begins,
          )),
          '与其他课程卡有效期重叠',
        )
        invalid(
          !(await one(
            "select 1 from booking b join card c on c.id=b.cid where b.cid=$1 and b.state='booked' and b.day not between $2::date and $2::date+(c.ends-c.begins)",
            cid,
            a.start,
          )),
          '请先调整受影响的预约',
        )
        return q(
          'update card set begins=$1,ends=$1::date+(ends-begins),shifted=true where id=$2',
          a.start,
          cid,
        )
      }
      if (op === 'buy') {
        invalid(simulated, '当前环境未开启模拟购卡')
        const p = await one("select * from product where id=$1 and enabled and id<>'gift'", sku)
        invalid(p, '该卡已停售，请重新选择')
        if (!demo || a.offer) invalid(matches(p, a.offer), '卡种或售价已变更，请重新查看后购买')
        const season = sku === 'season'
        if (season)
          invalid(
            await one("select 1 from card where kid=$1 and sku in ('plus','light')", k),
            '季卡仅限月卡老会员续费',
          )
        const l = sku === 'week' && lid ? await lesson(lid) : null
        if (l) invalid(l.trial && l.duration === 60, '请选择开放周卡体验的班次')
        const begins = l ? day(l.starts) : a.start
        const last = await one(
          "select ends from card where kid=$1 and sku<>'gift' order by ends desc limit 1",
          k,
        )
        invalid(!(sku === 'week' && last), '新人周卡仅限首购')
        invalid(!last || begins > last.ends, '该生效日与原卡重叠，请选择原卡到期次日')
        invalid(
          begins && begins >= today && (begins <= add(today, 6) || (last && begins === add(last.ends, 1))),
          '请选择七天内或原卡到期次日生效',
        )
        let ends = add(begins, p.days - 1)
        const snapshot = terms.parse({
          name: p.name,
          u: p.u,
          w: p.w,
          days: p.days,
          price: p.price,
          enabled: p.enabled,
        })
        if (season) {
          const schedule = await one(
            `select ($1::date+interval '1 month')::date as second,
            ($1::date+interval '2 month')::date as third,($1::date+interval '3 month')::date-1 as last`,
            begins,
          )
          snapshot.releases = [schedule.second, schedule.third]
          ends = schedule.last
        }
        const o = await one(
          "insert into orders(kid,sku,gym,cents,created,status,offer) values($1,$2,$3,$4,$5,'模拟已付',$6) returning id",
          k,
          sku,
          l?.gym || '新馆',
          p.price,
          now,
          snapshot,
        )
        const u = season ? p.u / 3 : p.u,
          w = season ? p.w / 3 : p.w
        const c = await one(
          'insert into card(kid,sku,oid,begins,ends,u,w,issued_name) values($1,$2,$3,$4,$5,$6,$7,$8) returning id',
          k,
          sku,
          o.id,
          begins,
          ends,
          u,
          w,
          p.name,
        )
        await q("insert into ledger(cid,op,du,dw,created) values($1,'开卡',$2,$3,$4)", c.id, u, w, now)
        await q(
          "update lead set stage='已购卡' where kid=$1 and trial_lid is null and stage in ('咨询','已预约','已到馆')",
          k,
        )
        await notice(k, p.name + ' 模拟购买成功，未扣款。有效期 ' + begins + ' 至 ' + ends)
        if (l) await book(k, l)
        return c.id
      }
      if (op === 'cancel' || op === 'move') {
        let b = await one('select * from booking where kid=$1 and id=$2', k, bid)
        const state = await cancel(b)
        if (op === 'cancel') return state
        invalid(lid !== b.lid, '请选择其他班次')
        const target = await lesson(lid)
        if (
          state === 'cancelled' &&
          (await one("select id from card where id=$1 and sku='week' and begins=$2", b.cid, b.day))
        ) {
          const d = day(target.starts)
          invalid(
            !(await one(
              "select 1 from booking b join card c on c.id=b.cid where b.cid=$1 and b.state='booked' and b.day not between $2::date and $2::date+(c.ends-c.begins)",
              b.cid,
              d,
            )),
            '另一节课超出新有效期',
          )
          invalid(
            !(await one(
              "select 1 from card a join card b on a.kid=b.kid where a.id=$1 and b.id<>a.id and b.sku<>'gift' and b.begins<=$2::date+(a.ends-a.begins) and b.ends>=$2::date",
              b.cid,
              d,
            )),
            '改约后会与下一张课程卡重叠',
          )
          await q('update card set begins=$1,ends=$1::date+(ends-begins) where id=$2', d, b.cid)
        }
        return book(k, target)
      }
      const l = await lesson(lid)
      if (op === 'leave') {
        await q('delete from queue where lid=$1 and kid=$2', lid, k)
        return fill(l)
      }
      return book(k, l, op === 'queue')
    }
    if (op === 'ticket') {
      requireRole('student', 'coach')
      str.parse(memo)
      if (role === 'student') {
        await child(k)
        invalid(['季卡意向', '病假暂停', '退款', '申诉', '时段意向'].includes(kind), '申请类型错误')
        if (cid) invalid(await one('select id from card where id=$1 and kid=$2', cid, k), '课程卡不匹配')
        if (bid) invalid(await one('select id from booking where id=$1 and kid=$2', bid, k), '预约不匹配')
        if (['病假暂停', '退款'].includes(kind)) {
          let card = await one('select * from card where id=$1 and kid=$2', cid, k)
          invalid(card, '未找到课程卡')
          invalid(
            !(await one("select id from ticket where cid=$1 and status='待处理'", cid)),
            '该卡已有申请待处理',
          )
          if (kind === '病假暂停')
            invalid(
              a.days &&
                card.begins <= today &&
                card.ends >= today &&
                !card.pause_start &&
                !['week', 'gift', 'season'].includes(card.sku),
              '本期无法暂停，请联系前台',
            )
        }
      } else {
        invalid(!k && !bid && !cid && ['报修', '代班', '出勤更正', '分级'].includes(kind), '请按本人班次提交')
      }
      invalid(
        !(await one(
          "select id from ticket where uid=$1 and kid is not distinct from $2 and kind=$3 and memo=$4 and status='待处理'",
          uid,
          k,
          kind,
          memo,
        )),
        '已提交，请勿重复申请',
      )
      return q(
        'insert into ticket(uid,kid,kind,memo,created,cid,bid,days)values($1,$2,$3,$4,$5,$6,$7,$8)',
        uid,
        k,
        kind,
        memo,
        now,
        cid,
        bid,
        a.days,
      )
    }
    if (['check', 'guestCheck', 'inspect', 'settle', 'feedback'].includes(op)) {
      requireRole('coach')
      let l = await lesson(lid)
      invalid(l.coach === uid, '无权管理其他教练的课程', 403)
      if (op === 'feedback') {
        invalid(l.state === 'closed' && memo, '请先结课并填写反馈')
        const b = await one(
          "update booking set comment=$1,published=$2 where id=$3 and lid=$4 and state='attended' and not published returning *",
          memo,
          !!flag,
          bid,
          lid,
        )
        invalid(b, '只可编辑已到学员的未发布反馈')
        if (flag) await notice(b.kid, clock(l.starts) + ' ' + l.topic + ' 新反馈已发布')
        return
      }
      if (op === 'settle' && l.state === 'closed') return
      invalid(l.state === 'open', '该班次已停课或已结课')
      if (op === 'inspect') return q('update lesson set checked=true where id=$1', lid)
      invalid(now >= l.starts, '尚未开课，请先核对时间')
      if (op === 'guestCheck') {
        const checked = z.boolean().parse(flag)
        const guest = await one(
          "update lead set stage=$1 where id=$2 and trial_lid=$3 and stage in ('已预约','已到馆','未到场') returning id",
          checked ? '已到馆' : '已预约',
          tid,
          lid,
        )
        invalid(guest, '未找到本班可点名的体验预约，请刷新核对')
        return
      }
      if (op === 'check') {
        invalid(
          await one(
            "update booking set checked=$1 where id=$2 and lid=$3 and state='booked' returning id",
            !!flag,
            bid,
            lid,
          ),
          '学员不在本班',
        )
        return
      }
      invalid(now - l.starts >= l.duration * min, '请在下课后核对结课')
      const list = await q("select * from booking where lid=$1 and state='booked'", lid)
      invalid(
        a.ids &&
          a.ids.length === list.filter((b) => b.checked).length &&
          list.every((x) => x.checked === a.ids.includes(x.id)),
        '出勤已变化，请刷新核对',
      )
      const visits = await q(
        "select id,stage from lead where trial_lid=$1 and stage in ('已预约','已到馆','已购卡','未到场')",
        lid,
      )
      const present = visits.filter((v) => ['已到馆', '已购卡'].includes(v.stage))
      invalid(
        (!visits.length && !a.guestIds?.length) ||
          (a.guestIds?.length === present.length && present.every((v) => a.guestIds.includes(v.id))),
        '体验出勤已变化，请刷新核对',
      )
      await q("update lead set stage='未到场' where trial_lid=$1 and stage='已预约'", lid)
      await q("update lesson set state='closed' where id=$1", lid)
      for (const b of list) {
        await q('update booking set state=$1 where id=$2', b.checked ? 'attended' : 'missed', b.id)
        if (b.checked) await reward({ one, q }, b.kid, today, now)
        await record(b, b.checked ? '核销' : '解冻', b.checked ? 0 : 1)
        await notice(b.kid, clock(l.starts) + (b.checked ? ' 到课核销 1 次' : ' 确认未到，退回次数，可申诉'))
        if (!b.checked) await review(b.kid, b)
      }
      for (const b of await q("select * from booking where lid=$1 and state='late'", lid))
        await review(b.kid, b)
      return
    }
    requireRole('admin')
    if (op === 'confirmTrial') {
      invalid(
        k && (await one("select kid from referral where kid=$1 and status='待首课'", k)),
        '没有待确认的推荐记录',
      )
      invalid(
        !(await one("select 1 from booking where kid=$1 and state in ('booked','attended','missed')", k)),
        '已有预约记录，请由教练点名结课',
      )
      await reward({ one, q }, k, today, now)
      invalid(!(await one("select kid from referral where kid=$1 and status='待首课'", k)), '请核对推荐关系')
      return
    }
    if (op === 'resolve') {
      const t = await one("select * from ticket where id=$1 and status='待处理' for update", tid)
      invalid(t && t.uid !== uid, '不可重复处理或自行审批')
      str.parse(memo)
      if (flag && t.kind === '病假暂停') {
        const end = add(now, t.days - 1)
        invalid(
          await one(
            'update card set pause_start=$1,pause_end=$2,ends=ends+$3::int where id=$4 and pause_start is null and ends>=$1 returning id',
            today,
            end,
            t.days,
            t.cid,
          ),
          '无法暂停',
        )
        for (const b of await q(
          "select * from booking where cid=$1 and state='booked' and day between $2 and $3",
          t.cid,
          today,
          end,
        ))
          await cancel(b, 'paused')
        for (const v of await q(
          "delete from queue using lesson l where lid=l.id and kid=$1 and (l.starts at time zone 'Asia/Shanghai')::date between $2 and $3 returning lid",
          t.kid,
          today,
          end,
        ))
          await fill(await lesson(v.lid))
      }
      if (flag && t.kind === '限制复核' && (await review(t.kid)) >= 2)
        await q('update child set limited=$1 where id=$2', new Date(+now + 7 * D), t.kid)
      if (flag && t.kind === '申诉' && t.bid) {
        await q(
          "update booking set state='excused' where id=$1 and kid=$2 and state in ('missed','late')",
          t.bid,
          t.kid,
        )
        await review(t.kid)
      }
      const result = flag ? (t.kind === '退款' ? '待财务核对' : '已受理') : '已退回'
      await q('update ticket set reply=$1,status=$2,reviewer=$3 where id=$4', memo, result, uid, tid)
      if (t.kid) await notice(t.kid, t.kind + ' ' + result + ' · ' + memo)
      return
    }
    if (op === 'catalog') {
      const p = terms.parse(a.offer)
      invalid(p.u + p.w > 0, '请设置至少一次课')
      invalid(sku !== 'week' || p.u > 0, '新人周卡需包含通用课次')
      invalid(
        sku === 'season' ? p.days === 0 && p.u % 3 === 0 && p.w % 3 === 0 : p.days > 0,
        '有效期须大于零，续费季卡按三期均分课次',
      )
      invalid(
        !(await one('select id from product where name=$1 and id<>$2', p.name, sku || '')),
        '卡种名称已存在',
      )
      if (!sku) {
        const id = 'custom_' + crypto.randomUUID()
        await q(
          'insert into product(id,name,price,u,w,days,enabled) values($1,$2,$3,$4,$5,$6,$7)',
          id,
          p.name,
          p.price,
          p.u,
          p.w,
          p.days,
          p.enabled,
        )
      } else {
        const before = await one("select * from product where id=$1 and id<>'gift'", sku)
        invalid(before && matches(before, a.previous), '卡种已被更新，请关闭后刷新再编辑')
        await q('update card set issued_name=$1 where sku=$2 and issued_name is null', before.name, sku)
        await q('update orders set offer=$1 where sku=$2 and offer is null', before, sku)
        await q(
          'update product set name=$1,price=$2,u=$3,w=$4,days=$5,enabled=$6 where id=$7',
          p.name,
          p.price,
          p.u,
          p.w,
          p.days,
          p.enabled,
          sku,
        )
      }
      return
    }
    if (op === 'sale') {
      invalid(sku !== 'gift' && (await one('select id from product where id=$1', sku)), '卡种不存在')
      return q('update product set enabled=$1 where id=$2', z.boolean().parse(flag), str.parse(sku))
    }
    if (op === 'venue')
      return q(
        'update venue set address=$1,phone=$2,guide=$3,latitude=$5,longitude=$6 where id=$4',
        str.parse(a.address),
        str.parse(a.phone),
        str.parse(memo),
        a.gym,
        a.latitude ?? null,
        a.longitude ?? null,
      )
    if (op === 'lead')
      return q(
        'insert into lead(source,memo,created)values($1,$2,$3)',
        str.parse(a.name),
        str.parse(memo),
        now,
      )
    if (op === 'stage') {
      const item = await one('select * from lead where id=$1 for update', tid)
      invalid(item && item.stage !== '已取消', '记录已更新，请刷新')
      const next = z.enum(['咨询', '已预约', '已到馆', '已购卡', '未到场', '已取消']).parse(kind)
      if (item.trial_lid) {
        const l = await lesson(item.trial_lid)
        invalid(
          l.starts > now
            ? ['已取消', '已预约'].includes(next)
            : ['已到馆', '已购卡', '未到场'].includes(next),
          '请核对上课时间和跟进阶段',
        )
      }
      await q(
        "update lead set stage=$1,mobile=case when $1='已取消' then null else mobile end where id=$2",
        next,
        tid,
      )
      if (next === '已取消' && item.trial_lid) await fill(await lesson(item.trial_lid))
      return
    }
    if (op === 'stop') {
      let l = await lesson(lid)
      invalid(l.state === 'open' && l.starts > now, '仅能停开未来课程')
      await q("update lead set stage='已取消',mobile=null where trial_lid=$1 and stage='已预约'", lid)
      await q("update lesson set state='stopped' where id=$1", lid)
      for (const b of await q("select * from booking where lid=$1 and state='booked'", lid))
        await cancel(b, 'stopped')
      for (const v of await q('delete from queue where lid=$1 returning *', lid))
        await notice(v.kid, clock(l.starts) + ' 停课，已关闭候补')
      return
    }
    if (op === 'schedule') {
      let { gym, coach, start, time, duration, level, cap } = a
      const errors = classErrors(a, now)
      invalid(!errors.length, errors.join('。'))
      const t = new Date(startsAt(a)),
        wd = weekday(start),
        zone = zoneFor(level)
      invalid(await one("select id from users where id=$1 and role='coach' and active", coach), '教练不可用')
      const nearby = await q(
        `select * from lesson where state<>'stopped' and (coach=$1 or (gym=$2 and zone=$3)) and starts between $4 and $5`,
        coach,
        gym,
        zone,
        new Date(+t - D),
        new Date(+t + D),
      )
      const busy = conflict(a, nearby)
      invalid(!busy, busy)
      const created = await one(
        'insert into lesson(gym,coach,starts,duration,level,topic,zone,cap,weekday,trial,guest_open)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id',
        gym,
        coach,
        t,
        duration,
        level,
        memo,
        zone,
        cap,
        gym === '新馆' && wd >= 2 && wd <= 5,
        !!flag && duration === 60,
        !!a.guest && duration === 60,
      )
      return created.id
    }
    invalid(false, '未知操作', 400)
  }
  async function state(k) {
    const student = role === 'student',
      coach = role === 'coach',
      boss = role === 'admin'
    const children = coach
      ? []
      : await q(
          `select id,name,age,level,limited ${boss ? ",guardian_tail,guardian_uid is not null as phone_bound,exists(select 1 from audit log where log.action='selfEnroll' and (log.target->>'kid')=child.id::text) as self_enrolled" : ''} from child where $1::bool or exists(select 1 from family where uid=$2 and kid=child.id and revoked is not true) order by id`,
          !student,
          uid,
        )
    if (student) {
      k = k || children[0]?.id
      await child(k)
    }
    const lessons = await q(
      `select l.*,u.name teacher,
 ((select count(*) from booking b where b.lid=l.id and b.state in ('booked','attended','missed'))+
 (select count(*) from lead where trial_lid=l.id and stage in ('已预约','已到馆','已购卡','未到场')))::int n,
 (select count(*)::int from lead where trial_lid=l.id and stage in ('已预约','已到馆','已购卡','未到场')) guests,
 ((select count(*) from booking b where b.lid=l.id and checked and b.state in ('booked','attended'))+
 (select count(*) from lead where trial_lid=l.id and stage in ('已到馆','已购卡')))::int arrived,
 (select count(*)::int from queue where lid=l.id) waiting
 from lesson l join users u on u.id=l.coach where ($1::int is null or coach=$1) and starts between $2 and $3 order by starts,l.id`,
      coach ? uid : null,
      new Date(+now - 90 * D),
      new Date(+now + (student ? 7 : 60) * D),
    )
    const bookings = await q(
      `select b.id,b.lid,b.kid,b.state,b.checked,b.day,c.name,c.age,b.published,case when b.published or $1 then b.comment else '' end as comment,
 case when not $1 then b.kind end kind,case when not $1 then b.cid end cid
 from booking b join lesson l on b.lid=l.id join child c on c.id=b.kid where ($2::int is null or b.kid=$2) and (not $1 or (l.coach=$3 and b.state in ('booked','attended','missed'))) and l.starts>=$4 order by b.id desc`,
      coach,
      student ? k : null,
      uid,
      new Date(+now - 90 * D),
    )
    const tickets = await q(
      `select t.*,u.name from ticket t join users u on t.uid=u.id where $1::bool or ($2 and kid=$3) or ($4 and uid=$5) order by t.id desc limit 200`,
      !student && !coach,
      student,
      k,
      coach,
      uid,
    )
    let s = {
      demo,
      now,
      today,
      user,
      children,
      kid: k,
      lessons,
      bookings,
      tickets,
      venues: await q('select * from venue order by id'),
    }
    if (coach) {
      // No contact details or family identifiers are needed for roll call.
      s.visits = await q(
        `select a.id,a.trial_lid,a.stage from lead a join lesson l on l.id=a.trial_lid
         where l.coach=$1 and l.starts between $2 and $3 and a.stage in ('已预约','已到馆','已购卡','未到场')
         order by a.id`,
        uid,
        new Date(+now - 90 * D),
        new Date(+now + 60 * D),
      )
      return s
    }
    s.queue = await q('select * from queue where $1::int is null or kid=$1 order by id', student ? k : null)
    s.cards = await q(
      'select * from card where $1::int is null or kid=$1 order by ends,id',
      student ? k : null,
    )
    s.products = await q("select * from product where id<>'gift' order by price")
    if (student) {
      s.mockPurchase = simulated
      s.rewards = await one(
        "select count(*)::int n from referral r join referral_code c using(code) where c.uid=$1 and to_char(r.rewarded,'YYYY-MM')=left($2,7)",
        uid,
        today,
      )
      s.messages = await q('select * from message where kid=$1 order by id desc limit 80', k)
      s.ledger = await q(
        'select l.* from ledger l join card c on l.cid=c.id where c.kid=$1 order by l.id desc limit 100',
        k,
      )
    }
    if (student || boss)
      s.orders = await q(
        'select * from orders where $1::int is null or kid=$1 order by id desc limit 500',
        student ? k : null,
      )
    if (boss) {
      s.referrals = await q(
        'select c.uid,c.kid,r.kid as newcomer,r.status,r.created,r.rewarded from referral r join referral_code c using(code) order by r.created desc limit 100',
      )
      s.staff = await q(
        "select id,name,phone_tail,openid is not null as bound from users where active and role='coach' order by id",
      )
      s.leads = await q(
        `select a.id,a.source,a.memo,a.stage,a.created,a.trial_lid,a.mobile,a.kid,
         exists(select 1 from orders o where o.kid=a.kid and o.status in ('已付','模拟已付')) as purchased
         from lead a order by a.id desc limit 200`,
      )
      s.logs = await q(
        'select a.id,u.name,a.action,a.created,a.target from audit a join users u on a.uid=u.id order by a.id desc limit 100',
      )
      s.ledger = await q('select * from ledger order by id desc limit 200')
    }
    return s
  }
  return { act, state, tick, now, releaseVisit: async (lid) => fill(await lesson(lid)) }
}
