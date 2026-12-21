/**
 * B 站评论区（`bili-comments`）的 Shadow DOM 样式补丁。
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
 *
 * 1.3.0 v034 起还管「回复展开 / 翻页」的加载态：`bili-comment-replies-renderer` 的 shadow 里
 * `#spinner` 是 `position:absolute; inset:0; background:rgba(var(--bg1_rgb), .85)` —— 一整块
 * 85% 的白底盖在旧回复上（截图里就是那条「正在玩命加载…」的白带），非常突兀。这里把白底撤掉，
 * 改成「旧回复淡出 + 圆环 + 文案」的轻量加载态，新一页回来时再淡入上移。
 *
 * B 站自己的 `bili-comments-spinner` 整个藏掉、自己用 `::before / ::after` 画：它的样式在
 * 另一层 shadow 里，而且每次加载都会新建一个元素，不值得为它反复注入。
 *
 * 为什么回复层的样式也在这里注入：`bili-comment-replies-renderer` 藏在
 * `bili-comment-thread-renderer` 的 shadow 里，普通 CSS 够不着；而新楼层是 lit 往
 * `bili-comments` 的 shadow 里追加的，document 上的 MutationObserver 看不到 —— 所以
 * 找到一层 shadow 就顺手 `observe()` 它，新楼层长出来时再补注入。
 */

const STYLE_ATTR = 'data-blie-comment-theme'
const REPLIES_STYLE_ATTR = 'data-blie-reply-theme'

/** 只改「发布」按钮：Tonal 胶囊，与顶部「发动态」那颗保持一致 */
const COMMENT_CSS = `#comment-area button:not(.tool-btn){
  background-color: var(--gm3-primary-container);
  color: var(--gm3-on-primary-container);
  border: none !important;
  border-radius: var(--gm3-radius-pill, 9999px) !important;
  font-weight: 600;
}`

/**
 * 回复展开 / 翻页的加载态（见文件头）。
 *
 * 旧回复淡出而不是被白底盖住：`:has(> #spinner)` 只在加载层存在时命中，加载层一撤，
 * 过渡自然淡回 1；同时 `:not(:has(> #spinner))` 让回复元素淡入上移，翻页时整页内容
 * 像换了一批而不是硬切。`animation` 不写 `both`：fill 会把 opacity 钉死在 1，之后
 * 再出现加载层就压不暗旧内容了。
 */
const REPLIES_CSS = `#spinner{
  background: transparent !important;
  gap: 10px;
}
#spinner bili-comments-spinner{
  display: none;
}
#spinner::before{
  content: '';
  flex: none;
  width: 18px;
  height: 18px;
  border: 2px solid color-mix(in srgb, var(--gm3-primary, #0b57d0) 20%, transparent);
  border-top-color: var(--gm3-primary, #0b57d0);
  border-radius: 50%;
  animation: blie-reply-spin 0.8s linear infinite;
}
#spinner::after{
  content: '正在加载回复…';
  font-size: 13px;
  font-weight: 500;
  color: var(--text2, #61666d);
}
#expander-contents > :not(#spinner){
  transition: opacity 0.2s ease, filter 0.2s ease;
}
#expander-contents:has(> #spinner) > :not(#spinner){
  opacity: 0.3;
  filter: blur(0.5px);
  pointer-events: none;
}
#expander-contents:not(:has(> #spinner)) > bili-comment-reply-renderer{
  animation: blie-reply-in 0.26s var(--gm3-ease-standard, cubic-bezier(0.2, 0, 0, 1));
}
@keyframes blie-reply-spin{
  to { transform: rotate(360deg); }
}
@keyframes blie-reply-in{
  from { opacity: 0; transform: translateY(6px); }
  to { opacity: 1; transform: none; }
}
@media (prefers-reduced-motion: reduce){
  #spinner::before,
  #expander-contents:not(:has(> #spinner)) > bili-comment-reply-renderer{
    animation: none;
  }
  #expander-contents > :not(#spinner){
    transition: none;
  }
}`

/** 等评论组件挂出来之后再扫（400ms 合并一次，页面一直在动的信息流也只跑这一遍） */
const SCAN_DELAY = 400

/** 仅在可能包含评论区的页面挂载观察器，避免首页/搜索页/消息页常驻全树监听 */
function mayHaveComments(): boolean {
  const host = location.hostname
  if (host === 't.bilibili.com' || host === 'space.bilibili.com')
    return true
  if (host === 'www.bilibili.com')
    return /^\/(?:video|bangumi|opus|read|list|cheese)(?:\/|$)/.test(location.pathname)
  return false
}

export function setupCommentTheme(): () => void {
  if (!mayHaveComments())
    return () => {}

  let timer: number | null = null
  let disposed = false
  /** 已经挂上观察器的 shadow 根（新楼层 / 新回复组件是在 shadow 内部长出来的） */
  const watched = new WeakSet<ShadowRoot>()
  let shadowObserver: MutationObserver | null = null

  function inject(root: ShadowRoot | null | undefined, attr: string, css: string) {
    if (!root)
      return
    // 每次现查：lit 重渲染有可能把我们塞进去的 <style> 冲掉，冲掉了就补一份
    if (root.querySelector(`style[${attr}]`))
      return
    const style = document.createElement('style')
    style.setAttribute(attr, '')
    style.textContent = css
    root.appendChild(style)
  }

  /** 观察一层 shadow 的子节点变化：`bili-comments` / 每条评论的 shadow 都要盯 */
  function watch(root: ShadowRoot) {
    if (watched.has(root))
      return
    watched.add(root)
    if (!shadowObserver)
      shadowObserver = new MutationObserver(schedule)
    shadowObserver.observe(root, { childList: true, subtree: true })
  }

  /** 给范围内所有回复组件（各自一层 shadow）注入加载态样式 */
  function scanReplies(scope: ParentNode) {
    for (const replies of scope.querySelectorAll('bili-comment-replies-renderer')) {
      const root = replies.shadowRoot
      if (root)
        inject(root, REPLIES_STYLE_ATTR, REPLIES_CSS)
    }
  }

  function pass() {
    if (disposed)
      return
    for (const host of document.querySelectorAll('bili-comments')) {
      const shadow = host.shadowRoot
      if (!shadow)
        continue
      watch(shadow)
      // 顶层 shadow 里有 header / 列表；评论框本身是它的下一层子组件
      inject(shadow, STYLE_ATTR, COMMENT_CSS)
      for (const box of shadow.querySelectorAll('bili-comment-box'))
        inject(box.shadowRoot, STYLE_ATTR, COMMENT_CSS)
      scanReplies(shadow)
      // 每条评论是独立的 shadow（`bili-comment-thread-renderer`），回复组件在它里面
      for (const thread of shadow.querySelectorAll('bili-comment-thread-renderer')) {
        const threadRoot = thread.shadowRoot
        if (!threadRoot)
          continue
        watch(threadRoot)
        scanReplies(threadRoot)
      }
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
    shadowObserver?.disconnect()
    shadowObserver = null
  }
}
