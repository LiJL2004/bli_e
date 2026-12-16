/**
 * 首页 UI 优化：将 www.bilibili.com 首页内容区改造为 Google Material 3 风格，
 * 并统一复用 motion.css（.blie-motion-*）与 ripple.ts（installRipple）。
 *
 * 样式本体在 homeUi.css；这里负责三件事：
 *   1. 尽早注入样式（document_start，避免先看到 B 站原版再跳一下）；
 *   2. 挂 <html> 上的 root 类（所有规则都挂在它下面）；
 *   3. 挂接通用动效类（封面 lift、按钮 press、菜单 pop、新卡片时间窗口 stagger）与控件涟漪。
 *
 * 只在首页生效：www.bilibili.com 的 / 与 /index.html。
 * 顶栏不归本模块管（selfTopbar.css），这里一条规则都不写。
 */
import homeUiCss from './homeUi.css?inline'
import { installRipple } from './ripple'

/** root 类：所有规则都挂在它下面 */
const ROOT = 'bili-elite-home-ui'
const STYLE_ID = 'bili-elite-home-ui-style'
/**
 * 推荐栅格。**只用 `.container.is-version8`，不要带上父级类名**。
 *
 * 2026-12-03 实测两套并存：
 *   国内版  .recommended-container_floor-aside > .container.is-version8
 *   海外版  .recommended-container_overseas  > .container.is-version8   ← /zh-Hans 落到这套
 * 写死 `_floor-aside` 时海外版匹配不到，ensureGrid() 永远失败 ——
 * 动效类一个都不挂，而且不报错（就是这次踩的坑）。
 */
const GRID_SEL = '.container.is-version8'
const COVER_SEL = '.bili-video-card__cover img'
const PRESS_SEL = '.bili-video-card__info--no-interest, .bili-video-card__no-interest .revert-btn'
const POPOVER_CONTENT_SEL = '.vui_popover-content.bili-video-card__info--popover, .vui_popover-content.bili-live-card__info--popover'

/**
 * 为什么首页卡片**不做**入场动画（2026-12-03 v020 定下的）。
 *
 * 内容流和「打开一个面板」不是一回事：
 * - 首屏 20+ 张卡一起淡入 + 上移，观感是整屏闪一下；
 * - 往下滚加载下一批时，错峰入场让整批卡「一块块亮起来」，更像闪 ——
 *   用户原话就是「往下刷会闪」。
 * - YouTube / Gemini 的列表也不做入场：内容直接出现在它该在的位置，
 *   平滑感来自图片自己淡入，不来自卡片位移。
 *
 * 所以首页只保留 **封面淡入**（decorateCovers，解决慢网硬切）+ **控件反馈**
 * （按钮按下、菜单开合、涟漪）。卡片本体一律直接出现。
 * 通用层 motion.css 里的 `.blie-motion-stagger` 保留 —— 别的页面（搜索结果首屏这种
 * 一次性列表）想用可以自己加，首页不用。
 */

/** 涟漪只留给菜单条目和「撤销」胶囊等有内边距的较大控件；18px 的「⋮」按钮不做涟漪 */
const RIPPLE_SEL = [
  '.bili-video-card__info--no-interest-panel--item',
  '.bili-live-card__info--no-interest-panel--item',
  '.bili-video-card__no-interest .revert-btn',
].join(',')

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID))
    return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = homeUiCss
  // document_start 时 <head> 可能还没解析出来，退到 <html> 上也能生效
  ;(document.head || document.documentElement).appendChild(style)
}

/**
 * 首页路径：`/`、`/index.html`，**以及 B 站会给首页加的语言前缀**。
 *
 * 2026-12-03 实测：`https://www.bilibili.com/` 会被重定向到 `/zh-Hans`，
 * 只认 `/` 和 `/index.html` 的话整个模块在首页直接 return（样式不注入、动效类一个不挂），
 * 而且不报错 —— 最难查的那种。
 *
 * 正则覆盖：/ · /index.html · /zh-Hans · /zh-Hans/ · /zh-Hant · /en · /en/index.html
 * 不会命中：/video/BVxxx · /bangumi/play/xxx · /anime（第二段不是 index.html 就失败）
 */
const HOME_PATH = /^\/(?:[a-z]{2}(?:-[A-Za-z]{2,4})?\/?)?(?:index\.html)?$/

function isHomePage(): boolean {
  return location.hostname === 'www.bilibili.com' && HOME_PATH.test(location.pathname)
}

/** 已经处理过的封面 img —— decorate 会被反复调用（新卡插入 / SPA 重绑），别重复挂监听 */
const coverSeen = new WeakSet<HTMLImageElement>()

/**
 * 封面：加载淡入。
 *
 * 为什么淡入要 JS 管：CSS 判断不了「图片到没到」。B 站的 img 一直是 opacity: 1，
 * 图片没到就是一块透明（露出 picture 的 #f1f2f3 灰底），图片一到内容直接出现 ——
 * 硬切，观感就是「啪」地闪一下。这里在图片到达时把 .is-loading 换成 .is-loaded，
 * 让 opacity 过渡 200ms（样式见 homeUi.css §2.2）。
 *
 * 首屏就已经 complete 的（缓存命中）直接给 .is-loaded：值没变化，不触发过渡，
 * 刷新时不会整屏封面一起淡入。
 *
 * 1.2.6 v065：不再挂 `.blie-motion-lift`（悬停缩放已按用户要求撤掉，见 homeUi.css §2.3）。
 */
function decorateCovers(scope: ParentNode): void {
  for (const el of scope.querySelectorAll<HTMLImageElement>(COVER_SEL)) {
    if (coverSeen.has(el))
      continue
    coverSeen.add(el)
    if (el.complete && el.naturalWidth > 0) {
      el.classList.add('is-loaded')
      continue
    }
    el.classList.add('is-loading')
    const done = () => {
      el.classList.remove('is-loading')
      el.classList.add('is-loaded')
    }
    // error 也走 done：加载失败时不能一直透明，否则封面是个空洞
    el.addEventListener('load', done, { once: true })
    el.addEventListener('error', done, { once: true })
  }
}

function decorateCardControls(scope: ParentNode): void {
  decorateCovers(scope)
  for (const btn of scope.querySelectorAll(PRESS_SEL))
    btn.classList.add('blie-motion-press')
}

/** 挂接首页动效类：仅观察 body 直接子级与推荐栅格，避免全树 subtree 监听开销 */
function setupHomeMotion(): () => void {
  let grid: Element | null = null
  let gridObserver: MutationObserver | null = null
  let bodyObserver: MutationObserver | null = null
  let docObserver: MutationObserver | null = null
  let rafId = 0
  const popoverObservers = new Map<Element, MutationObserver>()

  const syncPopoverState = (popover: Element, content: Element) => {
    const cls = popover.className
    // Vue 离开阶段（leave-from -> leave-active -> leave-to）从 leave-from 起就要移除 is-open，
    // 否则只在 leave-to 才收起会在元素被摘除前截断动画。enter 与 leave 分开判，避免误伤 -enter-active
    const hiddenFrame = cls.includes('-enter-from') || cls.includes('-leave')
    content.classList.toggle('is-open', !hiddenFrame)
  }

  const watchPopover = (popover: Element) => {
    const content = popover.querySelector(POPOVER_CONTENT_SEL)
    if (!content)
      return
    content.classList.add('blie-motion-pop')
    syncPopoverState(popover, content)
    if (popoverObservers.has(popover))
      return
    const obs = new MutationObserver(() => syncPopoverState(popover, content))
    obs.observe(popover, { attributes: true, attributeFilter: ['class'] })
    popoverObservers.set(popover, obs)
  }

  /** 对 body 直接子级里的 .vui_popover 做幂等兜底，兼容节点复用场景 */
  const ensurePopovers = () => {
    if (!document.body)
      return
    for (const child of document.body.children) {
      if (child.classList.contains('vui_popover'))
        watchPopover(child)
    }
  }

  const attachGrid = (container: Element) => {
    if (grid === container)
      return
    gridObserver?.disconnect()
    grid = container
    decorateCardControls(container)
    // 首屏 SSR 已在 DOM 里的卡片不打入场标，防止刷新首帧整屏闪一下
    gridObserver = new MutationObserver((records) => {
      for (const rec of records) {
        for (const node of rec.addedNodes) {
          if (node.nodeType !== 1)
            continue
          // 只挂控件类（封面淡入 / 按钮反馈）。卡片本体不做入场动画 —— 见文件头那段说明
          decorateCardControls(node as HTMLElement)
        }
      }
    })
    gridObserver.observe(container, { childList: true })
  }

  const ensureGrid = () => {
    if (grid?.isConnected)
      return
    const found = document.querySelector(GRID_SEL)
    if (found)
      attachGrid(found)
  }

  const scheduleSync = () => {
    if (rafId)
      return
    rafId = requestAnimationFrame(() => {
      rafId = 0
      ensureGrid()
      ensurePopovers()
    })
  }

  const startBodyObserver = () => {
    if (bodyObserver || !document.body)
      return
    // 只监听 body 直接子级（无 subtree），免疫页面内 9000+ 节点播放/进度/弹幕高频变更
    bodyObserver = new MutationObserver((records) => {
      for (const rec of records) {
        for (const node of rec.removedNodes) {
          if (node.nodeType !== 1)
            continue
          const obs = popoverObservers.get(node as Element)
          if (obs) {
            obs.disconnect()
            popoverObservers.delete(node as Element)
          }
        }
      }
      scheduleSync()
    })
    bodyObserver.observe(document.body, { childList: true })
    ensurePopovers()
  }

  // 点击「⋮」或「撤销」时顺手补一次幂等状态（兼容复用 popover 与动态插入的 .revert-btn）
  const onPointerDown = (e: Event) => {
    const target = e.target as Element | null
    if (!target || typeof target.closest !== 'function')
      return
    const revertBtn = target.closest('.bili-video-card__no-interest .revert-btn')
    if (revertBtn)
      revertBtn.classList.add('blie-motion-press')
    if (target.closest('.bili-video-card__info--no-interest'))
      scheduleSync()
  }

  ensureGrid()
  startBodyObserver()
  document.addEventListener('pointerdown', onPointerDown, true)

  // document_start 阶段等待 body 与首屏栅格就绪；栅格挂上后若仍在 SPA 内失联，由 rAF 节流复检
  if (!grid || !document.body) {
    docObserver = new MutationObserver(() => {
      startBodyObserver()
      scheduleSync()
      if (grid?.isConnected && document.body) {
        docObserver?.disconnect()
        docObserver = null
      }
    })
    docObserver.observe(document.documentElement, { childList: true, subtree: true })
  }

  // 栅格若在 SPA 导航中被整块替换，利用点击/可见性变化轻量触发复检，无需常驻全树 subtree 监听
  const onNavCheck = () => {
    if (!grid?.isConnected)
      scheduleSync()
  }
  document.addEventListener('click', onNavCheck, true)

  return () => {
    if (rafId) {
      cancelAnimationFrame(rafId)
      rafId = 0
    }
    docObserver?.disconnect()
    bodyObserver?.disconnect()
    gridObserver?.disconnect()
    document.removeEventListener('pointerdown', onPointerDown, true)
    document.removeEventListener('click', onNavCheck, true)
    for (const obs of popoverObservers.values())
      obs.disconnect()
    popoverObservers.clear()
    docObserver = null
    bodyObserver = null
    gridObserver = null
    grid = null
  }
}

export function setupHomeUi(): () => void {
  if (!isHomePage())
    return () => {}

  ensureStyle()
  document.documentElement.classList.add(ROOT)

  const disposeRipple = installRipple(document, RIPPLE_SEL)
  const disposeMotion = setupHomeMotion()

  return () => {
    document.documentElement.classList.remove(ROOT)
    document.getElementById(STYLE_ID)?.remove()
    disposeRipple()
    disposeMotion()
  }
}