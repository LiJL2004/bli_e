/**
 * 个人空间副导航栏（主页 / 动态 / 投稿 / 合集和系列 / 收藏 / 追番追剧 / 设置）
 * 的 M3 弹簧滑动胶囊 —— 1.3.0 v021 替换旧版方案 C（18px 底部圆点）。
 *
 * 直接复用仓库现有的 `slidingPill.ts`（`attachSlidingPill`），样式由 `motion.css`
 * 的 `.blie-slide-pill` + `spaceOptimize.css` §4 驱动。
 * 退化保证：滑块未挂载前，CSS 会保留 `.nav-tab__item.active` 的静态底色。
 */
import { get, onConfigChange } from '../config'
import { EventBag } from '../eventBag'
import { attachSlidingPill } from './slidingPill'

const HOST = 'space.bilibili.com'
const TRACK_SEL = '.nav-bar .nav-tab'
const ITEM_SEL = '.nav-tab__item'
const ACTIVE_SEL = '.active'

export function setupSpaceNav(): () => void {
  if (location.hostname !== HOST)
    return () => {}

  const bag = new EventBag()
  let track: HTMLElement | null = null
  let stopPill: (() => void) | null = null
  let lastProbe = 0

  function detach(): void {
    stopPill?.()
    stopPill = null
    track = null
  }

  function apply(): void {
    if (!get('spaceOptimize')) {
      detach()
      return
    }
    const next = document.querySelector<HTMLElement>(TRACK_SEL)
    if (next === track && track?.isConnected)
      return
    detach()
    if (!next)
      return
    track = next
    stopPill = attachSlidingPill(track, {
      itemSelector: `:scope > ${ITEM_SEL}`,
      activeSelector: ACTIVE_SEL,
      pillBg: 'var(--gm3-secondary-container)',
      expandOnMount: true,
    })
  }

  apply()

  // SPA 切换或重渲染导致 .nav-bar 重建时重新挂载（旧节点在位时直接短路，零开销）
  const waiter = new MutationObserver(() => {
    if (track && track.isConnected)
      return
    const now = performance.now()
    if (now - lastProbe < 120)
      return
    lastProbe = now
    apply()
  })
  waiter.observe(document.documentElement, { childList: true, subtree: true })
  bag.observe(waiter)

  bag.add(onConfigChange((key) => {
    if (key === 'spaceOptimize')
      apply()
  }))
  bag.on(window, 'load', apply)
  if (document.fonts?.ready)
    document.fonts.ready.then(() => apply()).catch(() => {})

  /* 切换 Dock 的 tab 时回到页面顶部（1.3.0 v027）。
     空间页是 SPA 路由，浏览器不会因为路由变化重置滚动位置 —— 从动态滚到一半再切去
     合集和系列 / 投稿，新页面会继承旧的 scrollY 停在半腰。点击的不是当前 tab 时立刻
     回到顶部，新页面挂出来时就从最上面开始。带修饰键（新标签打开）与当前 tab 不处理。 */
  const onDockClick = (e: Event) => {
    const me = e as MouseEvent
    if (!get('spaceOptimize'))
      return
    if (me.button !== 0 || me.metaKey || me.ctrlKey || me.shiftKey || me.altKey)
      return
    const target = me.target as Element | null
    const item = target?.closest?.('.nav-bar .nav-tab .nav-tab__item')
    if (!item || item.classList.contains('active'))
      return
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' })
  }
  bag.on(document, 'click', onDockClick, true)

  return () => {
    detach()
    bag.dispose()
  }
}
