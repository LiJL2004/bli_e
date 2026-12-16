/**
 * B 站评论区（`bili-comments`）的 Shadow DOM 配色补丁（1.2.6 v049）。
 *
 * 为什么需要单独一个模块：评论区是 Web Component，`bili-comments` → `bili-comment-box`
 * 两层都是 Shadow DOM，页面级 CSS **完全进不去**。实测那个「发布」按钮连类名都没有
 * （`<button data-v-risk="fingerprint" class="  ">发布</button>`），只靠 shadow 里的
 * 位置能认出来，所以只能往它的 shadowRoot 里塞一份 `<style>`。
 *
 * 颜色仍然读 `--gm3-*`：自定义属性会跨 Shadow 边界继承，shadow 里 `var(--gm3-primary-container)`
 * 拿到的就是页面级令牌（实测注入后取到 `#C2E7FF`），夜间跟着 `html.bili-elite-night` 一起翻。
 *
 * 选择器 `#comment-area button:not(.tool-btn)`：评论框里 emoji / @ / 图片那几个工具键都带
 * `.tool-btn`，剩下那颗就是「发布」。用结构而不是 `data-v-risk`（那是风控标记，会变）。
 */

const STYLE_ATTR = 'data-blie-comment-theme'

/** 只改「发布」按钮：Tonal 胶囊，与顶部「发动态」那颗保持一致 */
const COMMENT_CSS = `#comment-area button:not(.tool-btn){
  background-color: var(--gm3-primary-container);
  color: var(--gm3-on-primary-container);
  border: none !important;
  border-radius: var(--gm3-radius-pill, 9999px) !important;
  font-weight: 600;
}`

/** 等评论组件挂出来之后再扫（400ms 合并一次，页面一直在动的信息流也只跑这一遍） */
const SCAN_DELAY = 400

export function setupCommentTheme(): () => void {
  if (!/bilibili\.com$/.test(location.hostname))
    return () => {}

  let timer: number | null = null
  let disposed = false

  function inject(root: ShadowRoot | null | undefined) {
    if (!root)
      return
    // 每次现查：lit 重渲染有可能把我们塞进去的 <style> 冲掉，冲掉了就补一份
    if (root.querySelector(`style[${STYLE_ATTR}]`))
      return
    const style = document.createElement('style')
    style.setAttribute(STYLE_ATTR, '')
    style.textContent = COMMENT_CSS
    root.appendChild(style)
  }

  function pass() {
    if (disposed)
      return
    for (const host of document.querySelectorAll('bili-comments')) {
      const shadow = host.shadowRoot
      if (!shadow)
        continue
      // 顶层 shadow 里有 header / 列表；评论框本身是它的下一层子组件
      inject(shadow)
      inject(shadow.querySelector('bili-comment-box')?.shadowRoot)
    }
  }

  function schedule() {
    if (disposed || timer !== null)
      return
    timer = window.setTimeout(() => {
      timer = null
      pass()
    }, SCAN_DELAY)
  }

  const ob = new MutationObserver(schedule)
  ob.observe(document.documentElement, { childList: true, subtree: true })
  pass()

  return () => {
    disposed = true
    if (timer !== null)
      window.clearTimeout(timer)
    ob.disconnect()
  }
}
