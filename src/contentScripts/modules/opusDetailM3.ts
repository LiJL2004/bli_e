/**
 * 动态详情页（Opus）的 Material 3 适配。
 *
 * 覆盖三种页面：
 *   · 顶层 `www.bilibili.com/opus/{id}`（正文详情）；
 *   · 顶层 `t.bilibili.com/{id}`（动态详情态）；
 *   · 悬浮窗里的同源 iframe（父页面会给它带 `blie_embed=1`，路径同样是 `t.bilibili.com/{id}`）。
 *
 * 样式本体在 opusDetailM3.css，这里只做纯 CSS 做不了的两件事：
 *   1. 评论区「评论 / 赞与转发」标签栏的数字拆成胶囊徽章，并按选中项量 `offsetLeft` /
 *      `offsetWidth` 写滑动指示条（与 searchTabs.ts 同一套参数）；
 *   2. 给标签装 `installRipple(document, ...)`（复用全仓库唯一一份 ripple.css）。
 *
 * 真实 DOM（实测，2026-12）：
 *   `www.bilibili.com/opus/{id}`：
 *     `.opus-tabs > .bili-tabs__header > .bili-tabs__nav > .bili-tabs__nav__items`
 *       > `.bili-tabs__active-bar` + `.bili-tabs__nav__item` × 2
 *     数字**拼在文本节点里**（`评论 35`），没有独立 span —— 所以只能把数字从文本节点里摘出来，
 *     再插一个 `.blie-opus-tab-count`。这里刻意**保留原文本节点**（只改 nodeValue），
 *     Vue 之后更新数量时改的还是它，下一轮 sync 会把新数字同步到徽章里。
 *   `t.bilibili.com/{id}` 的标签栏是 `.bili-tabs.dyn-tabs`，内部类名与上面完全一致。
 */
import { installRipple } from './ripple'
import opusDetailM3Css from './opusDetailM3.css?inline'

const ROOT = 'bili-elite-opus-m3'
const STYLE_ID = 'bili-elite-opus-m3-style'

const TAB_BAR = '.opus-tabs .bili-tabs__nav__items, .dyn-tabs .bili-tabs__nav__items'
const TAB_ITEM = '.opus-tabs .bili-tabs__nav__item, .dyn-tabs .bili-tabs__nav__item'

const INDICATOR_CLASS = 'blie-opus-tab-indicator'
const COUNT_CLASS = 'blie-opus-tab-count'

/** `评论 35` / `赞与转发 1,234` / `评论 99+` / `评论 1.2万`：把末尾数字（含千分位 / 加号 / 万）单独拎出来 */
const COUNT_RE = /^([\s\S]*?)(\s+)([\d,.]+(?:\s*[万亿])?\+?)\s*$/

/**
 * 指示条比标签两侧各收进来的像素（与 searchTabs.ts 的 IND_INSET 同一个值）。
 * 搜索页那根蓝条是「比文字窄一圈」的短条，不是顶满整格的长条 —— 用户要的是复刻它，
 * 所以这里同样左右各收 6px，而不是把 offsetWidth 原样写进去。
 */
const IND_INSET = 6

function isOpusDetailPage(): boolean {
  if (location.hostname === 'www.bilibili.com')
    return /^\/opus\/\d+(?:\/|$)/.test(location.pathname)
  if (location.hostname === 't.bilibili.com')
    return /^\/\d+\/?$/.test(location.pathname)
  return false
}

/**
 * 模块要在哪些站点上**初始化**（不是「当前是不是详情页」）。
 *
 * `t.bilibili.com` 整站都要初始化：动态流点卡片进详情是 **SPA 内路由**（URL 变成 `/{id}`、
 * 文档不重载），而 `setupOpusDetailM3()` 只在文档加载时跑一次。以前在入口直接判
 * `isOpusDetailPage()`，从动态流点进去时 pathname 还是 `/` → 直接返回空函数 →
 * 整个详情页一个类都没挂，卡片还是 B 站原版的小圆角（这就是「同一条动态两种样子」的来源：
 * 直接开 `/{id}` 是新文档、判定为真，样式正常；从流里点进去是 SPA、判定为假，样式全丢）。
 * 现在改成整站初始化 + 按路由挂 / 摘 `ROOT` 类（见 syncRoute）。
 *
 * `www.bilibili.com` 只有 `/opus/{id}` 是详情（首页 / 播放页等都不该挂）。
 */
function isOpusHost(): boolean {
  if (location.hostname === 't.bilibili.com') return true
  if (location.hostname === 'www.bilibili.com') return /^\/opus\/\d+(?:\/|$)/.test(location.pathname)
  return false
}

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID))
    return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = opusDetailM3Css
  // document_start 时 <head> 可能还没解析出来，退到 <html> 上也能生效
  ;(document.head || document.documentElement).appendChild(style)
}

/**
 * 把标签里的数字换成右侧胶囊徽章；没有数字（例如「赞与转发」）就保持原样。
 *
 * 注意：只能用**保留原文本节点**的写法。B 站的标签是 Vue 渲染的，数量更新时它会改那个
 * 文本节点的 nodeValue；如果把整个文本节点换掉，它会改到一个已经脱离文档的旧节点上，
 * 徽章就永远停在第一次的数字。
 */
function formatTabCount(tab: HTMLElement): void {
  const badge = tab.querySelector<HTMLElement>(`.${COUNT_CLASS}`)

  let countNode: Text | null = null
  let label = ''
  let count = ''

  const walker = document.createTreeWalker(tab, NodeFilter.SHOW_TEXT)
  let node = walker.nextNode() as Text | null
  while (node) {
    // 徽章自己的文字不要再被当成「标签里的数字」
    if (!node.parentElement?.closest(`.${COUNT_CLASS}`)) {
      const match = (node.nodeValue ?? '').match(COUNT_RE)
      if (match) {
        countNode = node
        label = match[1].replace(/\s+$/, '')
        count = match[3]
        break
      }
    }
    node = walker.nextNode() as Text | null
  }

  if (countNode) {
    countNode.nodeValue = label
    if (badge) {
      badge.textContent = count
      return
    }
    const pill = document.createElement('span')
    pill.className = COUNT_CLASS
    pill.textContent = count
    countNode.parentNode?.insertBefore(pill, countNode.nextSibling)
    return
  }

  // 兼容 B 站以后改成独立数字 span 的写法：补一个类就够了，不搬节点。
  const span = Array.from(tab.querySelectorAll<HTMLElement>('span'))
    .find(el => !el.classList.contains(COUNT_CLASS) && /^[\d,]+\+?$/.test((el.textContent ?? '').trim()))
  if (span)
    span.classList.add(COUNT_CLASS)
}

/** 某一根标签栏：拆数字 + 定位指示条 */
function syncBar(bar: HTMLElement): void {
  const items = Array.from(bar.children).filter(
    (el): el is HTMLElement => el instanceof HTMLElement && el.classList.contains('bili-tabs__nav__item'),
  )
  if (!items.length)
    return

  items.forEach(formatTabCount)

  let indicator = Array.from(bar.children).find(
    (el): el is HTMLElement => el instanceof HTMLElement && el.classList.contains(INDICATOR_CLASS),
  )
  const fresh = !indicator
  if (!indicator) {
    indicator = document.createElement('div')
    indicator.className = INDICATOR_CLASS
    bar.appendChild(indicator)
  }

  const active = items.find(el => el.classList.contains('is-active') || el.classList.contains('active')) ?? items[0]
  // 标签栏刚挂出来、还没布局时宽度是 0：这时别把 0 写死，等 ResizeObserver 再量。
  if (!active || !active.offsetWidth)
    return

  if (fresh)
    indicator.classList.add('is-init')
  // 两侧各收 IND_INSET，宽度不足时保底 12px（否则窄标签上会缩成一条线）—— 与搜索页同一套算法
  indicator.style.width = `${Math.max(12, active.offsetWidth - IND_INSET * 2)}px`
  indicator.style.transform = `translateX(${active.offsetLeft + IND_INSET}px)`

  if (fresh) {
    // 先让首帧位置以「无过渡」落地，再打开过渡；否则指示条会从最左边滑过来。
    void indicator.offsetWidth
    requestAnimationFrame(() => indicator?.classList.remove('is-init'))
  }
}

export function setupOpusDetailM3(): () => void {
  if (!isOpusHost())
    return () => {}

  ensureStyle()

  // `ROOT` 类按**当前路由**挂 / 摘（见 isOpusHost 的注释）：
  // 文档加载时可能还在动态流，SPA 路由到详情页后由 docObserver 补上。
  // 除了 URL，再加一道 **DOM 兜底**：详情页的标签栏（`.dyn-tabs` / `.opus-tabs`）一出现就算详情页。
  // 这样不管是 SPA 路由、还是没见过的入口模板，只要渲染出详情结构就一定挂上类。
  let routeOn = false
  const syncRoute = () => {
    const on = isOpusDetailPage() || !!document.querySelector('.dyn-tabs, .opus-tabs')
    if (on === routeOn)
      return
    routeOn = on
    document.documentElement.classList.toggle(ROOT, on)
  }
  syncRoute()

  // 涟漪：标签栏两项。样式表由 installRipple 注入 document（与顶栏 / 搜索页共用一份）。
  const offRipple = installRipple(document, TAB_ITEM)

  const resizeObserver = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const target = entry.target as HTMLElement
      const bar = target.closest<HTMLElement>(TAB_BAR) ?? (target.matches(TAB_BAR) ? target : null)
      if (bar)
        syncBar(bar)
    }
  })

  const observedBars = new WeakSet<HTMLElement>()

  const observeBar = (bar: HTMLElement) => {
    if (observedBars.has(bar))
      return
    observedBars.add(bar)
    resizeObserver.observe(bar)
    bar.querySelectorAll<HTMLElement>(':scope > .bili-tabs__nav__item').forEach(el => resizeObserver.observe(el))
    // 选中项 / 数量变化：B 站会改 class 或文本节点；自己插入的徽章也会触发一次，但
    // formatTabCount 看到徽章已经存在就返回，不会来回抖。
    const mo = new MutationObserver(() => syncBar(bar))
    mo.observe(bar, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class'],
    })
    syncBar(bar)
  }

  let raf = 0
  const schedule = () => {
    if (raf)
      return
    raf = requestAnimationFrame(() => {
      raf = 0
      document.querySelectorAll<HTMLElement>(TAB_BAR).forEach(observeBar)
    })
  }

  // 详情内容是 Vue 后渲染的：标签栏出现 / 被整块替换时补一次。
  // 页面上任何一处 DOM 变动都会回调，所以先看一眼标签栏是不是已经在手：
  // 已在手就直接返回，不再排一次 rAF（滚动加载评论时这个回调会非常频繁）。
  const docObserver = new MutationObserver(() => {
    // SPA 路由可能刚切到 / 切走详情页：先按当前 URL 对齐 ROOT 类
    syncRoute()
    const pending = Array.from(document.querySelectorAll<HTMLElement>(TAB_BAR))
      .some(bar => !observedBars.has(bar))
    if (pending)
      schedule()
  })
  docObserver.observe(document.documentElement, { childList: true, subtree: true })

  const onResize = () => schedule()
  window.addEventListener('resize', onResize)
  // 字体晚到会改标签宽度（系统字体 / 中文字体回退），加载完补量一次。
  void document.fonts?.ready.then(schedule)

  schedule()

  return () => {
    if (raf)
      cancelAnimationFrame(raf)
    resizeObserver.disconnect()
    docObserver.disconnect()
    window.removeEventListener('resize', onResize)
    offRipple()
    document.documentElement.classList.remove(ROOT)
    document.getElementById(STYLE_ID)?.remove()
    document.querySelectorAll(`.${INDICATOR_CLASS}`).forEach(el => el.remove())
    // 还原徽章：把数字放回文本里，避免以后关掉模块时标签变成「评论35」没有空格。
    document.querySelectorAll(`.${COUNT_CLASS}`).forEach((el) => {
      el.replaceWith(document.createTextNode(` ${el.textContent ?? ''}`))
    })
  }
}
