<script setup>
import ProductForm from './ProductForm.vue'
const catalogError = ref('')
import { watch, nextTick, computed, ref, reactive, onMounted, onUnmounted } from 'vue'
import DateChooser from './DateChooser.vue'
import TimeChooser from './TimeChooser.vue'
import ScheduleForm from './ScheduleForm.vue'
import { plusDays, weekName } from '../server/schedule.mjs'
const published = ref(null),
  scheduleError = ref('')
const showPassword = ref(false),
  connecting = ref(false),
  loginError = ref(''),
  revealed = ref(0)
const menu = [
  '经营总览',
  '排课与班次',
  '学员管理',
  '卡种与售价',
  '前台教务',
  '订单与对账',
  '招生转化',
  '消息与设置',
]
const icons = [
  'LayoutGrid',
  'CalendarDays',
  'Users',
  'WalletCards',
  'ClipboardList',
  'ReceiptText',
  'Megaphone',
  'Settings',
]
const s = ref(),
  tab = ref(0),
  gym = ref('两馆合计'),
  day = ref(''),
  search = ref(''),
  panel = ref(''),
  selected = ref(null),
  msg = ref(''),
  pending = ref(false),
  config = ref({}),
  login = ref(''),
  password = ref(''),
  time = ref('')
const f = reactive({}),
  calc = reactive({ 小卡: 28, 大卡: 42, 固定成本: 20000, 人次成本: 10 })
let token = sessionStorage.getItem('jh-admin') || '',
  timer,
  seq = 0,
  hide
const local = (t) => new Date(+new Date(t) + 28800000).toISOString(),
  date = (t) => local(t).slice(0, 10),
  stamp = (t) => local(t).slice(5, 16).replace('T', ' '),
  hm = (t) => local(t).slice(11, 16)
const span = (l) => hm(l.starts) + ' – ' + hm(+new Date(l.starts) + l.duration * 60000)
const money = (n) => '¥' + Number(n).toLocaleString('zh-CN', { maximumFractionDigits: 2 })
const name = (k) => s.value.children.find((v) => v.id === k)?.name || '—'
const sku = (k) => (k === 'gift' ? '推荐赠课' : s.value.products.find((v) => v.id === k)?.name || '—')
const coach = (k) => s.value.staff.find((v) => v.id === k)?.name
const admin = computed(() => s.value?.user.role === 'admin')
const ids = computed(() => (admin.value ? [0, 1, 2, 3, 4, 5, 6, 7] : [0, 1, 2, 4]))
const lessons = computed(() =>
  s.value.lessons.filter(
    (l) => date(l.starts) === day.value && (gym.value === '两馆合计' || l.gym === gym.value),
  ),
)
const hiddenByGym = computed(
  () =>
    s.value.lessons.filter(
      (x) =>
        date(x.starts) === day.value &&
        gym.value !== '两馆合计' &&
        x.gym !== gym.value &&
        x.state !== 'stopped',
    ).length,
)
const visibleWeek = computed(() => {
  const offset = Math.floor((Date.parse(day.value) - Date.parse(s.value.today)) / (7 * 86400000)) * 7
  const first = plusDays(s.value.today, Math.min(53, Math.max(-89, offset)))
  return Array.from({ length: 7 }, (_, i) => {
    const d = plusDays(first, i)
    return {
      d,
      count: s.value.lessons.filter(
        (x) =>
          date(x.starts) === d && (gym.value === '两馆合计' || x.gym === gym.value) && x.state !== 'stopped',
      ).length,
    }
  })
})
watch([day, gym, tab], () => {
  if (!s.value) return
  if (tab.value === 1)
    sessionStorage.setItem('jh-calendar', JSON.stringify({ day: day.value, gym: gym.value }))
  else sessionStorage.removeItem('jh-calendar')
})
const active = computed(() => lessons.value.filter((x) => x.state !== 'stopped'))
const sum = (key) => active.value.reduce((n, l) => n + l[key], 0)
const todo = computed(() => s.value.tickets.filter((x) => x.status === '待处理'))
const leadSearch = ref('')
const incoming = computed(() => (s.value?.leads || []).filter((x) => x.source === '小程序体验'))
const openLeads = computed(() =>
  incoming.value.filter((x) => ['咨询', '已预约'].includes(x.stage) && !x.purchased),
)
const visibleLeads = computed(() => {
  const query = leadSearch.value.trim().toLowerCase()
  return (s.value?.leads || []).filter((x) =>
    ['T' + x.id, x.memo, x.source, x.stage, x.mobile, x.kid ? name(x.kid) : ''].some((value) =>
      value?.toLowerCase().includes(query),
    ),
  )
})
function viewLeads(query = '') {
  page(6)
  leadSearch.value = query
}
const metrics = computed(() => [
  ['预约人次', sum('n'), '可开放 ' + sum('cap') + ' 席', 1],
  ['已到课', sum('arrived'), '以教练点名为准', 1],
  ['候补中', sum('waiting'), '排队及待确认', 4],
  ['待处理', todo.value.length, '两馆工单合计', 4],
])
const chart = computed(() =>
  Array.from({ length: 7 }, (_, i) => {
    const d = date(Date.parse(day.value) + (i - 6) * 86400000)
    const n = s.value.lessons
      .filter(
        (x) =>
          date(x.starts) === d && (gym.value === '两馆合计' || x.gym === gym.value) && x.state !== 'stopped',
      )
      .reduce((n, l) => n + l.n, 0)
    return { d, n }
  }),
)
const max = computed(() => Math.max(1, ...chart.value.map((x) => x.n)))
const members = computed(() =>
  s.value.children.filter((x) =>
    (x.name + ' P' + String(x.id).padStart(2, '0') + ' ' + (x.guardian_tail || ''))
      .toLowerCase()
      .includes(search.value.toLowerCase()),
  ),
)
const cards = (k) => s.value.cards.filter((x) => x.kid === k)
const l = computed(() => s.value.lessons.find((x) => x.id === selected.value))
const roster = computed(() => s.value.bookings.filter((x) => x.lid === selected.value))
const ticket = computed(() => s.value.tickets.find((x) => x.id === selected.value))
const projected = (field) =>
  s.value.products.reduce((sum, p) => {
    const n = p.id === 'light' ? calc.小卡 : p.id === 'plus' ? calc.大卡 : 0
    return sum + n * (field === 'price' ? p.price / 100 : p.u + p.w)
  }, 0)
const revenue = computed(() => projected('price')),
  seats = computed(() => projected('lessons'))
const issuedName = (card) => card?.issued_name || sku(card?.sku)
const totalFor = (status) =>
  money(s.value.orders.filter((o) => o.status === status).reduce((n, o) => n + o.cents, 0) / 100)
const label = (x) =>
  ({
    booked: '已预约',
    attended: '已核销',
    missed: '未到',
    late: '晚取消',
    cancelled: '已取消',
    stopped: '停课',
    paused: '暂停',
    filled: '已补位',
    excused: '已撤销异常',
  })[x.state]
const state = (x) =>
  x.state === 'stopped'
    ? '已停课'
    : x.state === 'closed'
      ? '已结课'
      : x.starts <= s.value.now
        ? '待结课'
        : x.n >= x.cap
          ? '满员'
          : '开放中'
function toast(t) {
  msg.value = t
  clearTimeout(hide)
  hide = setTimeout(() => (msg.value = ''), 3600)
}
async function call(path, data) {
  const options = {
    method: data ? 'POST' : 'GET',
    headers: {
      Authorization: 'Bearer ' + token,
      ...(data ? { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() } : {}),
    },
    body: data ? JSON.stringify(data) : undefined,
  }
  // A gateway can return an HTML 503 before the instance starts. Never replay a POST.
  const request = () => fetch('/api/' + path, options)
  async function readResponse() {
    const response = await request()
    if ([402, 403, 503].includes(response.status)) {
      const body = await response
        .clone()
        .json()
        .catch(() => null)
      if (
        response.status === 402 ||
        ['SERVICE_FORBIDDEN', 'ENV_ISOLATED', 'ENV_SUSPENDED', 'DATABASE_RESOURCE_ISOLATED'].includes(
          body?.code,
        )
      )
        throw Error('云服务已暂停，请在腾讯云开发控制台核对资源点余额和套餐状态')
    }
    return response
  }
  let r = await readResponse()
  if (!data && [502, 503, 504].includes(r.status)) {
    await new Promise((resolve) => setTimeout(resolve, 1500))
    if (options.headers.Authorization !== 'Bearer ' + token) throw Error('登录状态已变更，请刷新')
    r = await readResponse()
  }
  if ([502, 503, 504].includes(r.status)) {
    throw Error(
      !data
        ? '服务暂时不可用，请稍后刷新'
        : path === 'login'
          ? '暂时无法登录，请稍后重试'
          : '提交结果未确认，请先刷新核对，勿重复提交',
    )
  }
  const json = await r.json().catch(() => {
    throw Error('服务响应异常，请刷新后核对')
  })
  if (!r.ok) {
    if (r.status === 401) {
      s.value = null
      token = ''
      sessionStorage.removeItem('jh-admin')
      sessionStorage.removeItem('jh-calendar')
      clearInterval(timer)
    }
    throw Error(json.error)
  }
  return json
}
async function load() {
  const i = ++seq,
    data = await call('state')
  if (seq !== i) return
  if (!s.value) {
    const saved = token && sessionStorage.getItem('jh-calendar')
    day.value = data.today
    tab.value = 0
    gym.value = '两馆合计'
    if (saved) {
      try {
        const v = JSON.parse(saved)
        if (
          /^\d{4}-\d{2}-\d{2}$/.test(v.day) &&
          Number.isFinite(Date.parse(v.day)) &&
          v.day >= plusDays(data.today, -89) &&
          v.day <= plusDays(data.today, 59) &&
          ['两馆合计', '新馆', '老馆'].includes(v.gym)
        ) {
          day.value = v.day
          gym.value = v.gym
          tab.value = 1
        }
      } catch {
        sessionStorage.removeItem('jh-calendar')
      }
    }
  }
  s.value = data
  syncError.value = ''
}
const syncError = ref('')
let lastActivity = 0,
  syncing = false
async function refreshState() {
  if (!token || !s.value || syncing || pending.value || panel.value || document.hidden) return
  syncing = true
  try {
    await load()
  } catch (e) {
    syncError.value = e.message
    toast(e.message)
  } finally {
    syncing = false
  }
}
function activity() {
  const idle = Date.now() - lastActivity >= 120000
  lastActivity = Date.now()
  if (idle && !syncError.value) refreshState()
}
function visibility() {
  if (!document.hidden) {
    lastActivity = Date.now()
    refreshState()
  }
}
async function start() {
  if (connecting.value) return
  connecting.value = true
  loginError.value = ''
  try {
    config.value = await call('config')
    if (!token) {
      if (!config.value.demo && !password.value) return
      token = (await call('login', { role: 'admin', login: login.value, password: password.value })).token
      sessionStorage.setItem('jh-admin', token)
      password.value = ''
    }
    await load()
    clearInterval(timer)
    lastActivity = Date.now()
    timer = setInterval(() => {
      if (!syncError.value && Date.now() - lastActivity < 120000) refreshState()
    }, 30000)
  } catch (e) {
    token = ''
    sessionStorage.removeItem('jh-admin')
    sessionStorage.removeItem('jh-calendar')
    loginError.value = e.message === 'Failed to fetch' ? '无法连接场馆服务，请检查网络后重试' : e.message
  } finally {
    connecting.value = false
  }
}
const listeners = { pointerdown: activity, keydown: activity, visibilitychange: visibility }
onMounted(() => {
  for (const [event, handler] of Object.entries(listeners)) document.addEventListener(event, handler)
  start()
})
onUnmounted(() => {
  clearInterval(timer)
  for (const [event, handler] of Object.entries(listeners)) document.removeEventListener(event, handler)
})
async function logout() {
  await call('logout')
  clearInterval(timer)
  sessionStorage.removeItem('jh-admin')
  sessionStorage.removeItem('jh-calendar')
  token = ''
  s.value = null
}
async function submit(data) {
  if (pending.value) return
  pending.value = true
  seq++
  try {
    const result = await call('action', data)
    panel.value = ''
    if (data.op === 'schedule') {
      day.value = data.start
      if (gym.value !== '两馆合计') gym.value = data.gym
      page(1)
      published.value = result.id
      try {
        await load()
        await nextTick()
        document.querySelector('tr.published')?.scrollIntoView({ block: 'nearest' })
        toast('已发布 ' + data.start + ' ' + data.time + ' ' + data.gym + data.level + '班')
      } catch {
        toast('班次已发布，列表刷新失败，请重新加载，勿重复发布')
      }
      return
    }
    await load()
    toast('已保存，三端数据已同步')
  } catch (e) {
    if (data.op === 'schedule') {
      scheduleError.value = e.message
      await load().catch(() => {})
      return
    }
    if (data.op === 'catalog') {
      catalogError.value = e.message
      await load().catch(() => {})
      return
    }
    if (data.op === 'stage') await load().catch(() => {})
    toast(e.message)
  } finally {
    pending.value = false
  }
}
function page(i) {
  revealed.value = 0
  leadSearch.value = ''
  tab.value = i
  panel.value = ''
  window.scrollTo(0, 0)
}
function show(t, id = null) {
  selected.value = id
  panel.value = t
  Object.keys(f).forEach((k) => delete f[k])
  if (t === '新建档案') Object.assign(f, { role: 'student', level: '启蒙', age: 5 })
  scheduleError.value = ''
  catalogError.value = ''
  if (t === '场馆设置') {
    const v = s.value.venues.find((v) => v.id === id)
    Object.assign(f, {
      gym: id,
      phone: v.phone,
      address: v.address,
      memo: v.guide,
      latitude: v.latitude,
      longitude: v.longitude,
    })
  }
}
const selectedChild = computed(() => s.value?.children.find((x) => x.id === selected.value))
async function guardianAccess(kid = null, revoke = false) {
  if (pending.value) return
  const label = kid ? name(kid) : f.name
  if (
    !confirm(
      revoke
        ? '确认解除 ' + label + ' 的手机号关联？该号码关联的微信将无法再查看此档案。'
        : '已核实 ' +
            label +
            ' 的监护人手机号为 ' +
            f.mobile +
            (config.value.preview
              ? '？体验期间知道该号码的人都能查看孩子的课卡与记录，请仅使用测试资料。'
              : '？授权后可查看孩子的课卡与记录。换号会解除原手机号关联。'),
    )
  )
    return
  pending.value = true
  try {
    await call('guardian-access', { kid, name: f.name, level: f.level, age: f.age, phone: f.mobile, revoke })
    panel.value = ''
    delete f.mobile
    await load()
    toast(
      revoke
        ? '已解除手机号关联'
        : config.value.preview
          ? '已保存，输入监护人手机号即可测试登录'
          : '已保存，家长可用微信手机号登录',
    )
  } catch (e) {
    toast(e.message)
  } finally {
    pending.value = false
  }
}
async function staffAccess(coach, revoke = false) {
  if (pending.value) return
  const label = s.value.staff.find((u) => u.id === coach)?.name || f.name
  if (
    !confirm(
      revoke
        ? '解除 ' + label + ' 的微信、手机号和登录权限？排课记录将保留。'
        : '确认 ' +
            label +
            ' 的号码为 ' +
            f.mobile +
            (config.value.preview
              ? '？体验期间知道该号码的人都能进入教练端。换号会解除原微信关联。'
              : '？已有微信和绑定码将失效。'),
    )
  )
    return
  pending.value = true
  try {
    await call('staff-access', { coach, name: f.name, phone: revoke ? undefined : f.mobile, revoke })
    panel.value = ''
    delete f.mobile
    await load()
    toast(
      revoke
        ? '教练登录权限已解除'
        : config.value.preview
          ? '已保存，输入教练手机号即可测试登录'
          : config.value.phone
            ? '已保存，教练可验证手机号登录'
            : '已保存，当前未开启手机号登录',
    )
  } catch (e) {
    toast(e.message)
  } finally {
    pending.value = false
  }
}
async function invite(role, kid, coach) {
  if (!confirm('请核实本人身份、授权和监护关系。新码将替代旧码，确认签发？')) return
  try {
    const data = await call('invite', { role, kid, coach, name: f.name, level: f.level, age: f.age })
    show('一次性绑定码')
    f.code = data.code
    await load()
  } catch (e) {
    toast(e.message)
  }
}
function confirmTrial(id) {
  if (
    confirm(
      '仅限线下体验。确认 ' +
        name(id) +
        '（P' +
        id +
        '）已实际完成首次体验课？将按推荐规则发放赠课并记录操作。',
    )
  ) {
    submit({ op: 'confirmTrial', kid: id })
  }
}
function stop() {
  if (confirm('确认停课并向全部已约学员退回次数？')) submit({ op: 'stop', lid: l.value.id })
}
function decide(flag) {
  if (!f.memo?.trim()) return toast('请填写处理说明')
  submit({ op: 'resolve', tid: ticket.value.id, flag, memo: f.memo })
}
const actions = {
  selfEnroll: '家长自助建档',
  guardianPhone: '登记监护人手机号',
  guardianRevoke: '解除监护人手机号',
  staffPhone: '设置教练手机号',
  staffRevoke: '解除教练登录',
  confirmTrial: '确认线下首课',
  invite: '签发绑定码',
  book: '确认预约',
  buy: '开卡',
  move: '改约',
  cancel: '取消预约',
  queue: '候补',
  leave: '退出候补',
  ticket: '提交申请',
  resolve: '审核工单',
  check: '点名',
  guestCheck: '体验签到',
  inspect: '点检',
  feedback: '课后反馈',
  settle: '结课',
  clock: '调试时间',
  stop: '停课',
  lead: '登记线索',
  schedule: '发布班次',
  sale: '商品上下架',
  catalog: '保存卡种',
  stage: '更新跟进',
  venue: '编辑场馆',
  read: '已读消息',
  shift: '调整生效日',
}
</script>
<template>
  <div v-if="msg" class="snack">{{ msg }}</div>
  <div class="entry" v-if="!s">
    <div class="poster" aria-hidden="true">
      <div class="poster-type">
        <div class="track">EVOLUTION PARKOUR</div>
        <div class="rally">向前一跃<span>，</span><br /><span>一起进化。</span></div>
      </div>
      <div class="poster-foot">PINGLIANG <i></i> CHINA</div>
    </div>
    <div class="entry-body">
      <div class="brand">
        <img src="/mark.svg" alt="" />
        <div>进化空间<small>EVOLUTION PARKOUR</small></div>
      </div>
      <form class="sign" @submit.prevent="start">
        <div class="track">STAFF PORTAL</div>
        <h1>登录工作台</h1>
        <p>使用馆长或前台账号管理场馆</p>
        <label for="account">账号</label>
        <div class="credential">
          <img src="/UserRound.svg" alt="" /><input
            id="account"
            v-model.trim="login"
            placeholder="请输入账号"
            autocomplete="username"
            required
          />
        </div>
        <label for="pass">密码</label>
        <div class="credential">
          <svg viewBox="0 0 24 24">
            <rect x="4" y="10" width="16" height="12" rx="3" />
            <path d="M7 10V7a5 5 0 1 1 10 0v3M12 15v2" />
          </svg>
          <input
            id="pass"
            v-model="password"
            :type="showPassword ? 'text' : 'password'"
            placeholder="请输入密码"
            autocomplete="current-password"
            required
          />
          <button
            type="button"
            class="reveal"
            @click="showPassword = !showPassword"
            :aria-label="showPassword ? '隐藏密码' : '显示密码'"
          >
            <svg viewBox="0 0 24 24">
              <path d="M2 12Q12 -3 22 12Q12 27 2 12Z" />
              <circle cx="12" cy="12" r="3" />
              <path v-if="showPassword" d="M3 3L21 21" />
            </svg>
          </button>
        </div>
        <div class="login-err" role="alert" v-if="loginError">{{ loginError }}</div>
        <button type="submit" class="signin" :disabled="connecting">
          <template v-if="connecting"><i class="login-spin"></i>正在打开工作台</template
          ><template v-else>登录 <span aria-hidden="true">→</span></template>
        </button>
      </form>
      <div class="entry-footer"><span>进化空间 · 少儿跑酷运动馆</span><span>甘肃 平凉</span></div>
    </div>
  </div>
  <template v-else>
    <header>
      <div class="flex brand">
        <img src="/mark.svg" />
        <div>进化空间<small>EVOLUTION PARKOUR</small></div>
      </div>
      <div class="flex">
        <template v-if="s.demo"
          ><a href="/student/" target="_blank">学员端 ↗</a><a href="/coach/" target="_blank">教练端 ↗</a
          ><button class="ghost" @click="show('模拟时间')">模拟 {{ hm(s.now) }}</button></template
        ><button class="ghost" @click="refreshState">刷新</button
        ><button class="plain" @click="logout">退出</button>
      </div>
    </header>
    <aside>
      <h2>馆长工作台</h2>
      <template v-for="i in ids" :key="i"
        ><small v-if="i === 0 || i === 4">{{ i === 0 ? '场馆运营' : '业务管理' }}</small
        ><button :class="{ active: i === tab }" @click="page(i)">
          <img :src="'/' + icons[i] + '.svg'" />{{ menu[i] }}
        </button></template
      >
      <div class="profile">
        <b>{{ s.user.name }}</b><small>{{ admin ? '两馆管理权限' : '前台查看权限' }}</small>
      </div>
    </aside>
    <main>
      <div class="between">
        <div>
          <h1>{{ menu[tab] }}</h1>
          <p>
            {{ [0, 1, 4].includes(tab) ? day : s.today }}　/　{{
              s.demo ? '本地联调 · 虚构数据' : '平凉两馆'
            }}　·　{{ syncError || '操作期间每 30 秒刷新' }}
          </p>
        </div>
        <div v-if="[0, 1, 4].includes(tab)" class="flex filters">
          <DateChooser v-model="day" :today="s.today" /><button
            v-for="g in ['两馆合计', '新馆', '老馆']"
            :key="g"
            :class="gym === g ? '' : 'ghost'"
            @click="gym = g"
          >
            {{ g }}
          </button>
        </div>
      </div>
      <div v-if="admin && (tab === 0 || tab === 2)" class="lead-preview">
        <div>
          <b>小程序体验意向与预约</b><span>待跟进 {{ openLeads.length }} 条</span>
        </div>
        <button v-if="incoming.length" class="lead-latest" @click="viewLeads('T' + incoming[0].id)">
          最近登记 · T{{ incoming[0].id }}　{{ incoming[0].memo }}　{{ incoming[0].stage }} ›
        </button>
        <small v-else>登记后会显示在这里，完成建档的孩子可在学员管理中查询。</small>
        <button class="ghost" @click="viewLeads('小程序体验')">查看全部意向 ›</button>
      </div>
      <template v-if="tab === 0">
        <div v-if="admin" class="fastlane">
          <div>
            <b>场馆工作台</b>
            <p>
              {{
                active.length
                  ? '当日共 ' + active.length + ' 场课，已预约 ' + sum('n') + ' 人次'
                  : '当日暂未排课'
              }}
            </p>
          </div>
          <button @click="show('新建档案')">＋ 新建档案</button>
          <button @click="page(6)">
            体验跟进
            <em v-if="s.leads.some((x) => x.stage === '咨询')">{{
              s.leads.filter((x) => x.stage === '咨询').length
            }}</em>
          </button>
          <button @click="s.staff.length ? show('新建班次') : show('设置教练手机号')">
            {{ s.staff.length ? '＋ 新建班次' : '＋ 添加教练' }}
          </button>
        </div>
        <div class="metrics">
          <div class="card tap" v-for="(m, i) in metrics" :key="m[0]" @click="page(m[3])">
            <div class="between">
              <div class="stat-title">
                <img
                  alt=""
                  :src="'/' + ['CalendarDays', 'CalendarCheck', 'Clock', 'ClipboardList'][i] + '.svg'"
                />{{ m[0] }}
              </div>
              <span>↗</span>
            </div>
            <strong>{{ m[1] }}</strong><small>{{ m[2] }}</small>
          </div>
        </div>
        <div class="grid">
          <div class="card">
            <div class="between">
              <h2>近 7 天预约</h2>
              <span class="pill">{{ gym }}</span>
            </div>
            <div class="chart" v-if="chart.some((x) => x.n)">
              <div v-for="v in chart" :key="v.d">
                {{ v.n }}<i :style="{ height: Math.max(2, (v.n / max) * 108) + 'px' }"></i
                ><small>{{ v.d.slice(5) }}</small>
              </div>
            </div>
            <div class="empty trend" v-else><img src="/ChartColumn.svg" alt="" />近 7 天暂无预约记录</div>
          </div>
          <div class="card">
            <h2>运营待办</h2>
            <div class="row tap" @click="page(4)">
              待处理申请 <b>{{ todo.length }} 件 ›</b>
            </div>
            <div class="row tap" @click="page(1)">
              待结课 <b>{{ active.filter((v) => v.state === 'open' && v.starts <= s.now).length }} 场 ›</b>
            </div>
            <div v-if="admin" class="row tap" @click="page(7)">
              操作记录 <b>{{ s.logs.length }} 条 ›</b>
            </div>
            <div v-if="admin" class="row tap" @click="page(6)">
              咨询待跟进 <b>{{ s.leads.filter((v) => v.stage === '咨询').length }} 户 ›</b>
            </div>
          </div>
        </div>
      </template>
      <div class="card" v-if="tab === 4">
        <h2>两馆服务工单</h2>
        <div v-if="!s.tickets.length" class="empty">暂无待办</div>
        <div v-for="t in s.tickets" :key="t.id" class="row">
          <div>
            {{ t.kind }} · {{ t.kid ? name(t.kid) : t.name
            }}<small>{{ stamp(t.created) }}　{{ t.memo }}</small>
          </div>
          <button class="ghost" @click="show('工单处理', t.id)">{{ t.status }} ›</button>
        </div>
      </div>
      <div class="card" v-if="[0, 1, 4].includes(tab)">
        <div class="between">
          <h2>{{ tab === 4 ? '预约与候补' : tab === 1 ? '班次日历' : '课程概览' }}</h2>
          <button v-if="tab === 1 && admin" @click="show('新建班次')">＋ 新建班次</button
          ><button v-else class="plain" @click="page(1)">排课管理 ›</button>
        </div>
        <div v-if="tab === 1" class="dates">
          <button
            v-for="{ d, count } in visibleWeek"
            :key="d"
            :class="{ ghost: day !== d }"
            :aria-pressed="day === d"
            @click="day = d"
          >
            {{ d === s.today ? '今天' : weekName(d) }} {{ d.slice(5) }}<span>{{ count }} 节</span>
          </button>
        </div>
        <div v-if="hiddenByGym" class="filter-tip">
          {{ gym }}以外还有 {{ hiddenByGym }} 节课
          <button class="plain" @click="gym = '两馆合计'">查看两馆 →</button>
        </div>
        <table>
          <thead>
            <tr>
              <th>时间</th>
              <th>馆别与班型</th>
              <th>教练</th>
              <th>预约 / 容量</th>
              <th>候补</th>
              <th>实到</th>
              <th>状态</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="x in lessons" :key="x.id" :class="{ published: x.id === published }">
              <td>{{ span(x) }}<small v-if="x.id === published">刚刚发布</small></td>
              <td>{{ x.gym }} · {{ x.level }}班</td>
              <td>{{ x.teacher }}</td>
              <td>
                {{ x.n }} / {{ x.cap }} <small v-if="x.guests">含访客 {{ x.guests }} 人</small>
              </td>
              <td>{{ x.waiting }}</td>
              <td>{{ x.arrived }}</td>
              <td>
                <span class="pill">{{ state(x) }}</span>
                <small v-if="tab === 1 && x.state === 'open' && x.starts > s.now">{{
                  date(x.starts) >= plusDays(s.today, 7)
                    ? '未到展示日期'
                    : x.guest_open
                      ? '开放新客体验'
                      : '未开放新客体验'
                }}</small>
              </td>
              <td><button class="plain" @click="show('班次名单', x.id)">查看名单</button></td>
            </tr>
          </tbody>
        </table>
        <div v-if="!lessons.length" class="empty">
          {{ weekName(day) === '周一' ? '周一休馆' : day + ' · ' + gym + '暂无班次' }}
        </div>
      </div>
      <div v-if="tab === 2" class="card">
        <div class="between">
          <h2>学员档案</h2>
          <button v-if="admin" @click="show('新建档案')">＋ 新建学员或教练</button
          ><input v-model="search" :placeholder="admin ? '姓名、编号或手机尾号' : '姓名或编号'" />
        </div>
        <table>
          <tr>
            <th>学员</th>
            <th>编号</th>
            <th>分级</th>
            <th>课程卡</th>
            <th>通用 / 周内</th>
            <th>操作</th>
          </tr>
          <tr v-for="x in members" :key="x.id">
            <td>
              {{ x.name }}<small v-if="x.self_enrolled" class="joined">家长自助建档</small
              ><small v-if="admin && config.preview">{{
                x.guardian_tail ? ' · 监护人尾号 ' + x.guardian_tail : ' · 未登记手机号'
              }}</small>
            </td>
            <td>P{{ String(x.id).padStart(2, '0') }}</td>
            <td>{{ x.level }}班</td>
            <td>{{ issuedName(cards(x.id).at(-1)) }}</td>
            <td>{{ cards(x.id).at(-1)?.u ?? 0 }} / {{ cards(x.id).at(-1)?.w ?? 0 }}</td>
            <td><button class="plain" @click="show('学员详情', x.id)">查看档案</button></td>
          </tr>
        </table>
      </div>
      <template v-if="tab === 3"
        ><div class="card">
          <div class="between">
            <h2>课程商品</h2>
            <button v-if="admin" @click="show('新增卡种')">＋ 新增卡种</button>
          </div>
          <table>
            <tr>
              <th>产品</th>
              <th>定价</th>
              <th>通用</th>
              <th>周内</th>
              <th>有效期</th>
              <th>用满均价</th>
              <th>操作</th>
            </tr>
            <tr v-for="x in s.products" :key="x.id">
              <td>
                {{ x.name
                }}<small
                  >{{ x.enabled ? '在售' : '已停售' }} ·
                  {{ x.id === 'season' ? '月卡续费' : x.id === 'week' ? '新人首购' : '普通卡' }}</small
                >
              </td>
              <td>{{ money(x.price / 100) }}</td>
              <td>{{ x.u }}</td>
              <td>{{ x.w }}</td>
              <td>{{ x.days ? x.days + ' 天' : '3 个自然月' }}</td>
              <td>¥{{ (x.price / 100 / (x.u + x.w)).toFixed(2) }}</td>
              <td>
                <button v-if="admin" class="plain" @click="show('编辑卡种', x.id)">编辑</button>
                <button
                  v-if="admin"
                  class="plain"
                  @click="submit({ op: 'sale', sku: x.id, flag: !x.enabled })"
                >
                  {{ x.enabled ? '暂停销售' : '恢复销售' }}
                </button>
              </td>
            </tr>
          </table>
          <p>改价和停售仅影响新订单。模拟购卡自动绑定学员，订单单独统计，不计入实收。</p>
        </div>
        <div class="card">
          <h2>约课规则</h2>
          <div
            class="row"
            v-for="v in [
              ['开放窗口', '提前 168 小时'],
              ['跨馆限制', '每天 1 场，同时待上最多 2 场'],
              ['正常取消', '至少提前 2 小时'],
              ['候补确认', '15 分钟，临近 30 分钟转人工'],
              ['占位限制', '经复核后 7 天内同时待上限 1 场'],
            ]"
          >
            {{ v[0] }}<b>{{ v[1] }}</b>
          </div>
        </div></template
      >
      <template v-if="tab === 5">
        <div class="metrics">
          <div class="card">
            实收合计<strong>{{ totalFor('已付') }}</strong>
            <small>最近 500 单 · 模拟订单 {{ totalFor('模拟已付') }}，未收款</small>
          </div>
          <div class="card">
            到课核销<strong>{{ s.bookings.filter((x) => x.state === 'attended').length }}</strong
            ><small>近 90 天</small>
          </div>
          <div class="card">
            老馆履约<strong>{{
              s.bookings.filter(
                (x) => x.state === 'attended' && s.lessons.find((l) => l.id === x.lid)?.gym === '老馆',
              ).length
            }}</strong
            ><small>近 90 天 · 人次</small>
          </div>
          <div class="card">
            退款待处理<strong>{{
              s.tickets.filter((t) => t.kind === '退款' && t.status !== '已退回').length
            }}</strong
            ><small>申请数，不代表完成退款</small>
          </div>
        </div>
        <div class="card">
          <div class="between">
            <h2>订单流水</h2>
            <button class="ghost" @click="show('权益流水')">查看权益流水</button>
          </div>
          <table>
            <tr>
              <th>订单</th>
              <th>售卡馆</th>
              <th>学员</th>
              <th>商品</th>
              <th>金额</th>
              <th>日期</th>
              <th>状态</th>
            </tr>
            <tr v-for="o in s.orders" :key="o.id">
              <td>#{{ o.id }}</td>
              <td>{{ o.gym }}</td>
              <td>{{ name(o.kid) }}</td>
              <td>{{ o.offer?.name || sku(o.sku) }}</td>
              <td>{{ money(o.cents / 100) }}</td>
              <td>{{ stamp(o.created) }}</td>
              <td>{{ o.status }}</td>
            </tr>
          </table>
        </div>
        <div class="card">
          <h2>新馆月度测算</h2>
          <div class="flex filters">
            <label v-for="(v, k) in calc" :key="k"
              >{{ k === '小卡' ? sku('light') + '数' : k === '大卡' ? sku('plus') + '数' : k
              }}<input type="number" min="0" v-model.number="calc[k]"
            /></label>
          </div>
          <div class="row">
            售卡合计<b>{{ money(revenue) }}</b>
          </div>
          <div class="row">
            用满人次<b>{{ seats }}</b>
          </div>
          <div class="row">
            扣固定与人次成本后（未扣税费、获客和退款）<b>{{
              money(revenue - seats * calc.人次成本 - calc.固定成本)
            }}</b>
          </div>
        </div>
      </template>
      <template v-if="tab === 6"
        ><div class="metrics">
          <div class="card" v-for="(v, i) in ['累计登记', '已预约及后续', '到馆及购卡', '已购卡']" :key="v">
            {{ v
            }}<strong>{{
              s.leads.filter(
                (x) =>
                  !i ||
                  (i === 1
                    ? !['咨询', '已取消'].includes(x.stage)
                    : i === 2
                      ? ['已到馆', '已购卡'].includes(x.stage)
                      : x.stage === '已购卡'),
              ).length
            }}</strong
            ><small>最近 200 条线索</small>
          </div>
        </div>
        <div class="card">
          <div class="between">
            <h2>体验跟进</h2>
            <input aria-label="查找意向" v-model="leadSearch" placeholder="编号、手机号、场馆或姓名" />
            <button v-if="leadSearch" class="ghost" @click="leadSearch = ''">清除筛选</button>
            <button @click="show('登记咨询')">＋ 新增咨询</button>
          </div>
          <p class="lead-help">
            访客登记显示为「咨询」，选了班次显示为「已预约」。购卡进度与体验签到分开记录。<button
              class="plain"
              @click="page(4)"
            >
              学员的时段意向在前台教务 ›
            </button>
          </p>
          <p v-if="!visibleLeads.length" class="empty">
            {{ leadSearch ? '没有匹配的记录，请清除筛选或核对编号。' : '还没有登记记录。' }}
          </p>
          <table v-else>
            <tr>
              <th>编号</th>
              <th>来源</th>
              <th>需求</th>
              <th>登记</th>
              <th>学员与购卡</th>
              <th>跟进阶段</th>
            </tr>
            <tr v-for="v in visibleLeads" :key="v.id">
              <td>T{{ v.id }}</td>
              <td>{{ v.source }}</td>
              <td>
                {{ v.memo }}<small v-if="v.mobile"> · 尾号 {{ v.mobile.slice(-4) }}</small>
                <button v-if="v.mobile" class="plain" @click="revealed = revealed === v.id ? 0 : v.id">
                  {{ revealed === v.id ? v.mobile : '查看联系电话' }}
                </button>
              </td>
              <td>{{ stamp(v.created) }}</td>
              <td>
                <template v-if="v.kid"
                  ><button class="plain" @click="show('学员详情', v.kid)">{{ name(v.kid) }} ›</button>
                  <small>{{ v.purchased ? '已开卡' : '已建档' }}</small></template
                >
                <small v-else>未关联档案</small>
              </td>
              <td>
                <select
                  :disabled="v.stage === '已取消'"
                  :value="v.stage"
                  @change="submit({ op: 'stage', tid: v.id, kind: $event.target.value })"
                >
                  <option v-for="t in ['咨询', '已预约', '已到馆', '已购卡', '未到场', '已取消']">
                    {{ t }}
                  </option>
                </select>
              </td>
            </tr>
          </table>
        </div></template
      >
      <template v-if="tab === 7"
        ><div class="card">
          <h2>场馆指引</h2>
          <div class="row" v-for="v in s.venues">
            {{ v.id }} · {{ v.address || '地址待配置' }} {{ v.phone
            }}<button class="ghost" @click="show('场馆设置', v.id)">编辑</button>
          </div>
        </div>
        <div class="card">
          <div class="between">
            <h2>教练身份与登录</h2>
            <button @click="show('设置教练手机号')">新增教练</button>
          </div>
          <p>
            {{
              config.preview
                ? '测试期免验证码。知道登记号码的人可进入对应档案，仅使用测试资料。'
                : config.phone
                  ? '微信手机号验证已开启，换号后需重新验证。'
                  : '手机号核验已关闭，可使用备用绑定码。'
            }}
          </p>
          <div class="row" v-for="u in s.staff" :key="u.id">
            <b>{{ u.name }}</b><span
              >{{ u.phone_tail ? '尾号 ' + u.phone_tail : '未设手机号' }} ·
              {{ config.preview && u.phone_tail ? '可测试登录' : u.bound ? '微信已绑定' : '未登录' }}</span
            >
            <button class="ghost" @click="show('设置教练手机号', u.id)">
              {{ u.phone_tail ? '换号' : '设置手机号' }}
            </button>
            <button v-if="!u.bound" class="ghost" @click="invite('coach', null, u.id)">签发绑定码</button>
            <button class="ghost" @click="staffAccess(u.id, true)">解除登录</button>
          </div>
        </div>
        <div class="card">
          <h2>推荐与赠课 · 最近 100 笔</h2>
          <p>
            以首次有效推荐为准。新家庭首次到课并结课后送 1 次周内课，30 天有效，每位推荐人每自然月最多 4 次。
          </p>
          <p v-if="!s.referrals?.length">暂无推荐记录</p>
          <div class="row" v-for="r in s.referrals">
            {{ stamp(r.created) }} · 推荐人 #{{ r.uid }} · {{ name(r.kid) }} →
            {{ r.newcomer ? name(r.newcomer) : '待绑学员' }} <b>{{ r.status }}</b>{{ r.rewarded || '' }}
            <button v-if="r.status === '待首课'" class="ghost" @click="confirmTrial(r.newcomer)">
              核实线下首课
            </button>
          </div>
          <p>站内课前提醒提前 3 小时，周卡到期提前 2 天，月卡到期提前 7 天。微信订阅待配置。</p>
        </div>
        <div class="card">
          <h2>操作记录 · 最近 100 笔</h2>
          <div class="row" v-for="x in s.logs" :key="x.id">
            {{ stamp(x.created) }}　{{ x.name }} · {{ actions[x.action] || x.action
            }}<small
              >{{ x.target.lid ? '班次 #' + x.target.lid : '' }}
              {{ x.target.kid ? '学员 P' + x.target.kid : '' }}</small
            >
          </div>
        </div></template
      >
    </main>
    <div class="mask" v-if="panel" @click.self="panel = ''">
      <section>
        <div class="between">
          <h1>{{ panel }}</h1>
          <button class="ghost" @click="panel = ''">关闭</button>
        </div>
        <ProductForm
          v-if="panel === '编辑卡种' || panel === '新增卡种'"
          :product="s.products.find((x) => x.id === selected)"
          :error="catalogError"
          :pending="pending"
          @save="submit"
        />
        <form v-if="panel === '设置教练手机号'" @submit.prevent="staffAccess(selected)">
          <h2 v-if="selected">{{ coach(selected) }}</h2>
          <label v-else>教练姓名<input v-model.trim="f.name" required maxlength="24" /></label>
          <label
            >教练本人手机号<input
              required
              type="tel"
              pattern="1[3-9][0-9]{9}"
              maxlength="11"
              v-model.trim="f.mobile"
          /></label>
          <p>请先核实手机归属。保存后仅显示末四位。{{ s.demo ? '演示环境请用虚构号码。' : '' }}</p>
          <button :disabled="pending">保存并授权</button>
        </form>
        <form
          v-if="panel === '新建档案'"
          @submit.prevent="
            f.backup ? invite(f.role) : f.role === 'coach' ? staffAccess(null) : guardianAccess()
          "
        >
          <label
            >身份<select v-model="f.role">
              <option value="student">学员</option>
              <option value="coach">教练</option>
            </select></label
          ><label>姓名<input required maxlength="24" v-model.trim="f.name" /></label
          ><template v-if="f.role === 'student'"
            ><label>年龄<input type="number" min="3" max="18" v-model.number="f.age" /></label
            ><label
              >分级<select v-model="f.level">
                <option>启蒙</option>
                <option>基础</option>
                <option>进阶</option>
              </select></label
            ></template
          >
          <p v-if="s.demo">联调环境请仅录入虚构信息。</p>
          <label v-if="!f.backup"
            >{{ f.role === 'coach' ? '教练本人手机号' : '监护人手机号'
            }}<input
              type="tel"
              v-model.trim="f.mobile"
              required
              maxlength="11"
              pattern="1[3-9][0-9]{9}"
              placeholder="请输入 11 位手机号"
          /></label>
          <label><input type="checkbox" v-model="f.backup" />暂不登记手机号，使用备用绑定码</label>
          <button :disabled="pending">{{ f.backup ? '建档并生成备用码' : '保存档案' }}</button>
        </form>
        <template v-if="panel === '一次性绑定码'"
          ><h2>{{ f.code }}</h2>
          <p>15 分钟有效，仅展示一次。请当面交给已核验的监护人或教练。</p>
          <p v-if="s.demo">本机为模拟登录，微信兑换需在正式环境验证。</p></template
        >
        <template v-if="panel === '班次名单' && l"
          ><h2>{{ l.gym }} · {{ l.level }}班 · {{ span(l) }}</h2>
          <p>{{ l.teacher }} · {{ l.zone }} · {{ l.checked ? '已点检' : '未点检' }} · {{ state(l) }}</p>
          <div class="row">
            实到 {{ l.arrived }} / {{ l.n
            }}<b>到课率 {{ l.n ? ((l.arrived * 100) / l.n).toFixed(2) + '%' : '—' }}</b>
          </div>
          <div v-for="v in roster" :key="v.id" class="row">
            {{ v.name }} P{{ v.kid }} <span class="pill">{{ v.checked ? '已到' : label(v) }}</span>
          </div>
          <div v-if="l.guests">
            <h2>到馆体验 · {{ l.guests }} 人</h2>
            <div
              class="row"
              v-for="a in (s.leads || []).filter(
                (a) => a.trial_lid === l.id && ['已预约', '已到馆', '已购卡', '未到场'].includes(a.stage),
              )"
            >
              T{{ a.id }} · {{ a.stage }}<button class="ghost" @click="page(6)">体验跟进</button>
            </div>
          </div>
          <div class="filter-tip" v-if="l.state === 'open' && l.starts > s.now">
            <b>小程序展示范围</b>
            <p>
              {{
                date(l.starts) >= plusDays(s.today, 7)
                  ? plusDays(date(l.starts), -6) + ' 起进入一周课表'
                  : '一周课表已展示'
              }}。{{ l.guest_open ? '新客有余位时可直接预约。' : '新客可查看，未开放直接预约。' }}
            </p>
            <p>
              {{
                l.duration === 60
                  ? '学员可在「约课」下拉更新，选择当天和「两馆」「所有等级」。只有同级学员能预约。'
                  : '90 分钟课不支持 60 分钟课卡预约。'
              }}教练仅看到自己的排课。
            </p>
          </div>
          <h2>候补队列 · {{ l.waiting }}</h2>
          <div class="row" v-for="v in s.queue.filter((q) => q.lid === l.id)">
            {{ name(v.kid) }} <b>{{ v.until_at ? '保留至 ' + hm(v.until_at) : '等待补位' }}</b>
          </div>
          <button v-if="admin && l.starts > s.now && l.state === 'open'" class="warn" @click="stop">
            停课并退回次数
          </button></template
        >
        <ScheduleForm
          v-if="panel === '新建班次'"
          :day="day"
          :state="s"
          :gym="gym"
          :busy="pending"
          :error="scheduleError"
          @edit="scheduleError = ''"
          @publish="submit"
        />
        <template v-if="panel === '学员详情'"
          ><h2>{{ name(selected) }} · P{{ selected }}</h2>
          <div v-for="c in cards(selected)" class="row">
            {{ issuedName(c) }} 至 {{ c.ends }}<b>通用 {{ c.u }} · 周内 {{ c.w }}</b>
          </div>
          <template v-if="admin">
            <h2>监护人登录</h2>
            <p>
              {{
                selectedChild?.guardian_tail
                  ? '尾号 ' +
                    selectedChild.guardian_tail +
                    (config.preview
                      ? ' · 可测试登录'
                      : selectedChild.phone_bound
                        ? ' · 已关联微信'
                        : ' · 待微信验证')
                  : '尚未登记手机号'
              }}
            </p>
            <form @submit.prevent="guardianAccess(selected)">
              <label
                >监护人手机号<input
                  type="tel"
                  v-model.trim="f.mobile"
                  required
                  maxlength="11"
                  pattern="1[3-9][0-9]{9}"
                  placeholder="请输入 11 位手机号"
              /></label>
              <button :disabled="pending">
                {{ selectedChild?.guardian_tail ? '更新手机号' : '登记手机号' }}
              </button>
              <button
                v-if="selectedChild?.guardian_tail"
                type="button"
                class="ghost"
                @click="guardianAccess(selected, true)"
              >
                解除手机号关联
              </button>
            </form>
            <button class="plain" @click="invite('student', selected)">备用方式 · 签发监护人绑定码</button>
          </template>
          <h2>预约记录</h2>
          <div
            class="row tap"
            v-for="x in s.bookings.filter((b) => b.kid === selected)"
            @click="show('班次名单', x.lid)"
          >
            {{ x.day }} 班次 #{{ x.lid }} <b>{{ label(x) }} ›</b>
          </div></template
        >
        <template v-if="panel === '工单处理'"
          ><h2>{{ ticket.kind }} · {{ ticket.kid ? name(ticket.kid) : ticket.name }}</h2>
          <p>{{ ticket.memo }}</p>
          <p v-if="ticket.days">申请 {{ ticket.days }} 天，批准后顺延并释放这段时间内的预约。</p>
          <p v-if="ticket.bid">预约 #{{ ticket.bid }}</p>
          <div v-if="ticket.kid" v-for="b in s.bookings.filter((x) => x.kid === ticket.kid)" class="row">
            #{{ b.id }}　{{ b.day }}<b>{{ label(b) }}</b>
          </div>
          <template v-if="ticket.status === '待处理' && admin">
            <textarea v-model="f.memo" placeholder="处理说明" />
            <div class="flex">
              <button class="ghost" @click="decide(false)">退回补充</button
              ><button @click="decide(true)">{{ ticket.kind === '退款' ? '转财务复核' : '确认受理' }}</button>
            </div></template
          >
          <p v-else>{{ ticket.status }} · {{ ticket.reply }}</p></template
        >
        <form
          v-if="panel === '登记咨询' || panel === '场馆设置'"
          @submit.prevent="
            submit(
              f.gym
                ? { op: 'venue', ...f, latitude: f.latitude || null, longitude: f.longitude || null }
                : { op: 'lead', ...f },
            )
          "
        >
          <template v-if="f.gym"
            ><label>详细地址<input required v-model.trim="f.address" /></label
            ><label>前台电话<input required v-model.trim="f.phone" /></label>
            <p>地址、电话和到馆说明对访客可见。填写地图坐标后支持导航。</p>
            <div class="flex">
              <label
                >纬度<input
                  type="number"
                  step="any"
                  min="-90"
                  max="90"
                  :required="!!f.longitude"
                  v-model.number="f.latitude"
              /></label>
              <label
                >经度<input
                  type="number"
                  step="any"
                  min="-180"
                  max="180"
                  :required="!!f.latitude"
                  v-model.number="f.longitude"
              /></label></div
          ></template>
          <label v-else>来源<input required v-model.trim="f.name" /></label
          ><textarea
            required
            v-model.trim="f.memo"
            :placeholder="f.gym ? '停车和接送说明' : '体验需求，不填写敏感信息'"
          /><button>保存</button>
        </form>
        <template v-if="panel === '权益流水'"
          ><div class="row" v-for="x in s.ledger">
            卡 #{{ x.cid }} · {{ x.op }} <b>通用 {{ x.du }} / 周内 {{ x.dw }}</b>
          </div></template
        >
        <template v-if="panel === '模拟时间'"
          ><p>仅本地联调，可将两馆时间向前推进至当日指定时间。</p>
          <TimeChooser v-model="time" /><button @click="submit({ op: 'clock', time })">
            同步三端
          </button></template
        >
      </section>
    </div></template
  >
</template>
