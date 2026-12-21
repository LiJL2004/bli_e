/**
 * 空间页左侧分类（.side-nav：动态页「全部 / 视频」、投稿页「视频 / 图文 / 音频」、
 * 追番页「追番 / 追剧」）以及排序/筛选胶囊组（.radio-filter）的 M3 弹簧滑动胶囊 ——
 * 1.3.0 v021 替换旧版方案 F（纵向发光细线）。
 * 1.3.0 v023 移除 JS 侧 staggerNewCards()（改为纯 CSS 首帧入场动效，避免先全显再闪一下）；
 * 同步修复 scheduleSync() 缺少尾沿定时器导致的漏挂载问题。
 *
 * 直接复用仓库现有的 `slidingPill.ts`（`attachSlidingPill`），支持 SPA 路由切换后
 * 自动清理脱离文档的旧容器并挂载新容器，无多余常驻轮询。
 */
import { get, onConfigChange } from '../config'
import { EventBag } from '../eventBag'
import { attachSlidingPill } from './slidingPill'

const HOST = 'space.bilibili.com'

interface TrackSpec {
  selector: string
  itemSelector: string
  activeSelector: string
  pillBg: string
}

const TRACK_SPECS: TrackSpec[] = [
  {
    selector: 'main.space-main .side-nav',
    itemSelector: ':scope > .side-nav__item',
    activeSelector: '.active',
    pillBg: 'var(--gm3-secondary-container)',
  },
  {
    selector: 'main.space-main .radio-filter',
    itemSelector: ':scope > .radio-filter__item',
    activeSelector: '.radio-filter__item--active',
    pillBg: 'var(--gm3-secondary-container)',
  },
]

export function setupSpaceSideNav(): () => void {
  if (location.hostname !== HOST)
    return () => {}

  const bag = new EventBag()
  const activeTracks = new Map<HTMLElement, () => void>()
  let lastProbe = 0
  let rafId = 0
  let timerId = 0

  function detachAll(): void {
    for (const stop of activeTracks.values())
      stop()
    activeTracks.clear()
  }

  function syncTracks(): void {
    if (!get('spaceOptimize')) {
      detachAll()
      return
    }

    // 清理已脱离文档的旧容器（SPA 切路由时卸载）
    for (const [el, stop] of activeTracks) {
      if (!el.isConnected) {
        stop()
        activeTracks.delete(el)
      }
    }

    // 为新出现的容器挂载弹簧滑块
    for (const spec of TRACK_SPECS) {
      const nodes = document.querySelectorAll<HTMLElement>(spec.selector)
      for (const el of nodes) {
        if (activeTracks.has(el))
          continue
        const stop = attachSlidingPill(el, {
          itemSelector: spec.itemSelector,
          activeSelector: spec.activeSelector,
          pillBg: spec.pillBg,
          expandOnMount: true,
        })
        activeTracks.set(el, stop)
      }
    }
  }

  function runSoon(): void {
    if (rafId)
      return
    lastProbe = performance.now()
    rafId = requestAnimationFrame(() => {
      rafId = 0
      syncTracks()
    })
  }

  function scheduleSync(): void {
    const elapsed = performance.now() - lastProbe
    if (elapsed >= 120) {
      if (timerId) {
        clearTimeout(timerId)
        timerId = 0
      }
      runSoon()
      return
    }
    if (!timerId) {
      timerId = window.setTimeout(() => {
        timerId = 0
        runSoon()
      }, 120 - elapsed)
    }
  }

  syncTracks()

  // 监听空间页路由与子节点更新，120ms 尾沿节流 + rAF 合批
  const waiter = new MutationObserver(() => {
    scheduleSync()
  })
  waiter.observe(document.documentElement, { childList: true, subtree: true })
  bag.observe(waiter)

  bag.add(onConfigChange((key) => {
    if (key === 'spaceOptimize')
      syncTracks()
  }))
  bag.on(window, 'load', syncTracks)

  /* 切换左侧分类（动态「全部 / 视频」、投稿「视频 / 图文 / 音频」）时回到页面顶部（1.3.0 v028）。
     这些按钮是在当前页内换列表（或改 query），浏览器不会重置滚动位置 —— 往下滚一段再切，
     新列表会从半腰开始。点击的不是当前选中项时立刻回到顶部。 */
  const onSideClick = (e: Event) => {
    const me = e as MouseEvent
    if (!get('spaceOptimize'))
      return
    if (me.button !== 0 || me.metaKey || me.ctrlKey || me.shiftKey || me.altKey)
      return
    const target = me.target as Element | null
    const item = target?.closest?.('.side-nav .side-nav__item')
    if (!item || item.classList.contains('active'))
      return
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' })
  }
  bag.on(document, 'click', onSideClick, true)

  return () => {
    if (timerId)
      clearTimeout(timerId)
    if (rafId)
      cancelAnimationFrame(rafId)
    detachAll()
    bag.dispose()
  }
}
