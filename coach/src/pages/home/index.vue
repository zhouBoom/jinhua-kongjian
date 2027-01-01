<script setup>
import { onHide, onPullDownRefresh, onShow } from '@dcloudio/uni-app'
import { ref, computed } from 'vue'
import {
  lessonCounts,
  useMobile,
  date,
  hm,
  ms,
  stamp,
  pic,
  slots,
  sub,
  toast,
  ask,
} from '../../../../shared/mobile'
const {
  s,
  preview,
  switchNumber,
  error,
  tab,
  day,
  dates,
  lessons,
  panel,
  memo,
  send,
  nav,
  boot,
  pull,
  foreground,
  pause,
  activity,
  bind,
  clock,
} = useMobile('coach')
onPullDownRefresh(() => pull())
onHide(pause)
onShow(() => foreground())
const unified = import.meta.env.VITE_UNIFIED === 'true'
const enterStudent = () => uni.reLaunch({ url: '/pages/home/index?family=1' })
const tabs = ['工作台', '点名', '反馈', '待办'],
  icons = ['LayoutGrid', 'ClipboardList', 'MessageSquareText', 'ListChecks']
const current = ref(null),
  bid = ref(null),
  ok = ref([]),
  observation = ref(''),
  next = ref('')
const counts = computed(() => lessonCounts(lessons.value))
const list = computed(() => lessons.value.filter((l) => date(l.starts) === day.value))
const monday = computed(() => new Date(day.value).getUTCDay() === 1)
const nextDate = computed(() =>
  dates.value.find(
    (d) => d.day > day.value && lessons.value.some((l) => date(l.starts) === d.day && l.state !== 'stopped'),
  ),
)
const today = computed(() =>
  lessons.value.filter((l) => date(l.starts) === s.value.today && l.state !== 'stopped'),
)
const lesson = computed(
  () =>
    list.value.find((x) => x.id === current.value) ||
    list.value.find((x) => x.state === 'open') ||
    list.value[0],
)
const started = computed(() => lesson.value && ms(s.value.now) >= ms(lesson.value.starts))
const ended = computed(
  () => started.value && ms(s.value.now) >= ms(lesson.value.starts) + lesson.value.duration * 60000,
)
const roster = computed(() => s.value.bookings.filter((b) => b.lid === lesson.value?.id))
const arrived = computed(() => roster.value.filter((b) => b.checked))
const visits = computed(() =>
  (s.value.visits || [])
    .filter((v) => v.trial_lid === lesson.value?.id)
    .map((v) => ({
      ...v,
      checked: v.stage === '已到馆' || v.stage === '已购卡',
    })),
)
const visitorsHere = computed(() => visits.value.filter((v) => v.checked))
const pending = computed(
  () => roster.value.length + visits.value.length - arrived.value.length - visitorsHere.value.length,
)
const open = computed(() => today.value.filter((l) => l.state === 'open'))
const feedback = computed(() => s.value.bookings.filter((x) => x.state === 'attended'))
const target = computed(() => feedback.value.find((v) => v.id === bid.value))
const forId = (id) => lessons.value.find((v) => v.id === id)
function select(l) {
  current.value = l.id
  day.value = date(l.starts)
  nav(1)
}
function swap() {
  if (!s.value.demo) return
  uni.showActionSheet({
    itemList: ['陈教练', '李教练', '马教练', '周教练', '杨教练'],
    success: (r) => {
      current.value = null
      boot(r.tapIndex + 2)
    },
  })
}
function form(t) {
  uni.hideToast()
  memo.value = ''
  panel.value = t
  ok.value = []
}
function inspect(l) {
  current.value = l.id
  form('课前点检')
}
function request() {
  if (!memo.value.trim()) return toast('请填写具体情况')
  send(
    {
      op: 'ticket',
      kind: panel.value,
      memo: (lesson.value ? '班次 #' + lesson.value.id + ' · ' : '') + memo.value,
    },
    '已提交馆长处理',
  )
}
async function settle() {
  const l = lesson.value
  const ids = arrived.value.map((b) => b.id)
  const guestIds = visitorsHere.value.map((v) => v.id)
  let no = roster.value
    .filter((b) => !b.checked)
    .map((x) => x.name)
    .concat(visits.value.filter((v) => !v.checked).map((v) => '体验 T' + v.id))
    .join('、')
  if (
    await ask(
      '核对并结课',
      '到课 ' +
        (ids.length + guestIds.length) +
        ' 人，未到 ' +
        (no || '无') +
        '。未到会员将退回次数并记异常，访客只记录出勤。确认结课？',
    )
  )
    await send({ op: 'settle', lid: l.id, ids, guestIds }, '已核销，课后可发布反馈')
}
function edit(v) {
  bid.value = v.id
  form('课堂反馈')
  ;[memo.value, observation.value, next.value] = [
    ...v.comment.split('\n').map((part) => part.replace(/\u2028/g, '\n')),
    '',
    '',
  ]
}
async function publish(flag) {
  if (!memo.value.trim() || !observation.value.trim() || !next.value.trim()) return toast('请填全三项观察')
  // Preserve field boundaries when a coach saves a multiline draft.
  const fields = [memo.value, observation.value, next.value].map((value) => value.trim())
  const text = (flag ? fields : fields.map((value) => value.replace(/\r?\n/g, '\u2028'))).join('\n')
  if (!flag || (await ask('仅发给 ' + target.value.name + ' 的家庭', text)))
    await send(
      { op: 'feedback', lid: target.value.lid, bid: bid.value, flag, memo: text },
      flag ? '已发布' : '已保存草稿',
    )
}
</script>
<template>
  <view class="screen" @touchstart="activity" @click="activity">
    <view v-if="s || error" class="line brand"
      ><view class="flex brand-name"
        ><image src="/static/mark.svg" />进化空间 <text v-if="!unified" class="sub">教练工作台</text></view
      ><view v-if="s || unified" class="flex"
        ><text v-if="preview" class="link" @click="switchNumber">切换号码</text
        ><text v-if="unified" class="link" @click="enterStudent">学员入口</text
        ><text v-if="s && s.demo" class="time tap" @click="clock">模拟 {{ hm(s.now) }}</text></view
      ></view
    >
    <view v-if="!s && !error" class="welcome-load">
      <view class="welcome-sign"><image src="/static/mark.svg" mode="aspectFit" /><view>进化空间</view></view>
      <view class="track-bar"><view></view></view>
      <view class="load-caption">正在打开教练工作台</view>
    </view>

    <view v-if="error" class="page-error" @click="boot()">{{ error }} · 重试</view>
    <view v-if="error && !error.includes('云服务已暂停')" class="button" @click="bind">输入教练绑定码</view>
    <template v-if="s">
      <template v-if="tab === 0">
        <view class="line" @click="swap"
          ><view
            ><view class="sub">{{ s.today }}</view
            ><view class="title">你好，{{ s.user.name }}</view></view
          ><view class="avatar amber">{{ s.user.name.slice(0, 1) }}</view></view
        >
        <view class="hero coachHero"
          ><image class="art" mode="aspectFit" src="/static/jump.svg" /><view class="sub">今日上课</view
          ><view
            ><text class="big">{{ today.length }}</text
            >场　<text class="big">{{ today.reduce((n, x) => n + x.n, 0) }}</text
            >人次</view
          ><view class="sub">{{ open.length }} 场待结课</view
          ><view class="button lime" @click="nav(1)"
            >进入点名册<image class="jump-icon" src="/static/ArrowUpRight.svg" aria-hidden="true" /></view
        ></view>
        <view class="flex"
          ><view v-if="lesson && lesson.state === 'open'" class="button ghost grow" @click="inspect(lesson)"
            ><image class="ic" src="/static/ClipboardCheck.svg" />课前点检</view
          ><view class="button ghost grow" @click="nav(3)"
            ><image class="ic" src="/static/ListChecks.svg" />交班待办</view
          ></view
        >
        <view class="heading line"
          >我的课表<view v-if="s.demo" class="link" @click="swap"
            >切换教练<image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true" /></view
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
        <view v-if="s.user.preview" class="tip">这里显示你在两馆的排课。下拉可同步最新班次。</view>
        <view v-if="!list.length" class="empty"
          >{{ monday ? '周一休馆' : '当天没有分配给你的班次' }}
          <view v-if="nextDate" class="link pad" style="justify-content: center" @click="day = nextDate.day"
            >查看 {{ nextDate.day.slice(5) }} 的排课 →</view
          ></view
        >
        <view v-for="x in list" :key="x.id" class="card tap" @click="select(x)"
          ><view class="flex"
            ><image class="cover" :src="pic(x)" /><view class="grow"
              ><view class="bold">{{ x.level }}班 / {{ x.topic }}</view
              ><view class="sub">{{ sub(x) }}</view></view
            ><text class="pill">{{ x.n }} / {{ x.cap }} 人</text></view
          ><view class="rule" /><view class="line"
            ><view
              ><view class="period">{{ slots(x) }}</view
              ><view class="sub">{{ x.zone }} · 已到 {{ x.arrived }} 人</view></view
            ><view class="button sm ghost">{{
              x.state === 'closed' ? '已结课' : x.state === 'stopped' ? '停课' : '看名单'
            }}</view></view
          ></view
        >
      </template>
      <template v-if="tab === 1">
        <view class="heading line"
          >课堂点名<view class="link" @click="nav(0)"
            >切换班次<image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true" /></view
        ></view>
        <template v-if="lesson"
          ><view class="card"
            ><view class="line"
              ><view
                ><view class="bold">{{ lesson.level }}班 · {{ slots(lesson) }}</view
                ><view class="sub"
                  >{{ date(lesson.starts) }} · {{ lesson.gym }} · {{ lesson.zone }}</view
                ></view
              ><text class="pill">{{
                lesson.state === 'closed'
                  ? '已结课'
                  : lesson.state === 'stopped'
                    ? '停课'
                    : lesson.checked
                      ? '已点检'
                      : '待点检'
              }}</text></view
            >
            <view class="rule" /><view class="flex"
              ><view class="metric"
                ><text class="num">{{ roster.length + visits.length }}</text
                >预约</view
              ><view class="metric"
                ><text class="num">{{ arrived.length + visitorsHere.length }}</text
                >已到</view
              ><view class="metric"
                ><text class="num">{{ pending }}</text
                >{{ lesson.state === 'closed' ? '未到' : '待核' }}</view
              ></view
            ></view
          >

          <template v-if="lesson.state !== 'stopped'"
            ><view class="heading line"
              >学员名单
              <view v-if="lesson.state === 'open'" class="link" @click="inspect(lesson)"
                >本班点检<image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true" /></view
            ></view>
            <view class="card"
              ><view v-for="v in roster" :key="v.id" class="item"
                ><view class="avatar">{{ v.name.slice(-1) }}</view
                ><view class="grow bold"
                  >{{ v.name }}<view class="sub">P{{ v.kid }} · {{ v.age }} 岁</view></view
                >
                <text v-if="lesson.state === 'open' && !started" class="pill">待开课</text>
                <view
                  v-else-if="lesson.state === 'open'"
                  class="button sm"
                  :class="{ ghost: v.checked }"
                  @click="
                    send(
                      { op: 'check', bid: v.id, lid: v.lid, flag: !v.checked },
                      v.checked ? '已撤销' : '签到成功',
                    )
                  "
                  ><image v-if="v.checked" class="tick-icon" src="/static/Check.svg" aria-hidden="true" />{{
                    v.checked ? '已到' : '签到'
                  }}</view
                >
                <view v-else-if="v.checked" class="link" @click="edit(v)"
                  >{{ v.published ? '查看反馈' : '写反馈'
                  }}<image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true" /></view
                ><text v-else class="pill amber">未到</text></view
              >
              <view v-if="!roster.length" class="empty">暂无正式预约</view></view
            >
            <template v-if="visits.length">
              <view class="heading">到馆体验 · {{ visits.length }} 人</view>
              <view class="card">
                <view class="sub">核对家长出示的预约编号，体验签到不扣会员课次。</view>
                <view class="item" v-for="v in visits" :key="v.id">
                  <view class="grow bold">体验 T{{ v.id }}</view>
                  <text v-if="!started" class="pill">待开课</text>
                  <text v-else-if="lesson.state === 'closed' || v.stage === '已购卡'" class="pill">{{
                    v.checked ? '已到' : '未到'
                  }}</text>
                  <view
                    v-else
                    class="button sm"
                    :class="{ ghost: v.checked }"
                    @click="
                      send(
                        { op: 'guestCheck', lid: lesson.id, tid: v.id, flag: !v.checked },
                        v.checked ? '已撤销' : '体验签到成功',
                      )
                    "
                    ><image v-if="v.checked" class="tick-icon" src="/static/Check.svg" aria-hidden="true" />{{
                      v.checked ? '已到' : '签到'
                    }}</view
                  >
                </view>
              </view>
            </template>
            <view v-if="lesson.state === 'open'"
              ><view v-if="s.demo && date(lesson.starts) === s.today && !ended" class="tip" @click="clock"
                >本地联调 · 点击调至开课时间签到，下课时间结课</view
              ><view v-if="ended" class="button" @click="settle"
                >核对并结课<image class="next-icon" src="/static/ArrowRight.svg" aria-hidden="true"
              /></view>
              <view v-else class="tip"
                >{{ started ? '下课后可核对并结课' : '开课后可签到' }} · {{ slots(lesson) }}</view
              ></view
            ><view v-else class="button ghost" @click="form('出勤更正')">申请出勤更正</view></template
          > </template
        ><view v-else class="empty">请先选择班次</view></template
      >
      <template v-if="tab === 2"
        ><view class="heading">课堂反馈</view
        ><view v-for="v in feedback" :key="v.id" class="card line tap" @click="edit(v)"
          ><view
            ><view class="bold">{{ v.name }} · {{ forId(v.lid).topic }}</view
            ><view class="sub">{{ stamp(forId(v.lid).starts) }} · {{ forId(v.lid).gym }}</view></view
          ><view class="link"
            >{{ v.published ? '已发布' : v.comment ? '编辑草稿' : '写反馈'
            }}<image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true" /></view></view
        ><view v-if="!feedback.length" class="empty">结课后可为实际到课的孩子写反馈</view
        ><view class="button ghost" @click="form('分级')">提交分级建议</view></template
      >
      <template v-if="tab === 3"
        ><view class="heading">交班待办</view>
        <view class="card"
          ><view v-for="t in ['报修', '代班', '出勤更正', '分级']" :key="t" class="item" @click="form(t)"
            >{{ t }}申请<image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true" /></view
        ></view>
        <view class="heading">今日待结课</view
        ><view v-if="!open.length" class="empty compact">今日没有待结课的班次</view
        ><view v-for="x in open" :key="x.id" class="card line"
          >{{ hm(x.starts) }} · {{ x.level }}班<view class="link" @click="select(x)"
            >看名单<image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true" /></view
        ></view>
        <view class="heading">我提交的事项</view
        ><view v-if="!s.tickets.length" class="empty compact">暂无提交记录</view
        ><view v-for="t in s.tickets" :key="t.id" class="card"
          >{{ t.kind }} · {{ t.status }}<view>{{ t.memo }}</view
          ><view class="sub">{{ t.reply }}</view></view
        ></template
      >
      <view class="tabs"
        ><view v-for="(t, i) in tabs" :key="t" :class="{ active: tab === i }" @click="nav(i)"
          ><image class="ic" :src="'/static/' + icons[i] + '.svg'" />{{ t }}</view
        ></view
      >
      <view v-if="panel" class="mask" @click="panel = ''"
        ><view class="sheet" @click.stop
          ><view class="line title"
            >{{ panel
            }}<view class="close tap" aria-label="关闭" @click="panel = ''"
              ><image class="ic" src="/static/X.svg" aria-hidden="true" /></view
          ></view>
          <template v-if="panel === '课前点检'"
            ><view class="tip">{{ stamp(lesson.starts) }} · {{ lesson.zone }}，逐项核对馆内清单</view
            ><checkbox-group @change="ok = $event.detail.value"
              ><label v-for="t in ['区域状态', '器材状态', '上班交接']" :key="t" class="item"
                >{{ t }}<checkbox :value="t" color="#007560" /></label></checkbox-group
            ><view
              class="button"
              @click="ok.length === 3 ? send({ op: 'inspect', lid: lesson.id }) : toast('请完成各项核查')"
              >完成点检</view
            ><view class="button warn" @click="form('报修')">异常报修</view></template
          >
          <template v-else-if="panel === '课堂反馈'"
            ><view class="tip">{{ target.name }} · {{ forId(target.lid).topic }}</view>
            <view v-if="target.published" class="note">{{ target.comment }}</view><template v-else>
              <textarea v-model="memo" maxlength="90" placeholder="这次完成了什么" /><textarea
                v-model="observation"
                maxlength="90"
                placeholder="观察到的具体表现"
              /><input v-model="next" maxlength="80" placeholder="下次目标" /><view class="flex"
                ><view class="button ghost grow" @click="publish(false)">存草稿</view
                ><view class="button grow" @click="publish(true)">预览并发布</view></view
              ></template
            ></template
          >
          <template v-else
            ><view v-if="lesson" class="tip">关联班次 #{{ lesson.id }} · {{ stamp(lesson.starts) }}</view
            ><textarea v-model="memo" maxlength="220" placeholder="填写具体情况和处理建议" /><view
              class="button"
              @click="request"
              >提交申请</view
            ></template
          >
        </view></view
      >
    </template>
  </view>
</template>
