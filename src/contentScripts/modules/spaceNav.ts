/**
 * 个人空间副导航栏（主页 / 动态 / 投稿 …）的滑动指示条 —— 方案 C 的「会滑的那 18px 圆点」。
 *
 * 样式本体在 spaceOptimize.css §4.7（跟「空间页优化」开关走）；这里只做一件事：
 * 读选中 tab 的 offsetLeft / offsetWidth，算出圆点居中的 X 写进 `--blie-ind-x`。
 * 写法照搜索页 searchTabs.ts（同一个作者、同一套时机），差别有三处：
 *   · 没有「切换标签时内容淡入」——空间页的切换是整页路由，内容本来就会重挂；
 *   · 指示条不是「按 tab 宽度内缩」的长条，而是一颗固定 18px 的点（v065 起），
 *     所以只写 X，宽度 / 高度全交给 CSS；
 *   · 跨 tab 移动时加 `.is-moving` 让 CSS 把圆点横向拉长（§4.7），落位后收回。
 *
 * 为什么不直接改 B 站那根 .nav-tab-cursor：它的 left / width 是 B 站 JS 在点击 / 路由
 * 变化时写死的内联值，transition 又是 `all` —— 我们既没法改它的缓动曲线（会连颜色、
 * 宽度一起动），也没法阻止 B 站覆盖。所以 v052 把它 display:none，位置全部自己算。
 *
 * 位置更新时机（与 searchTabs.ts 一致）：
 * - 选中项换 class：盯 .nav-tab 子树的 class 变化；
 * - 指示条被重渲染踢掉、或整条导航被换掉（空间页是 Vue 路由，切子页可能重建 .nav-bar）：
 *   盯 <html> 的子节点增删，回调里只比一次「还是不是同一个 .nav-tab」；
 * - 刚挂出来还没布局（宽 0）：不写坐标，ResizeObserver + 逐帧兜底，最多约 2 秒；
 * - 窗口尺寸变化、字体晚到（字宽会变）。
 *
 * 首帧带 .is-init：不然指示条会从最左边「滑」到选中项。
 */
import { get, onConfigChange } from '../config'
import { EventBag } from '../eventBag'

const HOST = 'space.bilibili.com'
/** 导航容器：限定在空间页头部那条 .nav-bar 里，免得撞上别的 .nav-tab */
const TRACK_SEL = '.nav-bar .nav-tab'
/** 单个 tab（涟漪也装在它上面，见 spaceOptimize.ts 的 RIPPLE_TARGETS） */
const ITEM_SEL = '.nav-tab__item'
/** 选中态：B 站给当前路由的 a 挂 .active（实测，不是 .is-active） */
const ACTIVE_SEL = '.active'
/** 指示条节点（spaceOptimize.css §4.7 的 .blie-space-nav-indicator） */
const IND_CLASS = 'blie-space-nav-indicator'
/** 首帧无过渡的标记 */
const INIT_CLASS = 'is-init'
/**
 * 指示条的固定宽度（px）——**必须和 spaceOptimize.css §4.7 的 `width` 一致**。
 * 居中定位要用它的一半：`x = offsetLeft + offsetWidth / 2 - IND_W / 2`。
 */
const IND_W = 18
/** 移动拉伸标记保持多久（ms）：与 CSS 里那次 480ms 的位移大致对齐，落位前先收回 */
const MOVING_MS = 180
/** 宽为 0 时逐帧重试的上限（约 2 秒） */
const RETRY_FRAMES = 120

export function setupSpaceNav(): () => void {
  if (location.hostname !== HOST)
    return () => {}

  const bag = new EventBag()
  let track: HTMLElement | null = null
  let ind: HTMLElement | null = null
  let retryFrame = 0
  /** 上一次写进去的 X（px）：只有真的换了位置才拉伸，尺寸 / 字体变动引起重量不拉伸 */
  let lastX = Number.NaN
  /** `.is-moving` 的收回定时器（每次移动都重排，所以只留一个） */
  let moveTimer = 0

  /** 导航在位后只盯它自己的子树：选中项换 class、指示条被踢掉、B 站局部重渲染 */
  const watcher = new MutationObserver(() => sync())
  bag.observe(watcher)
  /** 从「没布局」到「有布局」时重量一次 */
  const sizeWatch = new ResizeObserver(() => sync())
  bag.add(() => sizeWatch.disconnect())

  function cancelRetry(): void {
    cancelAnimationFrame(retryFrame)
    retryFrame = 0
  }

  /** 量一次。返回「量到的尺寸是否有效」—— 刚挂出来还没布局时 offsetWidth 是 0，这时不能写坐标 */
  function measure(): boolean {
    if (!track || !ind)
      return false
    const active = track.querySelector<HTMLElement>(`:scope > ${ITEM_SEL}${ACTIVE_SEL}`)
    if (!active || active.offsetWidth === 0)
      return false

    // 18px 圆点居中对齐当前选中 tab
    const x = active.offsetLeft + active.offsetWidth / 2 - IND_W / 2
    // 真的换了位置才加 `.is-moving`（跨 tab 移动的中段把圆点横向拉长，落位前收回）。
    // 不加 `x !== lastX` 这道判断的话，字体晚到 / 窗口 resize 引起的重量也会让它抽一下。
    if (!ind.classList.contains(INIT_CLASS) && x !== lastX) {
      ind.classList.add('is-moving')
      clearTimeout(moveTimer)
      moveTimer = window.setTimeout(() => ind?.classList.remove('is-moving'), MOVING_MS)
    }
    lastX = x
    ind.style.setProperty('--blie-ind-x', `${x}px`)
    cancelRetry()
    return true
  }

  /** 宽为 0 时的兜底：逐帧重试，最多 RETRY_FRAMES 帧 */
  function retry(): void {
    if (retryFrame)
      return
    let left = RETRY_FRAMES
    const step = () => {
      retryFrame = 0
      if (!ind || measure() || --left <= 0)
        return
      retryFrame = requestAnimationFrame(step)
    }
    retryFrame = requestAnimationFrame(step)
  }

  function sync(): boolean {
    // 指示条被页面的重渲染踢掉了（节点还在手里，但已经不在文档里）：重新挂一个再量
    if (ind && !ind.isConnected) {
      detach()
      attach()
      return !!ind
    }
    const ok = measure()
    if (!ok && ind)
      retry()
    return ok
  }

  function detach(): void {
    cancelRetry()
    window.clearTimeout(moveTimer)
    moveTimer = 0
    lastX = Number.NaN
    ind?.remove()
    ind = null
  }

  /** 挂上指示条（已经挂过 / 开关关着 / 导航还没出来时什么都不做） */
  function attach(): void {
    if (!track || ind || !get('spaceOptimize'))
      return
    ind = document.createElement('span')
    ind.className = `${IND_CLASS} ${INIT_CLASS}`
    track.appendChild(ind)
    if (!measure())
      retry()
    // 量完再放开过渡：下一帧去掉标记，之后的切换才会滑
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        ind?.classList.remove(INIT_CLASS)
      })
    })
  }

  /** 导航换了节点 / 开关变了：重新决定要不要挂指示条，并把观察器对准当前的导航 */
  function apply(): void {
    const next = document.querySelector<HTMLElement>(TRACK_SEL)
    if (next !== track) {
      detach()
      track = next
    }
    if (track) {
      // observe() 对同一个 observer 重复调用是「替换目标」，不会叠多个
      watcher.observe(track, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] })
      sizeWatch.disconnect()
      sizeWatch.observe(track)
    }
    if (!get('spaceOptimize') || !track) {
      detach()
      return
    }
    attach()
  }

  apply()

  // 导航整块被换掉时重新对位。**只在旧节点已经脱离文档时才去查询** ——
  // 空间页的动态流一直在往页面里塞卡片，若每次变动都 querySelector 一遍整棵树，
  // 滚动时会白白烧掉一条主线程（这里只比一个 isConnected）。
  const waiter = new MutationObserver(() => {
    if (track && track.isConnected)
      return
    apply()
  })
  waiter.observe(document.documentElement, { childList: true, subtree: true })
  bag.observe(waiter)

  bag.add(onConfigChange((key) => {
    if (key === 'spaceOptimize')
      apply()
  }))
  bag.on(window, 'resize', sync)
  bag.on(window, 'load', apply)
  if (document.fonts?.ready)
    document.fonts.ready.then(() => sync()).catch(() => {})

  return () => {
    cancelRetry()
    detach()
    bag.dispose()
  }
}
