<script setup>
import { computed, ref, onMounted, onUnmounted } from 'vue'
import { plusDays, weekday, weekName } from '../server/schedule.mjs'
const value = defineModel({ type: String, required: true })
const props = defineProps({ today: String, booking: Boolean })
const shown = ref(false),
  root = ref(),
  month = ref('')
const first = computed(() => plusDays(month.value, -((weekday(month.value) + 6) % 7)))
const days = computed(() => Array.from({ length: 42 }, (_, i) => plusDays(first.value, i)))
const minimum = computed(() => plusDays(props.today, props.booking ? 0 : -89))
const maximum = computed(() => plusDays(props.today, 59))
const disabled = (d) => d < minimum.value || d > maximum.value || (props.booking && weekday(d) === 1)
function jump(n) {
  let d = plusDays(value.value, n)
  if (props.booking && weekday(d) === 1) d = plusDays(d, n)
  return d
}
function pick(d) {
  if (!disabled(d)) {
    value.value = d
    shown.value = false
  }
}
function toggle() {
  month.value = value.value.slice(0, 7) + '-01'
  shown.value = !shown.value
}
function adjacent(n) {
  return plusDays(month.value, n > 0 ? 31 : -1).slice(0, 7) + '-01'
}
function outside(e) {
  if (!root.value.contains(e.target)) shown.value = false
}
onMounted(() => document.addEventListener('pointerdown', outside))
onUnmounted(() => document.removeEventListener('pointerdown', outside))
</script>
<template>
  <div
    ref="root"
    class="picker"
    :class="{ inline: booking }"
    @keydown.esc.stop="shown = false"
    @focusout="
      (e) => {
        if (e.relatedTarget && !root.contains(e.relatedTarget)) shown = false
      }
    "
  >
    <div class="controls">
      <button
        type="button"
        class="ghost"
        aria-label="前一天"
        :disabled="disabled(jump(-1))"
        @click="pick(jump(-1))"
      >
        ‹
      </button>
      <button type="button" class="ghost current" :aria-expanded="shown" @click="toggle">
        {{ value }}　{{ weekName(value) }} ▾
      </button>
      <button
        type="button"
        class="ghost"
        aria-label="后一天"
        :disabled="disabled(jump(1))"
        @click="pick(jump(1))"
      >
        ›
      </button>
      <button type="button" class="plain" :disabled="disabled(today)" @click="pick(today)">今天</button>
    </div>
    <div v-if="shown" class="calendar">
      <div class="month">
        <button
          type="button"
          class="ghost"
          aria-label="上个月"
          :disabled="adjacent(-1).slice(0, 7) < minimum.slice(0, 7)"
          @click="month = adjacent(-1)"
        >
          ‹
        </button>
        <b>{{ month.slice(0, 4) }} 年 {{ Number(month.slice(5, 7)) }} 月</b>
        <button
          type="button"
          class="ghost"
          aria-label="下个月"
          :disabled="adjacent(1) > maximum"
          @click="month = adjacent(1)"
        >
          ›
        </button>
      </div>
      <div class="grid">
        <span v-for="w in '一二三四五六日'" :key="w">{{ w }}</span>
        <button
          v-for="d in days"
          :key="d"
          type="button"
          :aria-label="d"
          :aria-pressed="d === value"
          :class="{ other: d.slice(0, 7) !== month.slice(0, 7), today: d === today, plain: d !== value }"
          :disabled="disabled(d)"
          @click="pick(d)"
        >
          {{ Number(d.slice(-2)) }}
        </button>
      </div>
      <small v-if="booking">周一休馆，最晚可排至 {{ maximum }}</small>
    </div>
  </div>
</template>
<style scoped>
.picker {
  position: relative;
  max-width: 100%;
  font-size: 14px;
}
.controls,
.month {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
}
.controls button,
.month button {
  padding: 8px 9px;
  min-height: 37px;
  white-space: nowrap;
}
.controls .current {
  flex: 1;
  font-variant-numeric: tabular-nums;
}
button[aria-label*='天'],
button[aria-label*='月'] {
  font-size: 22px;
  line-height: 1;
  padding: 6px 10px;
}
button:disabled {
  opacity: 0.3;
  cursor: default;
}
.calendar {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  z-index: 10;
  width: min(308px, 100vw - 44px);
  background: white;
  border: 1px solid #d6e5e0;
  padding: 12px;
  box-shadow: 0 8px 28px #073c3221;
  border-radius: 14px;
}
.inline .calendar {
  position: static;
  width: 100%;
  margin-top: 6px;
  box-shadow: none;
}
.grid {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 3px;
  text-align: center;
}
.grid span {
  padding: 8px 0;
  font-size: 12px;
  color: #647d75;
}
.grid button {
  padding: 7px 0;
}
.grid button.plain:hover {
  background: #e7f6f0;
}
.grid .other {
  opacity: 0.54;
}
.grid .today {
  box-shadow: inset 0 0 0 1px #01866b;
}
@media (max-width: 440px) {
  .controls button {
    padding: 7px 6px;
    font-size: 12px;
  }
  button[aria-label*='天'] {
    min-width: 32px;
    font-size: 20px;
  }
  .calendar {
    max-width: 100%;
  }
}
</style>
