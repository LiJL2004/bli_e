/**
 * 通用 M3 标准弹簧滑块（1.3.0 v002）：给「一排胶囊里只有一个选中」的控件组画一颗
 * 会滑动的指示块，替代「选中项自己刷底色」那种硬切。
 *
 * 为什么不用纯 CSS：底色挂在 `:checked` / `.is-active` 上时，切换只会在两个元素上
 * 各自淡入淡出，中间没有任何位移；而滑块要的是「同一块从 A 滑到 B」。跨兄弟节点
 * 做连续位移只能由 JS 读几何再写 transform。
 *
 * 几何全部按**布局单位**算，不用 getBoundingClientRect 的差值直接当坐标：
 * 设置面板整体有 `transform: scale(var(--bili-panel-scale))`，rect 拿到的是缩放后的框，
 * 直接当 left / top 用会在 130% 下整体偏向左上（ripple.ts 踩过同一个坑）。
 * 所以位移 = rect 差值 ×（offsetWidth / rect.width），宽高直接取 offsetWidth / offsetHeight。
 *
 * 样式在 motion.css 的 `.blie-slide-pill`（设置面板另有一份在 panel.css，shadow 里读不到外部样式）。
 *
 * **退化保证**：本模块给容器加 `.blie-slide-track`，各模块的 CSS 只在
 * `html.xxx .blie-slide-track 选中项` 时才把静态底色改透明 —— 滑块没装上（或容器被
 * 前端框架重建后没来得及重挂）时，选中项自己那块底色照旧，不会出现「没有高亮」。
 */

export interface SlidingPillOptions {
  /** 按钮选择器，例如 '.nav-item' 或 '.message-sidebar__item' */
  itemSelector: string
  /** 选中态选择器，默认 '.is-active'（B 站那几处分别是 .is-active / --active） */
  activeSelector?: string
  /** 滑块底色（CSS 变量或颜色值），写进 `--blie-slide-bg`，默认取 --gm3-secondary-container */
  pillBg?: string
  /**
   * 容器里有多排时（搜索页的「排序 / 日期 / 时长」三排挤在同一个 .search-conditions 里），
   * 每排各用一颗滑块 —— 按 offsetTop 分组，一排只可能有一个选中项。
   */
  splitRows?: boolean
  /**
   * 首次挂载时播一次「从 (0,0) 宽高弹簧展开到选中项」的动效（1.3.0 v025）。
   * 默认 false，避免影响搜索页 / 消息页等既有调用点；空间页 dock / 侧栏 / 筛选条开启。
   */
  expandOnMount?: boolean
}

export function attachSlidingPill(
  container: HTMLElement,
  options: SlidingPillOptions,
): () => void {
  const {
    itemSelector,
    activeSelector = '.is-active',
    pillBg,
    splitRows = false,
    expandOnMount = false,
  } = options

  // 尊重系统「减弱动态效果」：滑块直接跳到位，不播弹簧
  const reducedMotion = typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches

  // 容器必须是定位上下文，滑块的绝对定位才以它为准
  if (getComputedStyle(container).position === 'static')
    container.style.position = 'relative'
  container.classList.add('blie-slide-track')

  /* 清掉容器里已有的滑块节点。
     搜索页的 tab 切换 / 筛选展开是 Vue 复用节点做的，它会把旧容器里的 `.blie-slide-pill`
     一起搬进新容器 —— 那颗节点已经不在 `pills` 里（旧模块实例的），位置也停在旧坐标，
     不清掉就会和新建的那颗叠在一起（实测用户页面上就留了一颗孤儿滑块，
     而容器没有 `.blie-slide-track`，CSS 的「选中底色透明」也跟着失效）。 */
  container.querySelectorAll(':scope > .blie-slide-pill').forEach(node => node.remove())

  /** 一排（或整个容器）一颗滑块，key = 行的 offsetTop（不分排时固定 'all'） */
  const pills = new Map<string, HTMLElement>()
  const expandedKeys = new WeakSet<HTMLElement>()
  /**
   * 每颗滑块上一次落位的几何（x|y|w|h）。重复 sync 量到同一组值时直接跳过：
   * `attachSlidingPill` 末尾的 `setTimeout(sync(false), 0)` 和 ResizeObserver 的首次回调
   * 都会在展开过渡刚起步时再调一次 `sync(false)` —— 旧实现会走「关过渡 + 重写目标几何」，
   * 把刚开始的 0×0 → 完整胶囊的过渡当场取消，看起来就是「动效没生效、直接跳到位」。
   * 几何没变就没必要再写一次，让过渡自己跑完。
   */
  const placedGeom = new WeakMap<HTMLElement, string>()

  const ensurePill = (key: string): HTMLElement => {
    const existed = pills.get(key)
    /* 节点被外部搬走 / 删掉之后，Map 里的引用已经失效（`place()` 写的 transform 不会生效）。
       只认还在文档里的那颗，否则重建。 */
    if (existed && existed.isConnected)
      return existed
    if (existed)
      pills.delete(key)
    const pill = document.createElement('span')
    pill.className = 'blie-slide-pill'
    pill.setAttribute('aria-hidden', 'true')
    if (pillBg)
      pill.style.setProperty('--blie-slide-bg', pillBg)
    // 插到最前面：容器里其它子节点都会被 CSS 提到 z-index 1，滑块留在底下当底色
    container.prepend(pill)
    pills.set(key, pill)
    return pill
  }

  const place = (pill: HTMLElement, active: HTMLElement, animate: boolean) => {
    const cRect = container.getBoundingClientRect()
    const aRect = active.getBoundingClientRect()
    // 屏幕像素 → 布局像素（面板缩放）；除数为 0 时说明容器还没布局，退回 1
    const k = cRect.width > 0 ? container.offsetWidth / cRect.width : 1
    // 加回滚动量：rect 已经减掉了滚动，而滑块是跟着内容一起滚的
    const x = (aRect.left - cRect.left) * k + container.scrollLeft - container.clientLeft
    const y = (aRect.top - cRect.top) * k + container.scrollTop - container.clientTop

    const w = active.offsetWidth
    const h = active.offsetHeight
    const geom = `${x.toFixed(2)}|${y.toFixed(2)}|${w}|${h}`
    // 几何没变（重复 sync / 初始 RO 回调）且已经显示 → 什么都不做，别打断进行中的过渡
    if (placedGeom.get(pill) === geom && pill.style.opacity === '1')
      return

    const apply = () => {
      pill.style.opacity = '1'
      pill.style.width = `${w}px`
      pill.style.height = `${h}px`
      pill.style.transform = `translate3d(${x}px, ${y}px, 0)`
      placedGeom.set(pill, geom)
    }

    const shouldExpand = expandOnMount && !reducedMotion && !expandedKeys.has(pill)
    if (shouldExpand) {
      expandedKeys.add(pill)
      const prev = pill.style.transition
      pill.style.transition = 'none'
      pill.style.opacity = '0'
      pill.style.width = '0px'
      pill.style.height = '0px'
      pill.style.transform = `translate3d(${x}px, ${y}px, 0)`
      void pill.offsetHeight // 强制回流，让起点帧生效
      pill.style.transition = prev
      apply()
      return
    }

    if (!animate || reducedMotion) {
      // 首帧 / 窗口缩放 / 减弱动效：先关过渡再写，否则会从上一个位置滑过来
      const prev = pill.style.transition
      pill.style.transition = 'none'
      apply()
      void pill.offsetHeight // 强制回流，让上面这帧立刻生效
      pill.style.transition = prev
      expandedKeys.add(pill)
    }
    else {
      expandedKeys.add(pill)
      apply()
    }
  }

  const sync = (animate: boolean) => {
    const items = Array.from(container.querySelectorAll<HTMLElement>(itemSelector))

    if (!splitRows) {
      const pill = ensurePill('all')
      // 没布局（面板关着 / 列表还没渲染）时别把滑块摆在 (0,0)
      const active = items.find(el => el.offsetWidth > 0 && el.matches(activeSelector))
      if (!active) {
        pill.style.opacity = '0'
        placedGeom.delete(pill)
        return
      }
      place(pill, active, animate)
      return
    }

    // 分排：按 offsetTop 归组，顺带把「隐藏的排」（display:none，尺寸为 0）排除掉
    //
    // **还必须比一次 rect**：搜索页的「更多筛选」是 `overflow: hidden` + `height: 0` 折叠的，
    // 里面的按钮 `offsetWidth / offsetHeight` 仍然是正常尺寸（42×32），只看尺寸判断不出来 ——
    // 于是折叠状态下照样给日期 / 时长两排各建一颗滑块，位置落在容器外面（容器 overflow
    // 是 visible），两颗蓝色胶囊就浮在筛选栏下面的内容上，看起来像「第二排按钮露了半截」。
    // 落在容器可视区之外的项一律跳过：那一排就进不了 `rows`，滑块会被下面的清理逻辑摘掉。
    const cRect = container.getBoundingClientRect()
    const rows = new Map<string, HTMLElement[]>()
    for (const el of items) {
      if (el.offsetWidth <= 0 || el.offsetHeight <= 0)
        continue
      const r = el.getBoundingClientRect()
      if (r.bottom <= cRect.top + 0.5 || r.top >= cRect.bottom - 0.5)
        continue
      const key = String(Math.round(el.offsetTop))
      const list = rows.get(key)
      if (list)
        list.push(el)
      else
        rows.set(key, [el])
    }

    const alive = new Set<string>()
    for (const [key, list] of rows) {
      alive.add(key)
      const pill = ensurePill(key)
      const active = list.find(el => el.matches(activeSelector))
      if (!active) {
        pill.style.opacity = '0'
        placedGeom.delete(pill)
        continue
      }
      place(pill, active, animate)
    }
    // 这一排整排被移走（收起「更多筛选」）→ 连滑块一起摘掉
    for (const [key, pill] of pills) {
      if (!alive.has(key)) {
        pill.remove()
        pills.delete(key)
      }
    }
  }

  /* 首帧无动画定位。
     **不能用 requestAnimationFrame**：标签页不可见（后台标签、被最小化的窗口、bsk 的
     Agent Window）时 rAF 完全停摆 —— 回调永远不执行，滑块就永远不出现。
     这不是理论风险：1.3.0 v007 在隐藏窗口里验收时，`.blie-slide-track` 一个都没挂上。
     setTimeout 在后台最多被节流到 1s，但一定会执行；首帧量不到尺寸时 sync 自己会跳过，
     之后 ResizeObserver / MutationObserver 还会补。 */
  setTimeout(() => sync(false), 0)

  // B 站用 Vue 异步切 is-active，只能靠属性变化重新对齐
  const observer = new MutationObserver(() => sync(true))
  observer.observe(container, { subtree: true, attributes: true, attributeFilter: ['class'] })

  // 容器自身尺寸变了（面板从 visibility:hidden 展开、窗口缩放）要重新量，
  // 且不能播过渡 —— 否则会看到它从旧位置「游」过去
  const ro = typeof ResizeObserver === 'function'
    ? new ResizeObserver(() => sync(false))
    : null
  ro?.observe(container)
  const onResize = () => sync(false)
  window.addEventListener('resize', onResize)

  return () => {
    observer.disconnect()
    ro?.disconnect()
    window.removeEventListener('resize', onResize)
    for (const pill of pills.values())
      pill.remove()
    pills.clear()
    container.classList.remove('blie-slide-track')
  }
}

/**
 * 等容器渲染出来再挂滑块（`setupXxx()` 都在 document_start 跑，那时 Vue 还没挂载）。
 *
 * 命中之后立刻断开观察器，只留滑块自己的监听 —— 与 videoUi.ts 的 `whenReady()` 同一个思路，
 * 但那里是模块私有的，这里要跨 messageCenter / topbarOptimize 复用，所以放在这个模块里。
 *
 * 容器**后来被前端框架整块替换**时不会自动重挂：那时 `container` 已经脱离文档，
 * 滑块跟着消失，而 CSS 里的选中底色是靠 `.blie-slide-track` 反选成透明的 ——
 * 类名随旧容器一起没了，静态底色自动回来。观感退化成「没有滑移动效」，不会没有高亮。
 */
export function mountSlidingPillWhenReady(
  selector: string,
  options: SlidingPillOptions,
): () => void {
  const hit = document.querySelector<HTMLElement>(selector)
  if (hit)
    return attachSlidingPill(hit, options)

  let stop: (() => void) | null = null
  const ob = new MutationObserver(() => {
    const el = document.querySelector<HTMLElement>(selector)
    if (!el)
      return
    ob.disconnect()
    stop = attachSlidingPill(el, options)
  })
  ob.observe(document.documentElement, { childList: true, subtree: true })

  return () => {
    ob.disconnect()
    stop?.()
  }
}
