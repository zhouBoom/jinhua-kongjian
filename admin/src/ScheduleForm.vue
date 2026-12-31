<script setup>
import { reactive, computed, watch } from 'vue'
import DateChooser from './DateChooser.vue'
import TimeChooser from './TimeChooser.vue'
import {
  capacity,
  weekday,
  plusDays,
  weekName,
  timeError,
  classErrors,
  conflict,
  chinaTime,
  startsAt,
  timePattern,
} from '../server/schedule.mjs'
const props = defineProps({ state: Object, day: String, gym: String, busy: Boolean, error: String })
const emit = defineEmits(['publish', 'edit'])
const f = reactive({
  gym: props.gym === '老馆' ? '老馆' : '新馆',
  coach: props.state.staff[0]?.id,
  level: '基础',
  start: props.day < props.state.today ? props.state.today : props.day,
  time: '',
  duration: 60,
  cap: 6,
  memo: '路线记忆',
  flag: true,
  guest: false,
})
const limit = computed(() => capacity(f.gym, f.level))
function preset(day) {
  return [0, 6].includes(weekday(day))
    ? ['09:30', '10:50', '14:30', '16:00', '17:30']
    : ['17:30', '18:40', '16:20', '20:00']
}
function issue(start, time) {
  const a = { ...f, start, time }
  return timeError(a, props.state.now) || conflict(a, props.state.lessons)
}
const options = computed(() =>
  preset(f.start)
    .sort()
    .map((time) => ({ time, reason: issue(f.start, time) })),
)
function findSlot() {
  for (let i = 0; i < 8; i++) {
    const start = plusDays(f.start, i)
    if (start > plusDays(props.state.today, 59)) break
    if (weekday(start) === 1) continue
    const time = preset(start).find((t) => !issue(start, t))
    if (time) return { start, time }
  }
}
const suggested = computed(findSlot)
const errors = computed(() => {
  const messages = classErrors(f, props.state.now)
  if (!timeError(f, props.state.now)) {
    const busy = conflict(f, props.state.lessons)
    if (busy) messages.push(busy)
  }
  return messages
})
const end = computed(() => (timePattern.test(f.time) ? chinaTime(startsAt(f) + f.duration * 60000) : '—'))
f.cap = limit.value
const initial = findSlot()
if (initial && initial.start === f.start) f.time = initial.time
else f.time = '17:30'
watch(limit, (n, old) => {
  f.cap = f.cap === old ? n : Math.min(n, f.cap)
})
watch(
  () => f.gym,
  () => {
    if (f.gym === '新馆') f.duration = 60
  },
)
watch(
  () => f.duration,
  () => {
    if (f.duration === 90) {
      f.guest = false
      f.flag = false
    }
  },
)
watch(f, () => emit('edit'))
function publish() {
  if (!props.busy && !errors.value.length) emit('publish', { op: 'schedule', ...f, memo: f.memo.trim() })
}
</script>
<template>
  <form novalidate @submit.prevent="publish">
    <div class="line"><b>上课日期</b><span>周一休馆 · 北京时间</span></div>
    <DateChooser v-model="f.start" :today="state.today" booking />
    <small v-if="day < state.today && f.start === state.today">原日期已过，已选今天，请确认上课日期。</small>
    <div class="pair">
      <label
        >场馆<select v-model="f.gym">
          <option>新馆</option>
          <option>老馆</option>
        </select></label
      >
      <label
        >教练<select v-model="f.coach">
          <option v-for="x in state.staff" :key="x.id" :value="x.id">{{ x.name }}</option>
        </select></label
      >
      <label
        >班型<select v-model="f.level">
          <option>基础</option>
          <option>启蒙</option>
          <option>进阶</option>
        </select></label
      >
      <label>课程主题<input v-model="f.memo" maxlength="300" placeholder="填写训练主题" /></label>
    </div>
    <div class="line"><b>开课时间</b><span>08:00–20:00 · 可直接输入 1730</span></div>
    <TimeChooser v-model="f.time" :options="options"
      ><strong>{{ end }} 下课</strong></TimeChooser
    >
    <small v-if="options.some((o) => o.reason)">划线时段不可用，点选可查看原因。</small>
    <div class="pair">
      <div>
        <div class="line"><b>时长</b></div>
        <div class="step">
          <button
            v-for="m in [60, 90]"
            :key="m"
            type="button"
            :disabled="m === 90 && f.gym === '新馆'"
            :class="{ ghost: m !== f.duration }"
            @click="f.duration = m"
          >
            {{ m }} 分钟
          </button>
        </div>
      </div>
      <div>
        <div class="line">
          <b>人数</b><span>最多 {{ limit }} 人</span>
        </div>
        <div class="step">
          <button type="button" class="ghost" aria-label="减少人数" :disabled="f.cap <= 1" @click="f.cap--">
            −
          </button>
          <input aria-label="班次人数" v-model.number="f.cap" type="number" min="1" :max="limit" />
          <button
            type="button"
            class="ghost"
            aria-label="增加人数"
            :disabled="f.cap >= limit"
            @click="f.cap++"
          >
            ＋
          </button>
        </div>
      </div>
    </div>
    <div v-if="f.duration === 60" class="checks">
      <label><input type="checkbox" v-model="f.flag" />开放周卡体验</label>
      <label><input type="checkbox" v-model="f.guest" />允许新客直接预约体验（占用名额）</label>
    </div>
    <small>{{ f.gym === '新馆' ? '新馆仅排 60 分钟。' : '' }}同馆转场 10 分钟，跨馆 30 分钟。</small>
    <div class="foot">
      <div v-if="errors.length || error" role="alert">
        <div v-for="e in errors" :key="e">{{ e }}</div>
        {{ error }}
        <button
          v-if="suggested && issue(f.start, f.time)"
          type="button"
          class="plain"
          @click="Object.assign(f, suggested)"
        >
          改为 {{ suggested.start.slice(5) }} {{ weekName(suggested.start) }} {{ suggested.time }} →
        </button>
      </div>
      <div v-else class="summary">
        {{ f.start.slice(5) }} {{ weekName(f.start) }}　{{ f.time }}–{{ end }}　{{ f.gym }} · {{ f.level }}班
        · {{ f.cap }} 人
      </div>
      <small v-if="f.start >= plusDays(state.today, 7)"
        >本班次 {{ plusDays(f.start, -6) }} 起进入小程序一周课表</small
      >
      <button class="submit" :disabled="busy || !!errors.length">
        {{ busy ? '正在发布…' : '检查冲突并发布' }}
      </button>
    </div>
  </form>
</template>
<style scoped>
form {
  font-size: 14px;
}
.line,
.step {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 5px;
}
.line {
  margin: 14px 0 6px;
}
.line span,
small {
  font-size: 12px;
  color: #607770;
}
.pair {
  display: grid;
  grid-template-columns: 1fr 1.22fr;
  gap: 0 14px;
}
label {
  margin: 12px 0 0;
  font-weight: 600;
}
label select,
label input:not([type='checkbox']) {
  margin: 5px 0 0;
  font-weight: 400;
  height: 40px;
  padding: 8px;
  font-size: 14px;
}
strong {
  margin-left: auto;
  color: #0a6b5c;
  font-size: 14px;
}
.step button {
  padding: 10px 4px;
  flex: 1;
}
.step input {
  width: 40%;
  padding: 8px 3px;
  text-align: center;
  appearance: textfield;
}
.step input::-webkit-inner-spin-button {
  appearance: none;
}
.checks {
  margin: 16px 0 10px;
}
.checks label {
  display: flex;
  align-items: center;
  gap: 7px;
  font-weight: 400;
}
input[type='checkbox'] {
  margin: 0;
  accent-color: #007762;
  height: 17px;
  width: 17px;
}
button:disabled {
  opacity: 0.45;
  cursor: default;
}
.foot {
  position: sticky;
  bottom: -30px;
  background: white;
  border-top: 1px solid #e1ede9;
  padding: 12px 0 18px;
  margin: 14px 0 -24px;
}
.summary {
  font-size: 13px;
  color: #075c50;
  text-align: center;
}
[role='alert'] {
  padding: 10px;
  background: #fff1e6;
  color: #944212;
  line-height: 1.6;
  border-radius: 10px;
  font-size: 13px;
}
.submit {
  width: 100%;
  padding: 13px;
  margin-top: 9px;
  font-size: 15px;
}
@media (max-width: 450px) {
  .pair {
    gap: 0 8px;
  }
  .step button {
    font-size: 12px;
  }
  .summary {
    font-size: 12px;
  }
  .foot {
    bottom: -16px;
    margin-bottom: -12px;
  }
}
</style>
