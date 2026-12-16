/**
 * 空间页左侧分类（视频 / 图文 / 音频、动态页「全部 / 视频」…）的纵向发光指示条 ——
 * 方案 F（Linear / Vercel 极简纵线光标）里「会滑的那一根」。
 *
 * 样式本体在 spaceOptimize.css §1.2（跟「空间页优化」开关走）；这里只做一件事：
 * 读选中项的 offsetTop / offsetHeight，写进容器的 `--blie-sidenav-y` / `--blie-sidenav-h`。
 * 写法照同目录的 spaceNav.ts（同一套时机、同一个 EventBag），差别只有两处：
 *   · 方向是纵向 —— 写 top / height，不是 left / width；
 *   · 指示条挂在 `.side-nav` 容器上而不是选中项上：它要跨项滑动，挂在项里会被
 *     `overflow: hidden`（涟漪宿主）裁掉。
 *
 * 位置更新时机：
 * - 选中项换 class：盯 `.side-nav` 子树的 class 变化（Vue 路由切换只改 class）；
 * - 指示条被重渲染踢掉、或整条侧栏被换掉（切子页会重建）：盯 <html> 的子节点增删，
 *   回调里只比一次「还是不是同一个 .side-nav」；
 * - 刚挂出来还没布局（offsetHeight 为 0）：逐帧兜底，最多约 2 秒；
 * - 窗口尺寸变化、字体晚到（行高会变）。
 *
 * 首帧带 `.is-init`：不然指示条会从最顶上「滑」到选中项。
 */
import { get, onConfigChange } from '../config'
import { EventBag } from '../eventBag'

const HOST = 'space.bilibili.com'
/** 容器：左侧分类那一列 */
const TRACK_SEL = '.side-nav'
/** 单个分类按钮 */
const ITEM_SEL = '.side-nav__item'
/** 选中态：B 站给当前项挂 .active（实测，不是 .is-active） */
const ACTIVE_SEL = '.active'
/** 指示条节点（spaceOptimize.css §1.2 的 .blie-space-sidenav-indicator） */
const IND_CLASS = 'blie-space-sidenav-indicator'
/** 首帧无过渡的标记 */
const INIT_CLASS = 'is-init'
/** 高为 0 时逐帧重试的上限（约 2 秒） */
const RETRY_FRAMES = 120

export function setupSpaceSideNav(): () => void {
  if (location.hostname !== HOST)
    return () => {}

  const bag = new EventBag()
  let track: HTMLElement | null = null
  let ind: HTMLElement | null = null
  let retryFrame = 0
  /** 上一次「整棵树找 .side-nav」的时刻：首屏 mutation 很密，不能每条都查一遍 */
  let lastProbe = 0

  /** 侧栏在位后只盯它自己的子树：选中项换 class、指示条被踢掉、B 站局部重渲染 */
  const watcher = new MutationObserver(() => sync())
  bag.observe(watcher)
  /** 从「没布局」到「有布局」时重量一次 */
  const sizeWatch = new ResizeObserver(() => sync())
  bag.add(() => sizeWatch.disconnect())

  function cancelRetry(): void {
    cancelAnimationFrame(retryFrame)
    retryFrame = 0
  }

  /** 量一次。返回「量到的尺寸是否有效」—— 还没布局时 offsetHeight 是 0，这时不能写 0 */
  function measure(): boolean {
    if (!track || !ind)
      return false
    const active = track.querySelector<HTMLElement>(`:scope > ${ITEM_SEL}${ACTIVE_SEL}`)
    if (!active || active.offsetHeight === 0)
      return false
    // 纵向偏移与高度交给 CSS 变量，驱动左侧那根 2.5px 发光条滑过去
    track.style.setProperty('--blie-sidenav-y', `${active.offsetTop}px`)
    track.style.setProperty('--blie-sidenav-h', `${active.offsetHeight}px`)
    cancelRetry()
    return true
  }

  /** 高为 0 时的兜底：逐帧重试，最多 RETRY_FRAMES 帧 */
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
    ind?.remove()
    ind = null
    // 变量留在容器上无妨，但换了一根侧栏就是新节点，顺手清掉免得下次读到旧值
    track?.style.removeProperty('--blie-sidenav-y')
    track?.style.removeProperty('--blie-sidenav-h')
  }

  /** 挂上指示条（已经挂过 / 开关关着 / 侧栏还没出来时什么都不做） */
  function attach(): void {
    if (!track || ind || !get('spaceOptimize'))
      return
    ind = document.createElement('span')
    ind.className = `${IND_CLASS} ${INIT_CLASS}`
    track.appendChild(ind)
    if (!measure())
      retry()
    // 量完再放开过渡：两帧之后去掉标记，之后的切换才会滑
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        ind?.classList.remove(INIT_CLASS)
      })
    })
  }

  /** 侧栏换了节点 / 开关变了：重新决定要不要挂指示条，并把观察器对准当前的侧栏 */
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

  // 侧栏整块被换掉时重新对位。**只在旧节点已经脱离文档时才去查询** ——
  // 空间页的动态流一直在往页面里塞卡片，若每次变动都 querySelector 一遍整棵树，
  // 滚动时会白白烧掉一条主线程（这里只比一个 isConnected）。
  //
  // 还没找到侧栏的那段时间（document_start → 视频列表渲染出来，几百毫秒）mutation 同样很密，
  // 而 `track` 是 null、上面的短路挡不住 → 加一道 120ms 的时间闸，最多每 8 帧查一次。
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
