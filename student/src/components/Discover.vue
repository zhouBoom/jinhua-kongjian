<script setup>
import { computed, ref, watch } from 'vue'
import { lessonCounts, date, stamp, slots, toast, ask } from '../../../shared/mobile'
const props = defineProps({
  info: Object,
  phone: Boolean,
  preview: Boolean,
  canEnroll: Boolean,
  ready: Boolean,
  staff: Boolean,
  waiting: Boolean,
  problem: String,
})
const emit = defineEmits(['manual', 'order', 'bind', 'quick', 'coach', 'save'])
const pane = ref(''),
  gym = ref('新馆'),
  pick = ref(null),
  mobile = ref(''),
  permit = ref(false),
  pref = ref('时间灵活'),
  day = ref(''),
  focus = ref('')
const actions = [
  ['一周课表', 'CalendarDays'],
  ['课程卡', 'WalletCards'],
  ['到馆指引', 'MapPin'],
  ['我的', 'UserRound'],
]
const labels = ['周二至周五', '周末上午', '周末下午', '时间灵活']
const counts = computed(() => lessonCounts(props.info.lessons))
const days = computed(() =>
  Array.from({ length: 7 }, (_, i) => {
    const ms = Date.parse(props.info.today) + i * 86400000
    return { key: date(ms), n: date(ms).slice(-2), w: i ? '日一二三四五六'[new Date(ms).getUTCDay()] : '今' }
  }),
)
const monday = computed(() => new Date(day.value).getUTCDay() === 1)
const nextLesson = computed(() => props.info.lessons.find((l) => date(l.starts) > day.value))
function showNext() {
  if (nextLesson.value) day.value = date(nextLesson.value.starts)
  else open('一周课表')
}
const list = computed(() => props.info.lessons.filter((x) => date(x.starts) === day.value))
const firsts = computed(() =>
  props.info.lessons.filter((x) => x.gym === gym.value && x.available > 0 && x.guest_open),
)
const visit = computed(() => props.info.visit)
const venue = computed(() => props.info.venues.find((v) => v.id === gym.value))
const products = computed(() => props.info.products.filter((x) => x.id !== 'season').slice(0, 2))
const selectedPass = computed(
  () => props.info.products.find((v) => v.id === focus.value) || products.value[0] || props.info.products[0],
)
function order(grant) {
  const product = selectedPass.value
  if (!product || props.waiting) return
  if (grant && !grant.detail?.cloudID && !grant.detail?.code) return toast('已取消授权')
  pane.value = ''
  emit('order', product, grant)
}
const hasSlots = computed(() => props.info.lessons.some((x) => x.guest_open && x.available))
const planName = computed(() =>
  visit.value ? (visit.value.trial_lid ? '我的预约' : '我的意向') : hasSlots.value ? '预约体验' : '登记体验',
)
watch(
  () => props.info.today,
  (d) => {
    if (!day.value || day.value < d) day.value = d
  },
  { immediate: true },
)
watch(visit, (n, o) => {
  if (n?.id !== o?.id) {
    mobile.value = ''
    permit.value = false
    pane.value = n ? '我的体验' : ''
  }
})
watch(firsts, (slots) => {
  if (pick.value && !slots.some((l) => l.id === pick.value.id)) pick.value = null
})
function open(name, card = '') {
  if (props.waiting) return
  focus.value = card
  pane.value = name
}
function selectGym(id, show = false) {
  gym.value = id
  pick.value = null
  if (show) open('到馆指引')
}
function book(l) {
  if (props.waiting) return
  if (visit.value) return open('我的体验')
  pick.value = l || null
  if (l) gym.value = l.gym
  else if (!firsts.value.length && hasSlots.value)
    gym.value = props.info.lessons.find((x) => x.guest_open && x.available).gym
  permit.value = false
  open('到馆体验')
}
function submit() {
  if (props.waiting) return
  if (!/^1[3-9]\d{9}$/.test(mobile.value)) return toast('请输入 11 位家长手机号')
  if (!permit.value) return toast('请先确认联系方式用途')
  emit('save', {
    gym: gym.value,
    mobile: mobile.value,
    consent: true,
    ...(pick.value ? { lid: pick.value.id } : { preference: pref.value }),
  })
}
async function withdraw() {
  const item = visit.value
  if (
    item &&
    !props.waiting &&
    (await ask(
      '取消本次体验',
      item.trial_lid ? '取消后名额将释放，确定取消吗？' : '取消后场馆将停止跟进，确定取消吗？',
    ))
  )
    emit('save', { cancel: item.id })
}
function location(v) {
  const copy = () => (v.address ? uni.setClipboardData({ data: v.address }) : toast('场馆尚未填写地址'))
  if (v.latitude == null || v.longitude == null) return copy()
  uni.openLocation({
    latitude: v.latitude,
    longitude: v.longitude,
    address: v.address,
    name: '进化空间 · ' + v.id,
    fail: copy,
  })
}
function dial(v) {
  uni.makePhoneCall({ phoneNumber: v.phone, fail: () => toast('暂未拨出') })
}
</script>
<template>
  <view class="discover">
    <view class="opening">
      <image class="poster" src="/static/parkour-cover.jpg" mode="scaleToFill" />
      <view class="promo">
        <view class="caps">PINGLIANG · 平凉</view>
        <view class="impact">少儿跑酷<view>初体验</view></view>
        <view class="start" @click="book()"
          >{{ planName }}<image class="jump-icon" src="/static/ArrowUpRight.svg" aria-hidden="true"
        /></view>
      </view>
    </view>
    <view class="d-body">
      <view class="dock">
        <view v-for="(act, i) in actions" :key="act[0]" class="dock-btn" @click="open(act[0])">
          <view :class="'dock-icon d' + i"><image :src="'/static/' + act[1] + '.svg'" /></view>{{ act[0] }}
        </view>
      </view>
      <view v-if="visit" class="receipt" @click="open('我的体验')"
        ><text>{{ visit.stage === '咨询' ? '体验意向已登记' : visit.stage }} · {{ visit.memo }}</text
        ><image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true"
      /></view>
      <view class="d-title"
        ><text>选一张课程卡</text
        ><view @click="open('课程卡')"
          >全部卡种<image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true" /></view
      ></view>
      <view class="passes" v-if="products.length">
        <view
          v-for="(p, i) in products"
          :key="p.id"
          class="pass"
          :class="{ sun: i === 1 }"
          @click="open('课程卡', p.id)"
        >
          <view class="pass-mark"></view
          ><view class="pass-head"
            >{{ p.name }}<image class="jump-icon" src="/static/ArrowUpRight.svg" aria-hidden="true"
          /></view>
          <view class="price"
            >¥<text>{{ p.price / 100 }}</text></view
          >
          <view class="pass-sub">{{ p.u + p.w }} 节课 · {{ p.days }} 天有效</view>
        </view>
      </view>
      <view v-else class="muted">暂未上架课程卡</view>
      <view class="d-title"><text>一周课表</text><view>下拉更新</view></view>
      <view class="dates">
        <view v-for="v in days" :key="v.key" :class="{ on: v.key === day }" @click="day = v.key"
          >{{ v.w }}<text>{{ v.n }}</text
          ><text class="day-count">{{ counts[v.key] ? counts[v.key] + '节' : '—' }}</text></view
        >
      </view>
      <view v-if="!list.length" class="vacant" @click="showNext">
        <view
          ><view class="strong">{{
            monday ? '周一休馆' : day === info.today ? '今天暂无未开课班次' : '当天暂无开放班次'
          }}</view>
          <view class="muted">{{
            nextLesson
              ? '下一节 ' + stamp(nextLesson.starts)
              : info.lessons.length
                ? '看看其他日期'
                : '可先登记体验意向'
          }}</view></view
        >
        <view class="quiet-link"
          >{{ nextLesson ? '去看看' : info.lessons.length ? '全部班次' : '了解安排'
          }}<image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true"
        /></view>
      </view>
      <view
        v-for="l in list"
        :key="l.id"
        class="session"
        @click="l.guest_open && l.available ? book(l) : open('一周课表')"
      >
        <view
          ><view class="strong">{{ slots(l) }} · {{ l.level }}班</view
          ><view class="muted"
            >{{ l.gym }} · 余 {{ l.available }} 席{{ !l.guest_open ? ' · 未开放新客预约' : '' }}</view
          ></view
        >
        <view class="quiet-link"
          >{{ !l.available ? '已满' : l.guest_open ? '预约体验' : '会员课'
          }}<image
            v-if="l.guest_open && l.available"
            class="chevron"
            src="/static/ChevronRight.svg"
            aria-hidden="true"
        /></view>
      </view>
      <view class="d-title"
        ><text>到馆指引</text
        ><view @click="open('到馆指引')"
          >查看详情<image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true" /></view
      ></view>
      <view class="sites">
        <view v-for="v in info.venues" :key="v.id" @click="selectGym(v.id, true)"
          ><image src="/static/MapPin.svg" />平凉 · {{ v.id }}
          <image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true"
        /></view>
      </view>
    </view>
    <view class="bottom">
      <view v-if="canEnroll" class="trial" @click="emit('order')">添加孩子并选卡</view>
      <view v-else-if="preview && !ready && !staff" class="trial" @click="emit('manual')"
        >手机号登录<image class="next-icon" src="/static/ArrowRight.svg" aria-hidden="true"
      /></view>
      <button
        v-else-if="phone && !ready && !staff"
        class="trial instant"
        open-type="getPhoneNumber"
        @getphonenumber="emit('quick', $event)"
      >
        微信手机号一键登录
      </button>
      <view v-else-if="staff" class="entry-link" @click="emit('coach')">教练工作台</view>
      <view v-else class="entry-link" @click="open('我的')">{{ ready ? '我的学员账号' : '登录帮助' }}</view>
      <view
        :class="canEnroll || ((preview || phone) && !ready && !staff) ? 'entry-link' : 'trial'"
        @click="book()"
        >{{ visit ? planName : hasSlots ? '预约体验课' : '登记体验意向'
        }}<image class="next-icon" src="/static/ArrowRight.svg" aria-hidden="true"
      /></view>
    </view>
    <view v-if="pane" class="mask" @click="!waiting && (pane = '')">
      <view class="sheet" :class="{ 'pass-sheet': pane === '课程卡' }" @click.stop="">
        <view class="sheet-head"
          ><view class="strong">{{ pane }}</view
          ><view class="close" @click="!waiting && (pane = '')" aria-label="关闭"
            ><image class="ic" src="/static/X.svg" aria-hidden="true" /></view
        ></view>
        <template v-if="pane === '课程卡'">
          <scroll-view scroll-y class="pass-scroll" :class="{ 'one-pass': info.products.length <= 1 }">
            <view
              v-for="v in info.products"
              :key="v.id"
              class="detail"
              :class="{ chosen: v.id === selectedPass?.id }"
              @click="focus = v.id"
            >
              <view class="spread strong"
                >{{ v.name
                }}<text>{{ v.id === selectedPass?.id ? '已选 · ' : '' }}¥{{ v.price / 100 }}</text></view
              >
              <view
                >{{ v.id === 'season' ? '限月卡续费 · 3 个月' : v.days + ' 天' }} · {{ v.u }} 次通用{{
                  v.w ? ' + ' + v.w + ' 次周内' : ''
                }}</view
              >
              <view class="muted">{{
                v.id === 'week'
                  ? '仅限首购，可约周卡体验班，支持先买卡再约课'
                  : '用满约 ¥' + (v.price / 100 / (v.u + v.w)).toFixed(2) + ' / 节'
              }}</view>
            </view>
            <view class="muted" v-if="!info.products.length">暂未上架课程卡</view>
            <view class="muted">通用次数可约两馆指定的 60 分钟课程。周内次数限新馆周二至周五指定班。</view>
          </scroll-view>
          <view class="pass-actions">
            <template v-if="selectedPass">
              <view v-if="canEnroll && selectedPass.id === 'season'" class="muted"
                >季卡仅限月卡老学员续费，请选择其他卡种。</view
              >
              <view v-else-if="canEnroll || preview" class="trial order-pass" @click="order()"
                >{{ canEnroll ? '确认选购' : '登录并选购' }} · ¥{{ selectedPass.price / 100 }}</view
              >
              <button
                v-else-if="phone"
                class="trial instant order-pass"
                open-type="getPhoneNumber"
                @getphonenumber="order"
              >
                微信登录并选购
              </button>
              <view v-else class="muted">当前无法在线开卡，请联系场馆。</view>
            </template>
            <view class="more-trial" @click="book()">{{ visit ? planName : '先了解体验课' }}</view>
          </view>
        </template>
        <template v-if="pane === '一周课表'">
          <view class="muted">周一休馆 · 仅标有「预约体验」的班次可直接留位。</view>
          <view v-for="l in info.lessons" :key="l.id" class="session">
            <view
              ><view class="strong">{{ stamp(l.starts) }} · {{ l.gym }}</view
              ><view class="muted"
                >{{ l.level }}班 · {{ l.duration }} 分钟 · 余 {{ l.available }} 席</view
              ></view
            >
            <view v-if="l.available && l.guest_open" class="quiet-link" @click="book(l)"
              >预约体验<image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true" /></view
            ><text v-else>{{ l.available ? '会员课' : '已满' }}</text>
          </view>
          <view v-if="!info.lessons.length" class="detail"
            >未来 7 天暂无开放班次。可以先选场馆和方便到馆的时间。</view
          >
          <view v-if="!hasSlots" class="trial" @click="book()">{{ planName }}</view>
        </template>
        <template v-if="pane === '我的'">
          <view v-if="staff" class="trial" @click="emit('coach')">进入教练工作台</view>
          <view class="detail">
            <view class="strong">{{ ready ? '学员账号已登录' : staff ? '学员端' : '登录进化空间' }}</view>
            {{
              preview
                ? '新家长可直接登录、添加孩子并选购课程卡。教练使用馆方登记的本人号码。'
                : ready
                  ? '登录后可添加孩子并直接选购课程卡，也可以先体验。'
                  : '已登记的教练自动进入工作台，其他用户进入学员端。家长用馆内登记的手机号即可查看孩子的课卡。'
            }}
          </view>
          <view v-if="visit" class="session" @click="open('我的体验')"
            >查看我的体验<image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true"
          /></view>
          <view v-if="preview" class="trial" @click="emit('manual')">{{
            ready || staff ? '切换手机号' : '手机号登录'
          }}</view>
          <button
            v-else-if="phone && !staff"
            class="trial instant"
            open-type="getPhoneNumber"
            @getphonenumber="emit('quick', $event)"
          >
            {{ ready ? '重新匹配微信手机号' : '微信手机号一键登录' }}
          </button>
          <view v-else-if="!staff" class="muted">手机号验证暂不可用，可继续浏览或使用备用码。</view>
          <view class="backup" @click="emit('bind')"
            >备用方式 · 输入绑定码<image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true"
          /></view>
        </template>
        <template v-if="pane === '到馆指引' || pane === '到馆体验'">
          <view class="segments"
            ><view
              v-for="v in info.venues"
              :key="v.id"
              :class="{ on: gym === v.id }"
              @click="selectGym(v.id)"
              >{{ v.id }}</view
            ></view
          >
        </template>
        <template v-if="pane === '到馆指引' && venue">
          <view class="detail"
            ><view class="strong">进化空间 · {{ venue.id }}</view
            ><view>{{ venue.address || '详细地址待场馆更新' }}</view
            ><view class="muted">{{ venue.guide || '周一休馆，其他日期请按课表到馆。' }}</view></view
          >
          <view v-if="venue.phone" class="session" @click="dial(venue)"
            >{{ venue.phone }}
            <view class="quiet-link"
              >拨打前台电话<image class="chevron" src="/static/ChevronRight.svg" aria-hidden="true" /></view
          ></view>
          <view v-if="venue.address" class="trial" @click="location(venue)">{{
            venue.latitude != null && venue.longitude != null ? '地图导航' : '复制地址'
          }}</view>
          <view v-else class="trial" @click="book()">{{ planName }}</view>
        </template>
        <template v-if="pane === '到馆体验'">
          <view class="label">{{ firsts.length ? '选择体验班次' : '选择方便到馆的时间' }}</view>
          <view
            v-for="l in firsts"
            :key="l.id"
            class="pick"
            :class="{ chosen: pick && pick.id === l.id }"
            @click="pick = l"
            >{{ stamp(l.starts) }} · {{ l.level }}班 <text>余 {{ l.available }} 席</text></view
          >
          <view v-if="firsts.length" class="pick" :class="{ chosen: !pick }" @click="pick = null"
            >其他时间 · 仅登记意向</view
          >
          <view v-if="!pick" class="segments"
            ><view v-for="v in labels" :key="v" :class="{ on: pref === v }" @click="pref = v">{{
              v
            }}</view></view
          >
          <view class="muted">{{
            pick
              ? '本次预留 1 个体验名额，费用请向场馆确认。'
              : '只登记意向，不占用课位，具体时间和费用由场馆联系确认。'
          }}</view>
          <view class="label">家长联系电话</view>
          <input v-model="mobile" type="number" maxlength="11" placeholder="请输入 11 位手机号" />
          <view class="consent" @click="permit = !permit"
            ><view class="consent-box" :class="{ on: permit }"
              ><image v-if="permit" class="tick-icon" src="/static/Check.svg" aria-hidden="true" /></view
            >同意场馆使用此号码联系我安排本次体验</view
          >
          <view class="muted">当前为测试环境，请使用虚构号码。</view>
          <view v-if="problem" class="problem">{{ problem }}</view>
          <view class="trial" @click="submit">{{
            waiting ? '提交中…' : pick ? '确认预约' : '提交体验意向'
          }}</view>
        </template>
        <template v-if="pane === '我的体验' && visit">
          <view class="detail"
            ><view class="strong"
              >{{ visit.stage === '咨询' ? '意向已登记，等待场馆联系' : visit.stage }} · T{{ visit.id }}</view
            >{{ visit.memo
            }}<view class="muted">{{
              visit.trial_lid ? '已预留 1 个名额，请到馆出示编号。' : '此记录不占用线上课位。'
            }}</view></view
          >
          <view
            v-if="products.length && (preview || phone || canEnroll)"
            class="trial"
            @click="open('课程卡')"
            >继续选购课程卡</view
          >
          <view class="cancel" @click="pane = ''">完成</view>
          <view v-if="visit.cancellable" class="cancel" @click="withdraw">{{
            visit.trial_lid ? '取消预约' : '撤回登记'
          }}</view>
        </template>
      </view>
    </view>
  </view>
</template>
<style scoped src="./discover.css"></style>
