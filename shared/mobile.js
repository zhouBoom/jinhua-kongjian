import { ref, computed, onMounted, onUnmounted } from 'vue'
export const ms = (t) => +new Date(t)
const local = (t) => new Date(ms(t) + 28800000).toISOString()
export const date = (t) => local(t).slice(0, 10)
export function lessonCounts(lessons) {
  const counts = {}
  for (const item of lessons) {
    if (item.state === 'stopped') continue
    const key = date(item.starts)
    counts[key] = (counts[key] || 0) + 1
  }
  return counts
}
export const hm = (t) => local(t).slice(11, 16)
export const stamp = (t) => local(t).slice(5, 16).replace('T', ' ')
export const slots = (l) => hm(l.starts) + ' – ' + hm(ms(l.starts) + l.duration * 60000)
export const sub = (l) => l.gym + ' · ' + l.teacher + ' · ' + l.duration + ' 分钟'
export const left = (l) => Math.max(0, l.cap - l.n - l.waiting)
export const pic = (l) => '/static/l' + ['基础', '启蒙', '进阶'].indexOf(l.level) + '.svg'
export const toast = (title) => uni.showToast({ title, icon: 'none', duration: 2300 })
export const ask = (title, content) =>
  new Promise((resolve) => {
    uni.hideToast()
    uni.showModal({
      title,
      content,
      confirmColor: '#007560',
      success: (r) => resolve(r.confirm),
      fail: () => resolve(false),
    })
  })
// Only keep preview state in memory while moving between the two role pages.
let previewNumber = ''
export function useMobile(role) {
  const canEnroll = ref(false),
    mockEnrollment = ref(false),
    progress = ref('正在连接场馆'),
    preview = ref(false),
    chooseNumber = ref(false),
    number = ref(''),
    numberError = ref('')
  function switchNumber() {
    if (role === 'coach') {
      previewNumber = ''
      return uni.reLaunch({ url: '/pages/home/index?change=1' })
    }
    number.value = ''
    numberError.value = ''
    chooseNumber.value = true
  }
  function enterNumber() {
    const mobile = String(number.value).trim()
    if (!/^1[3-9]\d{9}$/.test(mobile)) {
      numberError.value = '请输入正确的 11 位手机号'
      return
    }
    chooseNumber.value = false
    number.value = ''
    boot(undefined, undefined, undefined, mobile)
  }
  let disposed = false,
    token = '',
    seq = 0,
    timer,
    persona,
    root = import.meta.env.VITE_API_URL || ''
  // #ifdef MP-WEIXIN
  const env = import.meta.env.VITE_WX_ENV
  const service = import.meta.env.VITE_WX_SERVICE
  if (!root && !env) {
    if (uni.getAccountInfoSync().miniProgram.envVersion === 'release')
      throw Error('发布版缺少 HTTPS API 地址')
    root = 'http://127.0.0.1:3188'
  }
  // #endif
  const phone = ref(false),
    studentReady = ref(false),
    coachAccess = ref(false),
    unbound = ref(false),
    familyOnly = ref(false)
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
    const route = '/api/' + path
    const method = data ? 'POST' : 'GET'
    const header = {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}),
      ...(data ? { 'Content-Type': 'application/json' } : {}),
    }
    function result(r) {
      if (r.statusCode !== 200) {
        const code = r.data?.code
        if (
          r.statusCode === 402 ||
          ['SERVICE_FORBIDDEN', 'ENV_SUSPENDED', 'ENV_ISOLATED', 'DATABASE_RESOURCE_ISOLATED'].includes(code)
        )
          throw Error('场馆云服务已暂停，请联系场馆管理员恢复服务')
        if (data && path !== 'login' && r.statusCode >= 500)
          throw Error('提交结果未确认，请先刷新核对，勿重复提交')
        throw Error(r.data?.error || '场馆服务暂时无法连接，请稍后重试')
      }
      return r.data
    }
    // #ifdef MP-WEIXIN
    if (env) {
      if (!wx.cloud?.callContainer) return Promise.reject(Error('请升级微信后重试'))
      return wx.cloud
        .callContainer({
          config: { env },
          path: route,
          method,
          header: { ...header, 'X-WX-SERVICE': service },
          ...(data ? { data } : {}),
        })
        .then(result, () => {
          throw Error('云服务暂时无法连接，请稍后重试')
        })
    }
    // #endif
    return new Promise((resolve, reject) =>
      uni.request({
        url: root + route,
        method,
        data,
        timeout: 12000,
        header,
        success: resolve,
        fail: () => reject(Error('网络不可用，请检查服务地址')),
      }),
    ).then(result)
  }
  async function load() {
    let i = ++seq
    let data = await call('state' + (kid.value ? '?kid=' + kid.value : ''))
    if (i !== seq) return
    s.value = data
    kid.value = data.kid || 0
    if (!day.value || day.value < data.today) day.value = data.today
    error.value = ''
  }
  function quickLogin(event) {
    const { code, cloudID, errMsg } = event.detail || {}
    if (!code && !cloudID)
      return toast(
        /deny|cancel/i.test(errMsg || '')
          ? '已取消授权，可继续浏览'
          : '微信授权暂不可用，可在「我的」使用备用码',
      )
    boot(undefined, undefined, { phoneCode: code, cloudID })
  }
  let authenticating = false
  async function boot(p, invite, grant, enteredNumber) {
    if (authenticating || disposed) return
    const previous = { s: s.value, token, unbound: unbound.value, coach: coachAccess.value }
    authenticating = true
    progress.value = enteredNumber || grant ? '正在匹配账号' : '正在连接场馆'
    unbound.value = false
    clearInterval(timer)
    token = ''
    seq++
    persona = p
    error.value = ''
    s.value = null
    panel.value = ''
    tab.value = 0
    try {
      const config = await call('config')
      const { demo } = config
      phone.value = !!config.phone
      let testing = demo && config.preview === true
      // #ifdef MP-WEIXIN
      testing =
        !demo &&
        config.cloudLogin &&
        config.preview === true &&
        import.meta.env.VITE_UNIFIED === 'true' &&
        uni.getAccountInfoSync().miniProgram.envVersion !== 'release'
      // #endif
      const manual = testing && !invite && !grant ? enteredNumber || previewNumber || undefined : undefined
      const auto = !demo && role === 'student' && import.meta.env.VITE_UNIFIED === 'true'
      coachAccess.value = demo
      let code
      if (!demo) {
        // #ifdef MP-WEIXIN
        if (grant && !config.phone) throw Error('手机号验证暂不可用，请稍后重试')
        if (config.cloudLogin) {
          const result = (
            await wx.cloud.callFunction({
              name: 'jinhua-login',
              data: config.cloudPhone && grant ? grant : {},
            })
          ).result
          if (result?.phoneError) throw Error(result.phoneError)
          code = result
        } else code = (await uni.login({ provider: 'weixin' })).code
        if (grant && !config.cloudPhone && !grant.phoneCode) throw Error('请升级微信后重试')
        // #endif
        if (!code) throw Error('请通过微信登录进化空间')
      }
      const ref = auto ? uni.getStorageSync('jh-ref') : undefined
      progress.value = '正在打开' + (role === 'coach' ? '教练工作台' : '进化空间')
      const login = await call('login', {
        role: auto ? 'auto' : role,
        persona,
        code,
        invite,
        phoneCode: config.cloudPhone ? undefined : grant?.phoneCode,
        ref,
        ...(testing ? { preview: true, previewPhone: manual } : {}),
        familyOnly: familyOnly.value && !grant && !enteredNumber,
      })
      if (ref && uni.getStorageSync('jh-ref') === ref) uni.removeStorageSync('jh-ref')
      if (disposed) return
      preview.value = testing && !!login.preview
      if (preview.value) {
        previewNumber = manual || ''
        phone.value = false
        if (enteredNumber) familyOnly.value = false
      } else previewNumber = ''
      if (auto && login.role === 'coach') return uni.reLaunch({ url: '/pages/coach/index' })
      coachAccess.value = (demo && !login.guestToken) || !!login.hasCoach
      studentReady.value = !!login.studentReady
      canEnroll.value = !!login.canEnroll
      mockEnrollment.value = !!login.mockPurchase
      if (login.guestToken) {
        progress.value = '正在同步课程和课卡'
        if (enteredNumber && !studentReady.value) {
          previewNumber = ''
          toast('号码未登记，已进入访客模式')
        }
        if ((grant || enteredNumber) && studentReady.value && !canEnroll.value) toast('已登录学员端')
        token = login.guestToken
        unbound.value = true
        return
      }
      progress.value = role === 'coach' ? '正在同步授课名单' : '正在同步课程和课卡'
      kid.value = 0
      token = login.token
      await load()
      if (disposed) return
      resume()
    } catch (e) {
      if ((grant || invite || enteredNumber) && previous.token && !disposed) {
        token = previous.token
        s.value = previous.s
        unbound.value = previous.unbound
        coachAccess.value = previous.coach
        if (s.value) resume()
        toast(e.message || '授权暂不可用，请稍后重试')
      } else error.value = e.message || '微信登录暂时不可用，请稍后重试'
    } finally {
      authenticating = false
    }
  }
  async function enroll(profile) {
    const created = await call('enroll', profile)
    kid.value = created.kid
    try {
      await load()
    } catch {
      throw Error('档案已保存，请重新登录核对课程卡')
    }
    canEnroll.value = false
    unbound.value = false
    clearInterval(timer)
    resume()
  }
  let refreshing = false
  // Limit background reads even when a device is left on the class list.
  let visible = true,
    lastActivity = 0
  function pause() {
    visible = false
    clearInterval(timer)
  }
  function activity() {
    if (!visible || disposed || !s.value) return
    const idle = Date.now() - lastActivity >= 120000
    lastActivity = Date.now()
    if (idle && !panel.value && !error.value) {
      resume()
      reload()
    }
  }
  function resume() {
    clearInterval(timer)
    if (!visible || disposed || !s.value) return
    lastActivity = Date.now()
    timer = setInterval(() => {
      if (!visible || Date.now() - lastActivity >= 120000 || error.value || !s.value) {
        clearInterval(timer)
        return
      }
      if (!panel.value) reload()
    }, 30000)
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
  async function reload(guest) {
    if (refreshing || disposed || busy.value || authenticating) return
    refreshing = true
    try {
      if (unbound.value && guest) await guest()
      else if (!token) await boot()
      else await load()
    } catch (e) {
      if (e.message === '登录已过期') {
        clearInterval(timer)
        s.value = null
        token = ''
        previewNumber = ''
      }
      error.value = e.message
    } finally {
      refreshing = false
    }
  }
  async function pull(guest) {
    try {
      await reload(guest)
      if (s.value && !error.value) resume()
    } finally {
      uni.stopPullDownRefresh()
    }
  }
  function foreground(guest) {
    visible = true
    if (s.value) resume()
    if (token && !panel.value) return reload(guest)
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
  const scan = () => {
    if (unbound.value) boot()
  }
  onMounted(() => {
    if (role === 'student') uni.$on('jh-scan', scan)
    boot()
  })
  onUnmounted(() => {
    if (role === 'student') uni.$off('jh-scan', scan)
    disposed = true
    clearInterval(timer)
    seq++
  })
  return {
    s,
    phone,
    preview,
    canEnroll,
    mockEnrollment,
    enroll,
    progress,
    chooseNumber,
    number,
    numberError,
    switchNumber,
    enterNumber,
    studentReady,
    coachAccess,
    familyOnly,
    unbound,
    quickLogin,
    call,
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
    pull,
    foreground,
    activity,
    pause,
    load,
    clock,
    bind,
  }
}
