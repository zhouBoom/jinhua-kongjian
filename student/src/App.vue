<script>
export default {
  onShow(options) {
    // #ifdef MP-WEIXIN
    const query = options?.query || {}
    let code = query.ref || query.scene || ''
    try { code = decodeURIComponent(code) } catch { return }
    if (/^[a-f0-9]{24}$/.test(code) && !uni.getStorageSync('jh-ref')) {
      uni.setStorageSync('jh-ref',code)
      uni.$emit('jh-scan')
    }
    // #endif
  },
  onLaunch() {
    // #ifdef MP-WEIXIN
    const env = import.meta.env.VITE_WX_ENV
    if (env && wx.cloud) wx.cloud.init({ env })
    // #endif
  },
}
</script>
<style>
@import '../../shared/mobile.css';
</style>
