// Shared by the class editor and the API. Calendar keys are local China dates.
export const plusDays = (key, n) => new Date(Date.parse(key) + n * 86400000).toISOString().slice(0, 10)
export const weekday = (key) => new Date(key).getUTCDay()
export const weekName = (key) => '周' + '日一二三四五六'[weekday(key)]
export const zoneFor = (level) => ({ 基础: '蓝线区', 启蒙: '软垫区', 进阶: '跳箱区' })[level]
export const capacity = (gym, level) => (gym === '老馆' ? 8 : level === '基础' ? 6 : 5)
export const chinaTime = (t) => new Date(+new Date(t) + 28800000).toISOString().slice(11, 16)
export const startsAt = (a) => Date.parse(a.start + 'T' + a.time + ':00+08:00')
export const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/
export function timeError(a, now) {
  if (!a.start || !Number.isFinite(Date.parse(a.start))) return '请选择上课日期'
  if (weekday(a.start) === 1) return '周一休馆，请选择其他日期'
  if (!timePattern.test(a.time)) return '请输入开课时间，例如 17:30'
  if (a.time < '08:00' || a.time > '20:00') return '开课时间须在 08:00 至 20:00 之间'
  if (startsAt(a) <= +new Date(now)) return '开课时间已过，请选稍后的时段或其他日期'
  return ''
}
export function classErrors(a, now) {
  const errors = []
  if (!a.gym || !a.level || !a.coach) errors.push('请选择场馆、教练及班型')
  if (!a.memo?.trim()) errors.push('请填写课程主题')
  if (a.memo?.length > 300) errors.push('课程主题最多 300 字')
  const time = timeError(a, now)
  if (time) errors.push(time)
  if (![60, 90].includes(a.duration)) errors.push('请选择课时长度')
  else if (a.gym === '新馆' && a.duration !== 60) errors.push('新馆班次为 60 分钟')
  const max = capacity(a.gym, a.level)
  if (!Number.isInteger(a.cap) || a.cap < 1 || a.cap > max)
    errors.push(a.gym + a.level + '班人数须为 1 至 ' + max + ' 人')
  return errors
}
export function conflict(a, lessons) {
  const t = startsAt(a)
  for (const l of lessons) {
    const sameGym = l.gym === a.gym,
      sameCoach = l.coach === a.coach
    if (l.state === 'stopped' || (!sameCoach && !(sameGym && l.zone === zoneFor(a.level)))) continue
    const buffer = sameGym ? 10 : 30
    const from = +new Date(l.starts),
      until = from + l.duration * 60000
    if (t >= until + buffer * 60000 || t + (a.duration + buffer) * 60000 <= from) continue
    const reason = sameCoach ? '教练已有班次' : zoneFor(a.level) + '已占用'
    return (
      reason +
      '（' +
      l.gym +
      ' ' +
      chinaTime(from) +
      '–' +
      chinaTime(until) +
      '），请预留 ' +
      buffer +
      ' 分钟转场'
    )
  }
  return ''
}
