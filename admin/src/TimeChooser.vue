<script setup>
import { timePattern } from '../server/schedule.mjs'
const value = defineModel({ type: String, required: true })
defineProps({
  options: { type: Array, default: () => ['16:20', '17:30', '18:40', '20:00'].map((time) => ({ time })) },
})
function edit(v) {
  const raw = v.trim().replace('：', ':')
  value.value = /^\d{4}$/.test(raw) ? raw.slice(0, -2).padStart(2, '0') + ':' + raw.slice(-2) : raw
}
function normalize() {
  if (/^\d{3}$/.test(value.value)) edit('0' + value.value)
  if (/^\d:\d{2}$/.test(value.value)) value.value = '0' + value.value
}
function step(delta) {
  const [h, m] = value.value.split(':').map(Number)
  const n = timePattern.test(value.value) ? Math.max(0, Math.min(1439, h * 60 + m + delta)) : 1050
  value.value = String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0')
}
</script>
<template>
  <div class="clock">
    <div class="adjust">
      <button type="button" class="ghost" @click="step(-5)">−5 分</button>
      <input
        aria-label="开课时间"
        :value="value"
        inputmode="numeric"
        placeholder="17:30"
        maxlength="5"
        @focus="$event.target.select()"
        @input="edit($event.target.value)"
        @blur="normalize"
        @keydown.enter.prevent="normalize"
      />
      <button type="button" class="ghost" @click="step(5)">+5 分</button>
      <slot />
    </div>
    <div class="times">
      <button
        v-for="o in options"
        :key="o.time"
        type="button"
        :class="{ unavailable: !!o.reason, ghost: o.time !== value }"
        :title="o.reason"
        @click="value = o.time"
      >
        {{ o.time }}
      </button>
    </div>
  </div>
</template>
<style scoped>
.adjust,
.times {
  display: flex;
  align-items: center;
  gap: 6px;
}
.adjust input {
  font-size: 19px;
  text-align: center;
  padding: 6px;
  width: 88px;
  font-weight: bold;
  font-variant-numeric: tabular-nums;
}
.times {
  margin: 8px 0;
  flex-wrap: wrap;
}
button {
  padding: 8px 10px;
  white-space: nowrap;
}
.times button {
  flex: 1;
}
button.unavailable {
  opacity: 0.72;
  text-decoration: line-through;
  cursor: pointer;
}
@media (max-width: 450px) {
  .adjust {
    flex-wrap: wrap;
  }
  button {
    padding: 8px 6px;
  }
}
</style>
