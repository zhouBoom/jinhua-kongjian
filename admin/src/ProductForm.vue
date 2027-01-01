<script setup>
import { computed, ref } from 'vue'
const props = defineProps({ product: Object, pending: Boolean, error: String })
const emit = defineEmits(['save'])
const existing = props.product
const season = existing?.id === 'season'
const week = existing?.id === 'week'
const name = ref(existing?.name || '')
const price = ref(existing ? (existing.price / 100).toFixed(2) : '')
const days = ref(existing?.days ?? 30)
const u = ref(existing?.u ?? 4),
  w = ref(existing?.w ?? 0)
const enabled = ref(existing?.enabled ?? true)
const count = computed(() => Number(u.value) + Number(w.value))
const warning = computed(() => {
  if (!name.value.trim()) return '请填写卡种名称'
  if (!/^\d+(\.\d{1,2})?$/.test(price.value) || Number(price.value) <= 0 || Number(price.value) > 999999.99)
    return '售价须大于 0，最多保留两位小数'
  if (![u.value, w.value].every((n) => Number.isInteger(n) && n >= 0 && n <= 999) || count.value < 1)
    return '请填写通用及周内课次，合计至少 1 次'
  if (week && u.value === 0) return '新人周卡需有通用课次'
  if (season && (u.value % 3 || w.value % 3)) return '季卡分三期发放，两类课次均须是 3 的倍数'
  if (!season && (!Number.isInteger(days.value) || days.value < 1 || days.value > 3660))
    return '有效期请填 1 至 3660 天'
  return ''
})
function save() {
  if (warning.value || props.pending) return
  const offer = {
    name: name.value.trim(),
    price: Math.round(Number(price.value) * 100),
    u: u.value,
    w: w.value,
    days: days.value,
    enabled: enabled.value,
  }
  const previous = existing && {
    name: existing.name,
    price: existing.price,
    u: existing.u,
    w: existing.w,
    days: existing.days,
    enabled: existing.enabled,
  }
  emit('save', { op: 'catalog', sku: existing?.id, offer, previous })
}
</script>
<template>
  <form class="catalog-editor" @submit.prevent="save">
    <label>卡种名称<input v-model="name" required maxlength="24" placeholder="例如 暑期训练卡" /></label>
    <div class="offer-grid">
      <label
        >售价（元）<input v-model.trim="price" inputmode="decimal" required placeholder="例如 199.90"
      /></label>
      <label v-if="!season"
        >有效期（天）<input type="number" min="1" max="3660" v-model.number="days" required
      /></label>
      <label v-else>有效期<input value="3 个月，分三期发放" disabled /></label>
      <label>通用课次<input type="number" required min="0" max="999" v-model.number="u" /></label>
      <label>周内课次<input type="number" required min="0" max="999" v-model.number="w" /></label>
    </div>
    <label
      >销售状态<select v-model="enabled">
        <option :value="true">上架销售</option>
        <option :value="false">暂停销售</option>
      </select></label
    >
    <div class="offer-summary">
      <b v-if="!warning">共 {{ count }} 节 · 用满每节 ¥{{ (Number(price) / count).toFixed(2) }}</b>
      <b v-else>{{ warning }}</b>
      <p v-if="season">仅限月卡续费。填写三期合计次数，每期各发放三分之一，未用课次可结转至季末。</p>
      <p v-else-if="week">仅限首购，可约开放周卡体验的班次。</p>
      <p v-else>普通课卡，可首购或续费。通用课次可约两馆，周内课次限新馆周二至周五指定班次。</p>
      <p>保存后仅影响新订单，已开卡的名称、余额和有效期不变。</p>
    </div>
    <p v-if="error" role="alert">{{ error }}</p>
    <button :disabled="pending || !!warning">{{ pending ? '正在保存…' : '保存卡种' }}</button>
  </form>
</template>
<style scoped>
.offer-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 14px;
}
.offer-grid label {
  min-width: 0;
}
.offer-summary {
  padding: 16px;
  background: #edf7f3;
  color: #006550;
  border-radius: 14px;
  margin: 18px 0;
}
.offer-summary p {
  line-height: 1.6;
  margin: 7px 0 0;
}
.catalog-editor button {
  width: 100%;
  min-height: 44px;
}
[role='alert'] {
  color: #a63922;
  font-size: 14px;
}
</style>
