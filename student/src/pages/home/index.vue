<script setup>
import Discover from '../../components/Discover.vue'
import {
  onHide,
  onPullDownRefresh,
  onShow,
  onLoad,
  onShareAppMessage,
  onShareTimeline,
} from '@dcloudio/uni-app'
import { ref, computed, watch } from 'vue'
import {
  lessonCounts,
  useMobile,
  date,
  hm,
  ms,
  stamp,
  left,
  pic,
  slots,
  sub,
  toast,
  ask,
} from '../../../../shared/mobile'
const {
  s,
  error,
  tab,
  day,
  dates,
  lessons,
  panel,
  memo,
  send,
  busy,
  nav,
  kid,
  boot,
  load,
  pull,
  foreground,
  pause,
  activity,
  reload,
  bind,
  clock,
  phone,
  preview,
  chooseNumber,
  number,
  numberError,
  switchNumber,
  enterNumber,
  studentReady,
  canEnroll,
  mockEnrollment,
  enroll,
  progress,
  quickLogin,
  coachAccess,
  unbound,
  familyOnly,
  call,
} = useMobile('student')
const unified = import.meta.env.VITE_UNIFIED === 'true'
function inputNumber(event) {
  number.value = String(event.detail.value)
  numberError.value = ''
}
const enterCoach = () => uni.reLaunch({ url: '/pages/coach/index' })
onLoad((options) => {
  familyOnly.value = options?.family === '1'
  if (options?.change === '1') switchNumber()
  // #ifdef MP-WEIXIN
  wx.hideShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] })
  // #endif
})
const shareCode = ref(''),
  qr = ref(''),
  generating = ref(false)
watch(kid, async (id) => {
  shareCode.value = qr.value = ''
  if (!unified || !id) return
  // #ifdef MP-WEIXIN
  wx.hideShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] })
  try {
    const data = await call('referral', { kid: id })
    if (kid.value !== id) return
    shareCode.value = data.code
    wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] })
  } catch {
    toast('推荐信息未加载，请在我的小程序码中重试')
  }
  // #endif
})
const shareTitle = '进化空间 · 一起来体验少儿跑酷'
const shareQuery = () => (shareCode.value ? 'ref=' + shareCode.value : '')
onShareAppMessage(() => ({ title: shareTitle, path: '/pages/home/index?' + shareQuery() }))
onShareTimeline(() => ({ title: shareTitle, query: shareQuery() }))
async function showCode() {
  if (generating.value) return
  generating.value = true
  const id = kid.value
  try {
    const data = await call('referral', { kid: id, qr: true })
    if (kid.value !== id) return
    shareCode.value = data.code
    // #ifdef MP-WEIXIN
    wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] })
    // #endif
    qr.value = data.image || ''
    open('我的小程序码')
  } catch (e) {
    toast(e.message)
  } finally {
    generating.value = false
  }
}
const tabs = ['首页', '约课', '预约', '成长', '我的'],
  icons = ['House', 'CalendarDays', 'TicketCheck', 'TrendingUp', 'UserRound']
const shortcuts = [
  ['我的预约', 'CalendarCheck'],
  ['购买课程', 'WalletCards'],
  ['成长记录', 'TrendingUp'],
  ['场馆指引', 'MapPin'],
]
const who = computed(() => s.value.children.find((x) => x.id === s.value.kid))
const ledgerCard = ref(null)
const cardLedger = computed(() => s.value.ledger.filter((item) => item.cid === ledgerCard.value))
function showLedger(id) {
  ledgerCard.value = id
  open('权益明细')
}
const monthly = computed(() => s.value.cards.filter((x) => ['plus', 'light'].includes(x.sku)))
const paid = computed(() => s.value.cards.filter((x) => x.sku !== 'gift'))
const validOn = (x, when) =>
  x.begins <= when && x.ends >= when && !(x.pause_start && x.pause_start <= when && when <= x.pause_end)
const pausable = computed(() =>
  paid.value.find((x) => !['week', 'season'].includes(x.sku) && validOn(x, s.value.today) && !x.pause_start),
)
const card = computed(() => {
  const cards = s.value.cards
  const active = cards.filter((x) => validOn(x, s.value.today))
  return (
    active.find((x) => x.u > 0) ||
    active.find((x) => x.w > 0) ||
    active[0] ||
    cards.find((x) => x.ends >= s.value.today) ||
    cards.at(-1)
  )
})
const cardState = computed(() => {
  const c = card.value
  if (!c) return ''
  if (c.ends < s.value.today) return '已到期'
  if (c.begins > s.value.today) return '待生效'
  if (!validOn(c, s.value.today)) return '已暂停'
  if (!c.u && !c.w) return '暂无剩余次数'
  return ''
})
const requestCard = ref(null)
function cardFor(session) {
  if (!session) return
  const when = date(session.starts)
  const source = move.value
  // A move returns the original frozen credit before the new booking is made.
  const available = s.value.cards
    .map((x) => {
      if (x.id !== source?.cid) return x
      const returned = { ...x, [source.kind]: x[source.kind] + 1 }
      const original = lesson(source.lid)
      if (
        x.sku === 'week' &&
        x.begins === source.day &&
        original &&
        ms(original.starts) - ms(s.value.now) >= 7200000
      ) {
        returned.begins = when
        returned.ends = date(ms(session.starts) + ms(x.ends) - ms(x.begins))
      }
      return returned
    })
    .filter((x) => validOn(x, when) && (x.sku !== 'week' || session.trial))
  return (session.weekday && available.find((x) => x.w > 0)) || available.find((x) => x.u > 0)
}
const product = (sku) => (sku !== 'gift' ? s.value.products.find((p) => p.id === sku) : { name: '推荐赠课' })
const issuedName = (x) => x.issued_name || product(x.sku).name
const nextStart = computed(() =>
  paid.value.reduce((start, c) => (c.ends >= start ? date(ms(c.ends) + 86400000) : start), s.value.today),
)
const offered = computed(() =>
  s.value.products.filter((v) => v.enabled && v.id !== 'season' && !(v.id === 'week' && paid.value.length)),
)
const starter = computed(() => offered.value.find((v) => v.id === 'week') || offered.value[0])
const club = ref('两馆'),
  match = ref(true),
  selected = ref(0),
  move = ref(null),
  sku = ref('week'),
  beg = ref(''),
  duration = ref(1),
  issue = ref(''),
  appeal = ref(null)
watch(
  () => s.value?.user?.preview || preview.value,
  (testing) => {
    match.value = !testing
  },
  { immediate: true },
)
const fits = (l) =>
  l.level === who.value.level && l.duration === 60 && l.state === 'open' && ms(l.starts) > ms(s.value.now)
const sameClub = (l) => club.value === '两馆' || club.value === l.gym
const visible = (l) => (match.value ? fits(l) : l.state !== 'stopped')
const timetable = computed(() => lessons.value.filter((l) => sameClub(l) && visible(l)))
const counts = computed(() => lessonCounts(timetable.value))
const hiddenCount = computed(() =>
  match.value
    ? lessons.value.filter(
        (l) => date(l.starts) === day.value && sameClub(l) && !fits(l) && l.state !== 'stopped',
      ).length
    : 0,
)
const phase = (l) => {
  if (l.state === 'stopped') return '停课'
  if (l.state === 'closed' || ms(l.starts) + l.duration * 60000 <= ms(s.value.now)) return '已结束'
  if (ms(l.starts) <= ms(s.value.now)) return '上课中'
  return ''
}
const lesson = (id) => lessons.value.find((x) => x.id === id)
const active = computed(() =>
  s.value.bookings
    .filter((b) => b.state === 'booked')
    .map((b) => lesson(b.lid))
    .filter(Boolean)
    .sort((x, y) => ms(x.starts) - ms(y.starts)),
)
const upcoming = computed(() => active.value.find((l) => !phase(l)))
const previous = computed(() => s.value.bookings.filter((b) => b.state !== 'booked' && lesson(b.lid)))
const queue = computed(() => s.value.queue.map((v) => lesson(v.lid)).filter(Boolean))
const own = (l) => s.value.bookings.find((b) => b.lid === l.id && b.state === 'booked')
const wait = (l) => s.value.queue.find((q) => q.lid === l.id)
const list = computed(() =>
  tab.value === 2
    ? [...active.value, ...queue.value]
    : tab.value === 0
      ? upcoming.value
        ? [upcoming.value]
        : lessons.value
            .filter(fits)
            .sort(
              (a, b) =>
                Number(!left(a)) - Number(!left(b)) ||
                date(a.starts).localeCompare(date(b.starts)) ||
                Number(a.gym === '老馆') - Number(b.gym === '老馆'),
            )
            .slice(0, 3)
      : timetable.value.filter((x) => date(x.starts) === day.value),
)
const otherClub = computed(
  () =>
    club.value !== '两馆' &&
    lessons.value.some((l) => date(l.starts) === day.value && !sameClub(l) && visible(l)),
)
const nextDate = computed(() => dates.value.find((d) => d.day > day.value && counts.value[d.day]))
const emptyHint = computed(() =>
  new Date(day.value).getUTCDay() === 1
    ? '周一休馆'
    : otherClub.value
      ? '所选场馆没有匹配的课程'
      : hiddenCount.value
        ? '没有符合当前筛选的课程'
        : '当天暂无匹配的课程',
)
function reason(l) {
  if (l.state === 'stopped') return '这节课已停课。'
  if (phase(l)) return '本节课' + phase(l) + '，请选择未开课的班次。'
  if (l.level !== who.value.level)
    return '孩子当前是' + who.value.level + '班，不能直接预约' + l.level + '班。'
  return '此班次为 ' + l.duration + ' 分钟，当前课卡限约 60 分钟班次。'
}
const firsts = computed(() =>
  lessons.value.filter(
    (l) => fits(l) && l.trial && left(l) && dates.value.some((d) => d.day === date(l.starts)),
  ),
)
const l = computed(() => lesson(selected.value)),
  b = computed(() => l.value && own(l.value)),
  p = computed(() => product(sku.value))
const bookingCard = computed(() => cardFor(l.value))
const useWeek = computed(() => l.value?.weekday && bookingCard.value?.w > 0)
const late = computed(() => ms(l.value.starts) - ms(s.value.now) < 7200000)
const overlap = computed(() => sku.value !== 'week' && paid.value.some((c) => c.ends >= beg.value))
function bookingLimit(session) {
  const others = s.value.bookings.filter(
    (v) => v.id !== move.value?.id && ['booked', 'attended', 'missed'].includes(v.state),
  )
  if (others.some((v) => v.day === date(session.starts)))
    return '当天已约过课，两馆合计每天一节。如需更换班次，请到我的预约选择改约。'
  const limit = ms(who.value.limited) > ms(s.value.now) ? 1 : 2
  if (others.filter((v) => v.state === 'booked').length >= limit)
    return '已达到待上课上限，请到我的预约查看或改约。'
  if (!left(session) && !wait(session) && ms(session.starts) - ms(s.value.now) <= 1800000)
    return '开课前 30 分钟内不再接受线上候补，请联系前台。'
  return ''
}
const labels = {
  cancelled: '已取消',
  late: '晚取消',
  filled: '已补位',
  attended: '已到课',
  missed: '确认未到',
  stopped: '已停课',
  paused: '病假暂停',
  excused: '已撤销异常',
}
function open(x) {
  uni.hideToast()
  panel.value = x
  memo.value = ''
}
function go(i) {
  move.value = null
  nav(i)
}
function detail(x) {
  selected.value = x.id
  open('课程详情')
}
function choose(i) {
  if (i === 0) go(2)
  if (i === 1) open('购买课程')
  if (i === 2) go(3)
  if (i === 3) open('场馆指引')
}
function ticket(t, id = null, cid = null) {
  requestCard.value = cid
  issue.value = t
  appeal.value = id
  duration.value = 1
  open('提交申请')
}
function pick(p) {
  sku.value = p.id
  beg.value = nextStart.value
  selected.value = 0
  open('确认开卡')
}
function switchKid(id) {
  kid.value = id
  go(0)
  s.value = null
  reload()
}
async function submit(op) {
  let a = { op, lid: l.value.id }
  if (op === 'cancel') {
    if (
      !(await ask(
        late.value ? '确认临时请假' : '确认取消',
        late.value ? '立即退回原次数。未成功补位将记录晚取消。' : '名额将释放，原次数退回。',
      ))
    )
      return
    a.bid = b.value.id
  }
  if (op === 'book' && move.value) {
    a.op = 'move'
    a.bid = move.value.id
  }
  if (await send(a, op === 'queue' ? '已加入候补' : '预约记录已更新')) go(2)
}
async function buy() {
  if (busy.value || !s.value.mockPurchase) return
  const { name, price, u, w, days, enabled } = p.value
  const a = { op: 'buy', sku: sku.value, offer: { name, price, u, w, days, enabled } }
  if (a.sku === 'week' && selected.value) a.lid = selected.value
  else a.start = beg.value
  const student = who.value.name
  if (await send(a, '模拟购买成功，已绑定' + student + '，未扣款')) go(a.lid ? 2 : 4)
}
function requestRefund(oid) {
  const original = paid.value.find((x) => x.oid === oid)
  if (original) ticket('退款', null, original.id)
}
function apply() {
  if (!memo.value.trim()) return toast('请说明具体情况')
  const a = { op: 'ticket', kind: issue.value, memo: memo.value }
  if (appeal.value) a.bid = appeal.value
  if (['病假暂停', '退款'].includes(a.kind)) a.cid = requestCard.value
  if (a.kind === '病假暂停') a.days = duration.value
  send(a, '申请已提交')
}
function inbox() {
  open('服务消息')
  send({ op: 'read' }, '', true)
}
function moving() {
  move.value = b.value
  day.value = date(l.value.starts)
  club.value = '两馆'
  nav(1)
}

const chosenPass = ref(null),
  showProfile = ref(false),
  nickname = ref(''),
  age = ref(''),
  approved = ref(false),
  joining = ref(false),
  joinError = ref('')
watch([nickname, age, approved], () => {
  joinError.value = ''
})
function resetProfile() {
  nickname.value = age.value = joinError.value = ''
  approved.value = false
}
function loginNumber() {
  chosenPass.value = null
  switchNumber()
}
function closeNumber() {
  chooseNumber.value = false
  chosenPass.value = null
}
function changeParent() {
  closeProfile()
  loginNumber()
}
function orderPass(product, grant) {
  chosenPass.value = product || null
  if (canEnroll.value) {
    showProfile.value = true
    joinError.value = ''
  } else if (grant) quickLogin(grant)
  else switchNumber()
}
function closeProfile() {
  if (joining.value) return
  showProfile.value = false
  chosenPass.value = null
  joinError.value = ''
}
watch([canEnroll, unbound], ([ok, guest]) => {
  resetProfile()
  showProfile.value = ok && guest
})
watch(s, (data, old) => {
  if (!data || old || !chosenPass.value || joining.value) return
  const id = chosenPass.value.id
  chosenPass.value = null
  const item = data.products.find((x) => x.id === id && x.enabled)
  if (item && (id === 'season' ? monthly.value.length : offered.value.some((p) => p.id === id))) pick(item)
  else {
    open('购买课程')
    toast('这张卡已停售或不符合购买条件，请重新选择')
  }
})
async function finishProfile() {
  if (joining.value) return
  const name = nickname.value.trim(),
    years = Number(age.value)
  if (!name || name.length > 12) return (joinError.value = '请填写孩子昵称，最多 12 个字')
  if (!Number.isInteger(years) || years < 3 || years > 18)
    return (joinError.value = '请填写 3 至 18 岁的年龄')
  if (!approved.value) return (joinError.value = '请确认监护人授权后继续')
  joining.value = true
  joinError.value = ''
  const v = chosenPass.value
  const purchase =
    v && mockEnrollment.value
      ? { sku: v.id, offer: { name: v.name, u: v.u, w: v.w, price: v.price, days: v.days, enabled: true } }
      : undefined
  try {
    await enroll({ name, age: years, consent: true, purchase })
    showProfile.value = false
    chosenPass.value = null
    if (purchase) {
      go(4)
      toast('已绑定' + name + '，模拟购买未扣款')
    } else {
      go(0)
      open('购买课程')
    }
  } catch (e) {
    joinError.value = e.message || '暂未完成，请确认网络后再试'
    if (/售价|停售/.test(joinError.value)) await refreshGuest()
  } finally {
    joining.value = false
  }
}
const info = ref(null),
  waiting = ref(false),
  problem = ref('')
onPullDownRefresh(() => pull(refreshGuest))
onHide(pause)
onShow(() => foreground(refreshGuest))
let requestSeq = 0
async function refreshGuest(change) {
  if (waiting.value) return
  const turn = ++requestSeq
  waiting.value = true
  problem.value = ''
  try {
    const data = change ? await call('visit', change) : await call('discover')
    if (turn !== requestSeq) return
    error.value = ''
    info.value = data
    if (change?.cancel) toast('已取消')
  } catch (e) {
    if (turn !== requestSeq) return
    if (!info.value || e.message.includes('登录')) {
      error.value = e.message
      info.value = null
    } else {
      problem.value = e.message
      toast(e.message)
      if (change) info.value = await call('discover').catch(() => info.value)
    }
  } finally {
    if (turn === requestSeq) waiting.value = false
  }
}
watch(unbound, (value) => {
  if (value) refreshGuest()
  else {
    requestSeq++
    info.value = null
    waiting.value = false
  }
})
async function withdrawVisit() {
  if (!s.value.visit || !(await ask('取消体验', '确认取消这条体验记录吗？'))) return
  try {
    await call('visit', { cancel: s.value.visit.id })
    await load()
    toast('已取消')
  } catch (e) {
    toast(e.message)
  }
}
</script>
<template>
  <view class="screen" @touchstart="activity" @click="activity">
    <Discover
      v-if="unbound && info"
      :info="info"
      :phone="phone"
      :preview="preview"
      @manual="loginNumber"
      :can-enroll="canEnroll"
      @order="orderPass"
      :ready="studentReady"
      :staff="coachAccess"
      :waiting="waiting"
      :problem="problem"
      @quick="quickLogin"
      @bind="bind"
      @coach="enterCoach"
      @save="refreshGuest"
    />
    <view v-if="showProfile && canEnroll && unbound && info" class="mask signup-mask" @click="closeProfile">
      <view class="sheet signup-sheet" @click.stop="">
        <view class="line"
          ><view class="title bold">{{ chosenPass ? '确认购卡' : '添加孩子' }}</view
          ><view class="link tap" @click="closeProfile">稍后再说</view></view
        >
        <view v-if="chosenPass" class="first-offer">
          <view class="line bold"
            >{{ chosenPass.name }}<text>¥{{ chosenPass.price / 100 }}</text></view
          >
          <view>通用 {{ chosenPass.u }} 次 · 周内 {{ chosenPass.w }} 次 · {{ chosenPass.days }} 天</view>
        </view>
        <view class="sub pad">首次填写后自动关联当前号码，下次登录直接查看课卡。</view>
        <view class="join-fields">
          <view class="grow"
            ><view class="bold">孩子昵称</view
            ><input class="kid-input" :maxlength="12" v-model="nickname" placeholder="填写昵称"
          /></view>
          <view class="kid-years"
            ><view class="bold">年龄（岁）</view
            ><input class="age-input" type="number" :maxlength="2" v-model="age" placeholder="3–18"
          /></view>
        </view>
        <view class="sub">新学员默认进入启蒙班。{{ preview ? '测试期间请使用虚构资料。' : '' }}</view>
        <view class="agreement" @click="approved = !approved"
          ><view class="agree-box" :class="{ checked: approved }"
            ><image v-if="approved" src="/static/Check.svg" /></view
          ><text>我是孩子的监护人，同意场馆使用以上信息建立课卡档案并安排课程。</text></view
        >
        <view class="number-error" v-if="joinError">{{ joinError }}</view>
        <view class="sub" v-if="chosenPass">{{
          mockEnrollment
            ? '今日生效，自动绑定当前孩子。不预约首课，不扣款。'
            : '暂未开通在线支付，仅建立学员档案。'
        }}</view>
        <view class="button finish-profile" @click="finishProfile">{{
          joining
            ? '正在保存…'
            : chosenPass && mockEnrollment
              ? '模拟购买 · ¥' + chosenPass.price / 100
              : '保存并选卡'
        }}</view>
        <view class="link swap-phone" v-if="preview && !joining" @click="changeParent">切换手机号</view>
      </view>
    </view>
    <view
      v-if="preview && chooseNumber && (s || (unbound && info))"
      class="mask"
      style="z-index: 80"
      @click="closeNumber"
    >
      <view class="sheet" @click.stop>
        <view class="line"
          ><view class="title bold">手机号登录</view
          ><view class="tap link" @click="closeNumber">关闭</view></view
        >
        <view class="sub">新家长可直接登录选卡，教练请用馆方登记的号码。</view>
        <input
          class="login-number"
          type="number"
          :maxlength="11"
          :value="number"
          placeholder="请输入 11 位手机号"
          confirm-type="done"
          @confirm="enterNumber"
          @input="inputNumber"
        />
        <view v-if="numberError" class="number-error">{{ numberError }}</view>
        <view class="button" @click="enterNumber">进入进化空间</view>
        <view class="sub" style="margin-top: 12px; text-align: center">测试免验证码，请使用虚构号码</view>
      </view>
    </view>
    <view v-if="s" class="line brand"
      ><view class="flex brand-name"><image src="/static/mark.svg" />进化空间</view
      ><view v-if="s || unified" class="flex"
        ><text v-if="preview" class="link" @click="switchNumber">切换号码</text>
        <text v-if="unified && coachAccess" class="link" @click="enterCoach">教练工作台</text
        ><text v-if="s && s.demo" class="time" @click="clock">模拟 {{ hm(s.now) }}</text></view
      ></view
    >
    <view v-if="!s && !info && !error" class="welcome-load">
      <view class="welcome-sign"><image src="/static/mark.svg" mode="aspectFit" /><view>进化空间</view></view>
      <view class="track-bar"><view></view></view>
      <view class="load-caption">{{ progress }}</view>
    </view>
    <view v-if="error" class="page-error" @click="boot()">{{ error }} · 点击重试</view>
    <view v-if="error && !s && !error.includes('云服务已暂停')" class="button ghost" @click="bind"
      >备用方式 · 输入绑定码</view
    >
    <template v-if="s">
      <view class="line"
        ><view class="flex tap student-profile" @click="open('切换学员')">
          <view class="avatar">{{ who.name.slice(-1) }}</view>
          <view class="grow">
            <view class="flex student-name">
              <text class="bold">{{ who.name }}</text>
              <image
                v-if="s.children.length > 1"
                class="student-chevron"
                src="/static/ChevronRight.svg"
                aria-hidden="true"
              />
            </view>
            <view class="sub">{{ who.age }} 岁 · {{ who.level }}班</view>
          </view> </view
        ><view class="flex tap" @click="inbox"
          ><view v-if="s.messages.some((x) => !x.seen)" class="alert" /><image
            class="ic"
            src="/static/Bell.svg" /></view
      ></view>
      <template v-if="tab === 0">
        <view v-if="s.visit" class="card"
          >体验 T{{ s.visit.id }} · {{ s.visit.memo }} · {{ s.visit.stage
          }}<view v-if="s.visit.cancellable" class="link" @click="withdrawVisit">取消体验</view></view
        >
        <view v-for="v in s.queue" :key="v.id"
          ><view v-if="v.until_at" class="tip" @click="detail(lesson(v.lid))"
            >候补有位，请在 {{ hm(v.until_at) }} 前确认<image
              class="chevron"
              src="/static/ChevronRight.svg"
              aria-hidden="true" /></view
        ></view>
        <view class="hero"
          ><image class="art" src="/static/jump.svg" mode="aspectFit" /><view
            class="bold"
            style="font-size: 18px"
            >{{ card ? issuedName(card) : '第一次来跑酷？' }}</view
          ><view class="sub">{{ card ? '有效至 ' + card.ends : '新学员专属体验' }}</view>
          <view v-if="cardState" class="big">{{ cardState }}</view>
          <view v-else-if="card"
            ><text class="big">{{ card.u }}</text
            >通用　<text class="big">{{ card.w }}</text
            >周内</view
          ><view v-else-if="starter"
            ><text class="big">¥{{ starter.price / 100 }}</text> / {{ starter.u + starter.w }} 节</view
          ><view v-else>请咨询场馆</view>
          <view class="sub">{{
            cardState
              ? cardState === '待生效'
                ? card.begins + ' 起生效'
                : '查看课程卡和使用记录'
              : card
                ? '剩余可预约次数'
                : starter
                  ? starter.name + ' · ' + starter.days + ' 天有效'
                  : '暂无在售课程卡'
          }}</view><view class="button lime" @click="card ? go(cardState ? 4 : 1) : open('购买课程')"
            >{{ cardState ? '我的课程卡' : card ? '立即约课' : '选择课程卡'
            }}<image class="jump-icon" src="/static/ArrowUpRight.svg" aria-hidden="true" /></view
        ></view>
        <view class="shortcuts"
          ><view v-for="(a, i) in shortcuts" :key="a[0]" class="quick" @click="choose(i)"
            ><view class="iconbox"><image class="ic" :src="'/static/' + a[1] + '.svg'" /></view
            >{{ a[0] }}</view
          ></view
        >
        <view class="heading line"
          >{{ upcoming ? '下一节课' : '近期可以约'
          }}<view class="link" @click="go(1)"
            >全部课程<image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true" /></view
        ></view>
      </template>
      <template v-if="tab === 1">
        <view class="heading line"
          >{{ day.slice(0, 7)
          }}<view class="link" @click="open('购买课程')"
            >查看卡种<image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true" /></view
        ></view>
        <view class="days"
          ><view
            v-for="d in dates"
            :key="d.day"
            class="day"
            :class="{ selected: d.day === day }"
            @click="day = d.day"
            >周{{ d.w }}<text class="num">{{ d.n }}</text
            ><text class="day-count">{{ counts[d.day] ? counts[d.day] + '节' : '—' }}</text></view
          ></view
        >
        <view class="flex"
          ><view
            v-for="g in ['两馆', '新馆', '老馆']"
            :key="g"
            class="chip"
            :class="{ selected: club === g }"
            @click="club = g"
            >{{ g }}</view
          ><view class="chip" @click="match = !match"
            ><image v-if="match" class="tick-icon" src="/static/Check.svg" aria-hidden="true" />{{
              match ? '适合我' : '所有等级'
            }}</view
          ></view
        >
        <view v-if="hiddenCount" class="tip line" @click="match = false"
          >另有 {{ hiddenCount }} 节课不符合当前筛选<text class="link">查看全部</text></view
        >
        <view v-if="move" class="tip line"
          >选择新场次，原预约暂时保留 <text class="link" @click="move = null">退出改约</text></view
        >
      </template>
      <view v-if="tab === 2" class="heading line"
        >我的预约<view class="link" @click="go(1)"
          >继续约课<image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true" /></view
      ></view>
      <template v-if="tab < 3">
        <view v-for="x in list" :key="x.id" class="card tap" @click="detail(x)">
          <view class="flex"
            ><image class="cover" :src="pic(x)" /><view class="grow"
              ><view class="bold"
                >{{ x.level }}班 <text class="sub"> / {{ x.topic }}</text></view
              ><view class="sub">{{ sub(x) }}</view></view
            ><view class="pill" :class="{ amber: !left(x) }">{{
              phase(x) || (own(x) ? '已约' : wait(x) ? '候补中' : left(x) ? '余 ' + left(x) + ' 位' : '满员')
            }}</view></view
          >
          <view class="rule" /><view class="line"
            ><view
              ><view class="period">{{ slots(x) }}</view
              ><view class="sub">{{ date(x.starts) }} {{ x.weekday ? '· 周内可用' : '' }}</view></view
            ><view class="button sm" :class="{ ghost: own(x) || !left(x) }">{{
              own(x)
                ? '查看预约'
                : wait(x)
                  ? '查看候补'
                  : !fits(x) || bookingLimit(x)
                    ? '查看'
                    : !cardFor(x)
                      ? s.cards.length
                        ? '查看限制'
                        : '选卡'
                      : !left(x)
                        ? '候补'
                        : move
                          ? '改到本场'
                          : '预约'
            }}</view></view
          ></view
        >
        <view v-if="!list.length" class="empty"
          >{{ tab === 2 ? '暂无待上课程' : tab === 1 ? emptyHint : '暂无匹配的课程' }}
          <view v-if="tab === 2" class="link pad" style="justify-content: center" @click="go(1)"
            >去约课<image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true"
          /></view>
          <view
            v-else-if="tab === 1 && otherClub"
            class="link pad"
            style="justify-content: center"
            @click="club = '两馆'"
            >查看两馆 →</view
          >
          <view
            v-else-if="tab === 1 && nextDate"
            class="link pad"
            style="justify-content: center"
            @click="day = nextDate.day"
            >查看 {{ nextDate.day.slice(5) }} 的课程 →</view
          >
          <view v-if="tab !== 2" class="link pad" style="justify-content: center" @click="ticket('时段意向')"
            >登记想上的时段<image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true" /></view
        ></view>
        <view v-if="tab === 2">
          <view class="tip">提前至少 2 小时取消会退回原次数。临时请假后，成功补位不计异常。</view>
          <view v-if="previous.length" class="heading">历史记录</view>
          <view v-for="v in previous" :key="v.id" class="card"
            ><view class="line"
              >{{ stamp(lesson(v.lid).starts) }} · {{ labels[v.state]
              }}<view class="link" @click="ticket('申诉', v.id)"
                >申诉<image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true" /></view></view
          ></view> </view
      ></template>
      <template v-if="tab === 3"
        ><view class="heading">成长记录</view
        ><view class="card flex"
          ><view class="metric"
            ><text class="num">{{ previous.filter((x) => x.state === 'attended').length }}</text
            >近 90 天到课</view
          ><view class="metric"
            ><text class="num">{{ who.level }}</text
            >当前等级</view
          ><view class="metric"
            ><text class="num">{{ previous.filter((x) => x.published).length }}</text
            >课堂反馈</view
          ></view
        >
        <view v-for="v in previous" :key="v.id"
          ><view v-if="v.state === 'attended'" class="card"
            ><view class="line bold"
              >{{ lesson(v.lid).topic
              }}<text class="pill">{{ v.published ? '已发布' : '待反馈' }}</text></view
            ><view class="note pad">{{ v.comment || '教练尚未发布反馈' }}</view
            ><view class="sub">{{ stamp(lesson(v.lid).starts) }} · {{ sub(lesson(v.lid)) }}</view></view
          ></view
        >
        <view class="tip">成长记录仅对绑定本学员的家庭开放。</view></template
      >
      <template v-if="tab === 4">
        <view v-if="unified" class="card">
          <view class="item" @click="showCode"
            >{{ generating ? '正在生成…' : '我的小程序码'
            }}<image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true"
          /></view>
          <view class="sub">本月推荐赠课 {{ s.rewards.n }} / 4 次 · 周内可用</view>
          <button
            v-if="phone && !coachAccess"
            class="button ghost"
            open-type="getPhoneNumber"
            @getphonenumber="quickLogin"
          >
            重新匹配微信手机号
          </button>
        </view>
        <view class="heading line"
          >我的课程卡<view class="link" @click="open('购买课程')"
            >购买 / 续费<image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true" /></view
        ></view>
        <view v-for="v in s.cards" :key="v.id" class="card"
          ><view class="line bold"
            >{{ issuedName(v)
            }}<text class="pill">{{
              v.ends < s.today
                ? '已到期'
                : v.begins > s.today
                  ? '待生效'
                  : v.pause_end >= s.today
                    ? '已暂停'
                    : '生效中'
            }}</text></view
          ><view class="sub pad">{{ v.begins }} 至 {{ v.ends }}</view>
          <view class="line"
            >通用 {{ v.u }} · 周内 {{ v.w }} · 冻结
            {{ s.bookings.filter((x) => x.state === 'booked' && x.cid === v.id).length
            }}<view class="link" @click="showLedger(v.id)"
              >明细<image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true" /></view
          ></view>
          <picker
            v-if="
              v.begins > s.today &&
              !v.shifted &&
              !['week', 'season'].includes(v.sku) &&
              v.begins <= dates[6].day
            "
            mode="date"
            :start="s.today"
            :end="dates[6].day"
            @change="send({ op: 'shift', cid: v.id, start: $event.detail.value })"
            ><view class="link pad">调整生效日（限一次）</view></picker
          ></view
        >
        <view class="card"
          ><view
            v-for="t in ['切换学员', '订单与售后', '我的申请', '请假规则', '服务消息', '场馆指引']"
            :key="t"
            class="item"
            @click="open(t)"
            >{{ t }}<image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true" /></view
          ><view v-if="pausable" class="item" @click="ticket('病假暂停', null, pausable.id)"
            >病假暂停<image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true" /></view
          ><view class="item" @click="ticket('申诉')"
            >出勤申诉<image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true" /></view></view
      ></template>
      <view class="tabs"
        ><view v-for="(t, i) in tabs" :key="t" :class="{ active: tab === i }" @click="go(i)"
          ><image class="ic" :src="'/static/' + icons[i] + '.svg'" />{{ t }}</view
        ></view
      >
      <view v-if="panel" class="mask" @click="panel = ''"
        ><view class="sheet" @click.stop>
          <view class="line title"
            >{{ panel === '提交申请' ? issue : panel
            }}<view class="close tap" aria-label="关闭" @click="panel = ''"
              ><image class="ic" src="/static/X.svg" aria-hidden="true" /></view
          ></view>
          <template v-if="panel === '我的小程序码'">
            <view class="heading">进化空间 · 少儿跑酷</view>
            <image
              v-if="qr"
              :src="qr"
              mode="aspectFit"
              style="width: 100%; height: 240px"
              show-menu-by-longpress
            />
            <view v-else class="tip">本机演示不生成微信小程序码</view>
            <view class="sub">新家庭扫码进入进化空间，绑定时保留首次推荐记录。</view>
            <button v-if="qr && shareCode" class="button" open-type="share">发送给朋友</button>
          </template>
          <template v-if="panel === '课程详情' && l">
            <view class="card"
              ><view class="bold">{{ l.level }}班 · {{ l.topic }}</view
              >{{ sub(l) }}{{ l.zone ? ' · ' + l.zone : '' }}<view class="period">{{ slots(l) }}</view
              >{{ date(l.starts) }} · {{ who.name }}</view
            >
            <template v-if="b"
              ><view class="item"
                >冻结权益<text>{{ b.kind === 'w' ? '周内' : '通用' }} 1 次</text></view
              ><view class="tip">正常取消截止 {{ stamp(ms(l.starts) - 7200000) }}</view>
              <view class="button ghost" @click="open('场馆指引')">到馆指引</view>
              <view v-if="ms(l.starts) > ms(s.now)" class="flex"
                ><view class="button warn grow" @click="submit('cancel')">{{
                  late ? '临时请假' : '取消预约'
                }}</view
                ><view class="button grow" @click="moving">改约</view></view
              ><view v-else class="button" @click="ticket('申诉', b.id)">申请出勤核对</view></template
            >
            <template v-else-if="wait(l)"
              ><view v-if="wait(l).until_at" class="button" @click="submit('book')"
                >{{ hm(wait(l).until_at) }} 前确认补位</view
              ><view v-else class="tip">正在候补，暂不占用次数。收到邀请后 15 分钟内确认。</view
              ><view class="button ghost" @click="submit('leave')">退出候补</view></template
            >
            <view v-else-if="!fits(l)" class="tip">{{ reason(l) }}</view>
            <template v-else-if="bookingLimit(l)">
              <view class="tip">{{ bookingLimit(l) }}</view>
              <view class="button ghost" @click="go(2)">我的预约</view>
            </template>
            <view v-else-if="!card" class="button" @click="open('购买课程')">先选择课程卡</view>
            <template v-else-if="!bookingCard">
              <view class="tip"
                >该场次没有可用次数。请检查有效期和暂停期，周内次数仅限指定班次，其他班次需要通用次数。</view
              >
              <view class="button ghost" @click="go(1)">选择其他课程</view>
            </template>
            <view v-else-if="!left(l)" class="button" @click="submit('queue')">加入候补 · 不冻结次数</view>
            <template v-else
              ><view class="item"
                >本次使用<text
                  >{{ issuedName(bookingCard) }} · {{ useWeek ? '周内' : '通用' }} 1 次</text
                ></view
              ><view class="item"
                >有效至<text>{{ bookingCard.ends }}</text></view
              ><view class="item"
                >正常取消截止<text>{{ stamp(ms(l.starts) - 7200000) }}</text></view
              ><view class="tip">{{
                move
                  ? '新预约成功后才释放原名额。原课不足 2 小时将记晚取消。'
                  : '预约先冻结次数，到课后核销。周内可用班优先使用周内次数。'
              }}</view
              ><view class="button" @click="submit('book')">{{
                move ? '确认改约' : '确认预约'
              }}</view></template
            >
          </template>
          <template v-if="panel === '购买课程'"
            ><view class="tip">每节 60 分钟。通用次数可约两馆指定班，周内次数限新馆周二至周五指定班。</view>
            <view v-if="s.mockPurchase" class="tip">当前学员 · {{ who.name }}　模拟购买，不扣款</view>
            <view v-for="v in offered" :key="v.id"
              ><view class="card">
                <view class="line bold"
                  >{{ v.name }}<text class="period">¥{{ v.price / 100 }}</text></view
                ><view class="line"
                  ><view class="sub"
                    >{{ v.days }} 天 · 通用 {{ v.u }} + 周内 {{ v.w
                    }}<view>用满 ¥{{ (v.price / 100 / (v.u + v.w)).toFixed(2) }} / 节</view></view
                  ><view class="button sm select-product" @click="pick(v)">选购</view></view
                ></view
              ></view
            >
            <view
              v-if="monthly.length && product('season')?.enabled"
              class="item"
              @click="pick(product('season'))"
            >
              {{ product('season').name }} · ¥{{ product('season').price / 100 }} / 3 个月
              <image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true"
            /></view>
            <view v-if="!offered.length && !(monthly.length && product('season')?.enabled)" class="empty"
              >暂无适合当前学员的在售课卡</view
            >
            <view class="item" @click="open('请假规则')"
              >请假与爽约规则<image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true"
            /></view>
          </template>
          <template v-if="panel === '确认开卡'"
            ><view class="card"
              ><view class="line bold"
                >{{ who.name }} · {{ p.name }}<text>¥{{ p.price / 100 }}</text></view
              >{{ sku === 'season' ? '3 个月' : p.days + ' 天' }} · 通用 {{ p.u }} + 周内 {{ p.w
              }}<view class="sub">用满每节 ¥{{ (p.price / 100 / (p.u + p.w)).toFixed(2) }}</view></view
            >
            <template v-if="sku === 'week'"
              ><view class="tip">可同时约首课，从首课日起算 {{ p.days }} 天。只买卡从今天起算。</view
              ><view class="item" @click="selected = 0"
                >只买卡，稍后约课<text class="link">{{ selected ? '选择' : '已选' }}</text></view
              ><view v-for="x in firsts" :key="x.id" class="item" @click="selected = x.id"
                >{{ stamp(x.starts) }} · {{ x.gym }}
                <view class="link"
                  ><image
                    v-if="selected === x.id"
                    class="tick-icon"
                    src="/static/Check.svg"
                    aria-hidden="true"
                  />{{ selected === x.id ? '首课' : '余 ' + left(x) }}</view
                ></view
              ><view v-if="!firsts.length">暂无可选体验班次，可先买卡</view></template
            >
            <view v-else-if="nextStart > dates[6].day" class="item"
              >接续原卡生效<text>{{ beg }}</text></view
            >
            <picker
              v-else
              mode="date"
              :value="beg"
              :start="nextStart"
              :end="dates[6].day"
              @change="beg = $event.detail.value"
              ><view class="item"
                >生效日期<view
                  >{{ beg
                  }}<image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true" /></view></view
            ></picker>
            <view v-if="sku === 'season'" class="tip"
              >分三期发放，每月通用 {{ p.u / 3 }} 次、周内 {{ p.w / 3 }} 次，未用课次可结转至季末。</view
            >
            <view class="tip">提前 2 小时可正常取消。每人每天最多一节，同时最多待上两节。</view
            ><view v-if="overlap" class="tip"
              >该生效日与现有课程卡重叠，请选择旧卡到期后的日期。最早可提前 6 天办理。</view
            >
            <view v-else-if="!p.enabled" class="tip">该卡已停售，请返回重新选择</view>
            <view v-else-if="s.mockPurchase">
              <view class="sub pad">仅供测试，不会扣款。购买后自动绑定至 {{ who.name }}。</view>
              <view class="button checkout" @click="buy">{{
                busy ? '正在开卡…' : '模拟购买 · ¥' + p.price / 100
              }}</view>
            </view>
            <view v-else class="sub">当前未开通在线收款，请联系场馆。</view>
          </template>
          <template v-if="panel === '切换学员'"
            ><view v-if="!s.demo" class="item" @click="bind"
              >备用绑定码 · 添加孩子<image
                class="chevron"
                src="/static/ChevronRight.svg"
                aria-hidden="true" /></view
            ><view v-for="x in s.children" :key="x.id" class="item" @click="switchKid(x.id)"
              >{{ x.name }} · {{ x.age }} 岁 {{ x.level }}班
              <text>{{ kid === x.id ? '当前' : '切换' }}</text></view
            ></template
          >
          <template v-if="panel === '服务消息'"
            ><view v-for="x in s.messages" :key="x.id" class="card"
              ><view class="sub">{{ stamp(x.created) }}</view
              >{{ x.body }}</view
            ><view v-if="!s.messages.length" class="empty">暂无消息</view></template
          >
          <template v-if="panel === '权益明细'"
            ><view v-for="x in cardLedger" :key="x.id" class="item"
              >{{ stamp(x.created) }} · {{ x.op }}<text>通用 {{ x.du }} / 周内 {{ x.dw }}</text></view
            ></template
          >
          <template v-if="panel === '场馆指引'"
            ><view v-for="x in s.venues" :key="x.id" class="card"
              ><view class="bold">进化空间 · {{ x.id }}</view
              >{{ x.address || '地址待馆方配置' }}<view>{{ x.guide }}</view
              >{{ x.phone }}</view
            ></template
          >
          <template v-if="panel === '订单与售后'"
            ><view v-for="x in s.orders" :key="x.id" class="item"
              >{{ x.offer?.name || product(x.sku).name }} · ¥{{ x.cents / 100 }} · {{ x.status
              }}<text v-if="paid.some((c) => c.oid === x.id)" class="link" @click="requestRefund(x.id)"
                >退款申请</text
              ></view
            ><view v-if="!s.orders.length" class="empty">暂无订单</view></template
          >
          <template v-if="panel === '我的申请'"
            ><view v-for="x in s.tickets" :key="x.id" class="card"
              >{{ x.kind }} · {{ x.status }}<view>{{ x.memo }}</view
              ><view class="sub">{{ x.reply }}</view></view
            ><view v-if="!s.tickets.length" class="empty">暂无申请</view></template
          >
          <view v-if="panel === '请假规则'" class="tip"
            >提前至少 2 小时正常取消。晚取消先退回次数，成功补位不计异常。确认未到退回次数，记录一次异常。30
            天内两次未补位晚取消折算一次异常。首次提醒，累计两次经复核后 7 天内仅能同时待上 1
            节，可申诉。</view
          >
          <template v-if="panel === '提交申请'"
            ><view class="pad">{{ issue }} · {{ who.name }}</view
            ><template v-if="issue === '病假暂停'"
              ><view class="tip"
                >月卡每期一次，审批当日起算，释放期间预约并顺延有效期。审批前请及时请假。</view
              ><picker :range="[1, 2, 3, 4, 5, 6, 7]" @change="duration = Number($event.detail.value) + 1"
                ><view class="item"
                  >暂停天数 {{ duration }} 天<image
                    class="chevron"
                    src="/static/ChevronRight.svg"
                    aria-hidden="true" /></view></picker></template
            ><textarea v-model="memo" placeholder="说明具体情况，请勿填写敏感信息" maxlength="200" /><view
              class="button"
              @click="apply"
              >提交申请</view
            ></template
          >
        </view></view
      >
    </template></view
  >
</template>

<style scoped>
.signup-mask {
  z-index: 64;
}
.first-offer {
  background: #055448;
  color: #e2f5ee;
  border-radius: 16px;
  padding: 16px;
  margin-top: 16px;
  font-size: 13px;
}
.first-offer .line {
  font-size: 18px;
  color: #fff;
  margin-bottom: 4px;
}
.first-offer text {
  color: #d8fa77;
}
.join-fields {
  display: flex;
  gap: 14px;
  margin: 14px 0 4px;
}
.kid-years {
  width: 32%;
}
.join-fields input {
  height: 46px;
  border: 1px solid #daeae5;
  border-radius: 12px;
  padding: 0 12px;
  margin: 8px 0;
}
.agreement {
  display: flex;
  gap: 10px;
  align-items: flex-start;
  font-size: 13px;
  color: #345750;
  padding: 17px 0;
}
.agree-box {
  flex-shrink: 0;
  width: 20px;
  height: 20px;
  border: 1px solid #96b5aa;
  border-radius: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.agree-box.checked {
  background: #dcf6e6;
  border-color: #01856b;
}
.agree-box image {
  width: 16px;
  height: 16px;
}
.swap-phone {
  justify-content: center;
  font-size: 13px;
  margin-top: 12px;
  min-height: 32px;
}

.student-profile {
  min-width: 0;
}
.student-profile .avatar {
  flex-shrink: 0;
}
.student-name {
  gap: 4px;
}
.student-name .bold {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.student-chevron {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  transform: rotate(90deg);
}
.number-error {
  color: #ab3d17;
  margin: -6px 0 8px;
}
.login-number {
  margin: 20px 0 14px;
  height: 54px;
  width: 100%;
  border-radius: 12px;
  padding: 0 14px;
  font-size: 18px;
  letter-spacing: 1px;
  background: #f2f6f4;
  border: 1px solid #c9dcd4;
}
</style>
