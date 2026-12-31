import { ref, computed, onMounted, onUnmounted } from 'vue'
export const ms = (t) => +new Date(t)
const local = (t) => new Date(ms(t) + 28800000).toISOString()
export const date = (t) => local(t).slice(0, 10)
export const hm = (t) => local(t).slice(11, 16)
export const stamp = (t) => local(t).slice(5, 16).replace('T', ' ')
export const slots = (l) => hm(l.starts) + ' – ' + hm(ms(l.starts) + l.duration * 60000)
export const sub = (l) => l.gym + ' · ' + l.teacher + ' · ' + l.duration + ' 分钟'
export const left = (l) => Math.max(0, l.cap - l.n - l.waiting)
export const pic = (l) => '/static/l' + ['基础', '启蒙', '进阶'].indexOf(l.level) + '.svg'
export const toast = (title) => uni.showToast({ title, icon: 'none', duration: 2300 })
export const ask = (title, content) =>
  new Promise((resolve) =>
    uni.showModal({
      title,
      content,
      confirmColor: '#007560',
      success: (r) => resolve(r.confirm),
      fail: () => resolve(false),
    }),
  )
export function useMobile(role) {
  let token = '',
    seq = 0,
    timer,
    persona,
    root = import.meta.env.VITE_API_URL || ''
  // #ifdef MP-WEIXIN
  if (!root) {
    if (uni.getAccountInfoSync().miniProgram.envVersion === 'release')
      throw Error('发布版缺少 HTTPS API 地址')
    root = 'http://127.0.0.1:3188'
  }
  // #endif
  const s = ref(null),
    error = ref(''),
    tab = ref(0),
    panel = ref(''),
    busy = ref(false),
    day = ref(''),
    memo = ref(''),
    kid = ref(0)
  const dates = computed(() =>
    Array.from({ length: 7 }, (_, i) => {
      let t = ms(s.value.today) + 86400000 * i
      return { day: date(t), n: date(t).slice(-2), w: '日一二三四五六'[new Date(t).getUTCDay()] }
    }),
  )
  const lessons = computed(() => s.value?.lessons || [])
  function call(path, data, key) {
    return new Promise((resolve, reject) =>
      uni.request({
        url: root + '/api/' + path,
        method: data ? 'POST' : 'GET',
        data,
        timeout: 12000,
        header: { Authorization: 'Bearer ' + token, ...(key ? { 'Idempotency-Key': key } : {}) },
        success: (r) => (r.statusCode === 200 ? resolve(r.data) : reject(Error(r.data?.error || '服务异常'))),
        fail: () => reject(Error('网络不可用，请检查服务地址')),
      }),
    )
  }
  async function load() {
    let i = ++seq
    let data = await call('state' + (kid.value ? '?kid=' + kid.value : ''))
    if (i !== seq) return
    s.value = data
    kid.value = data.kid || 0
    day.value ||= data.today
    error.value = ''
  }
  async function boot(p, invite) {
    clearInterval(timer)
    persona = p
    error.value = ''
    s.value = null
    panel.value = ''
    tab.value = 0
    try {
      const { demo } = await call('config')
      let code
      if (!demo) {
        // #ifdef MP-WEIXIN
        code = (await uni.login({ provider: 'weixin' })).code
        // #endif
        if (!code) throw Error('请通过微信登录进化空间')
      }
      token = (await call('login', { role, persona, code, invite })).token
      await load()
      timer = setInterval(() => {
        if (!busy.value && !panel.value) load().catch((e) => (error.value = e.message))
      }, 5000)
    } catch (e) {
      error.value = e.message
    }
  }
  async function send(action, msg = '已更新', stay = false) {
    if (busy.value) return false
    busy.value = true
    seq++
    const key = Date.now() + '-' + Math.random().toString(36).slice(2)
    try {
      await call('action', role === 'student' ? { ...action, kid: kid.value } : action, key)
      if (!stay) {
        panel.value = ''
        memo.value = ''
      }
      await load()
      if (msg) toast(msg)
      return true
    } catch (e) {
      toast(e.message)
      await load().catch(() => {})
      return false
    } finally {
      busy.value = false
    }
  }
  function nav(t) {
    panel.value = ''
    tab.value = t
    uni.pageScrollTo({ scrollTop: 0, duration: 0 })
  }
  async function reload() {
    try {
      await load()
      toast('已刷新')
    } catch (e) {
      error.value = e.message
    }
  }
  function bind() {
    uni.showModal({
      title: '输入馆长签发的绑定码',
      editable: true,
      placeholderText: '24 位绑定码',
      success: (r) => {
        if (r.confirm && r.content?.trim()) boot(undefined, r.content.trim())
      },
    })
  }
  function clock() {
    let times = ['14:15', '15:30', '15:31', '16:40', '16:41', '17:30', '18:30', '18:40', '19:40'].filter(
      (t) => t > hm(s.value.now),
    )
    if (!times.length) return toast('已到今天最后一节课后')
    uni.showActionSheet({
      itemList: times.slice(-6),
      success: (r) => send({ op: 'clock', time: times.slice(-6)[r.tapIndex] }, '已同步模拟时间'),
    })
  }
  onMounted(() => boot())
  onUnmounted(() => clearInterval(timer))
  return {
    s,
    error,
    tab,
    day,
    dates,
    lessons,
    panel,
    memo,
    busy,
    send,
    nav,
    kid,
    boot,
    reload,
    load,
    clock,
    bind,
  }
}
