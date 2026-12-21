import { get, onConfigChange } from '../config'
import { prefersReducedMotion } from './designTokens'
import { installRipple } from './ripple'
import videoUiCss from './videoUi.css?inline'

/**
 * 播放页 UI 精修（交付模块骨架，2026-12-03）。
 *
 * 职责：**注入 videoUi.css** + **在 <html> 上挂一个根类** + 四个纯视觉的小钩子。
 *
 * 为什么要有独立的根类 `bili-elite-vb-ui`：
 *   1. videoBeta.css 里那些规则动辄 `html.bili-elite-video-beta:not(...) #id` 三四级特异性，
 *      同优先级靠"后注入"是压不过去的；多一个类就天然高一级，不用满地 !important；
 *   2. 出问题（或者设计没过）时，摘掉这一个类就能整份回滚，文件可以留着；
 *   3. 它同时也是"这套样式只在播放页生效"的闸门。
 *
 * 注入顺序：index.ts 里排在 setupVideoBeta() **之后**，才能覆盖它。
 *
 * 四个钩子都只读 DOM、只加类名，**不拦 B 站的点击与请求**：
 *   · watchActivate —— 点赞 / 投币 / 收藏变成 `.on` / `.toolbar-on` 的那一下补一次弹跳；
 *   · setupFollowFeedback —— 关注键：点击兜底 + `.not-follow` 被摘掉（= 接口成功）时放扫光 + 微粒；
 *   · watchChecks   —— 收藏夹 / 投币弹窗的复选框里塞一个 SVG 对号，供 CSS 画描边；
 *   · watchAddGroup —— 「新建收藏夹」表单收起、按钮回来的那一帧补 `.is-collapsing`，
 *                      让 CSS 那段果冻融合（`jelly-btn-merge-in`）真正播出来。
 *
 * 减弱动态效果（v034）：三个会动的钩子都先判 `prefersReducedMotion()`，为真就不加类、
 * 不生成粒子节点 —— CSS 侧 Z10 只管「不播动画」，节点还得从源头省掉。
 */

const STYLE_ID = 'bili-elite-video-ui-style'
const ROOT = 'bili-elite-vb-ui'

/** 三颗「有状态」的按钮：只有它们的 `.on` 值得补动画（分享 / 更多没有激活态） */
const STATE_ITEMS = '.video-like, .video-coin, .video-fav'

/** 关注成功时喷出来的粒子配色（YouTube 订阅键那套彩虹） */
const SPARK_COLORS = ['#ff0033', '#ff6b00', '#ffd500', '#00e676', '#00b0ff', '#aa00ff', '#ff4081', '#18ffff']

/** 复选框里的对号。原生 `i` 只有一张背景图，没有能"画"的路径 */
const CHECK_SVG = '<svg class="blie-check-svg" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8.4L6.6 11.8L12.8 4.4"/></svg>'

/**
 * 和 videoBeta.ts 的 isVideoPage() 必须**一模一样**：
 * 播放列表页 `/list/ml…`（收藏夹「播放全部」）也是同一套排版。
 * 两边判定不一致，就会出现"布局是新的、你的精修没生效"。
 */
export function isVideoUiPage(): boolean {
  if (location.hostname !== 'www.bilibili.com')
    return false
  const path = location.pathname
  return path.startsWith('/video/') || path.startsWith('/list/')
}

function ensureStyle() {
  if (document.getElementById(STYLE_ID))
    return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = videoUiCss
  // document_start 时 head 可能还是 null，抛一次错会把后面的 setup 全带掉
  ;(document.head || document.documentElement).appendChild(style)
}

/** 样式表常驻，根类跟着「播放页优化」开关走：关掉开关 = 这套精修整体失效 */
function applyRoot() {
  document.documentElement.classList.toggle(ROOT, get('videoBeta'))
}

/**
 * 等某个节点渲染出来再挂监听。
 *
 * setupVideoUi() 在 document_start 就跑，那时操作栏、UP 卡都还不存在，
 * 直接 querySelector 一定拿不到（拿到 null 就等于这个功能静默失效）。
 * 所以先盯 `<html>` 的子树，命中之后立刻断开，换成只盯那一小块的观察器。
 */
function whenReady(selector: string, start: (el: HTMLElement) => () => void): () => void {
  const hit = document.querySelector<HTMLElement>(selector)
  if (hit)
    return start(hit)

  let stop: (() => void) | null = null
  const ob = new MutationObserver(() => {
    const el = document.querySelector<HTMLElement>(selector)
    if (!el)
      return
    ob.disconnect()
    stop = start(el)
  })
  ob.observe(document.documentElement, { childList: true, subtree: true })

  return () => {
    ob.disconnect()
    stop?.()
  }
}

/** 读一次「当前是不是激活态」，写进 dataset 当下次比较的基准 */
function readActive(el: HTMLElement): boolean {
  return el.classList.contains('on') || el.classList.contains('toolbar-on')
}

/**
 * 激活瞬间补一次弹跳 + 爆发光环。
 *
 * 只盯 `.on` / `.toolbar-on` 的**变化**：B 站点赞失败（未登录、被风控）时类名不会变，
 * 动画自然也不会播 —— 不会出现"动画演完了但没点上"的假反馈。
 */
function watchActivate(toolbar: HTMLElement): () => void {
  const timers = new Set<number>()

  // 进来先对一次基准：已经点过赞的页面，不该在第一次无关的类名变动时突然弹一下
  toolbar.querySelectorAll<HTMLElement>(STATE_ITEMS).forEach((el) => {
    el.dataset.blieOn = readActive(el) ? '1' : ''
  })

  const ob = new MutationObserver((records) => {
    for (const r of records) {
      const el = r.target as HTMLElement
      if (!el.matches?.(STATE_ITEMS))
        continue
      const on = readActive(el)
      // dataset 写的是 `data-blie-*`，不在 attributeFilter 里，不会自己触发自己
      if (on === (el.dataset.blieOn === '1'))
        continue
      el.dataset.blieOn = on ? '1' : ''
      // 减弱动态效果：类名照旧对齐（dataset 要跟得上），只是不播那一下弹跳
      if (!on || prefersReducedMotion())
        continue
      // 先摘再强制重排：取消赞之后马上再点，也能重新播一遍
      el.classList.remove('is-animating')
      void el.offsetWidth
      el.classList.add('is-animating')
      const t = window.setTimeout(() => {
        el.classList.remove('is-animating')
        timers.delete(t)
      }, 560)
      timers.add(t)
    }
  })
  ob.observe(toolbar, { subtree: true, attributes: true, attributeFilter: ['class'] })

  return () => {
    ob.disconnect()
    timers.forEach(t => window.clearTimeout(t))
    timers.clear()
  }
}

/** 关注成功：按钮中心炸开一圈彩色微粒（节点用完即删，不留在 DOM 里） */
function playSubscribe(btn: HTMLElement, timers: Set<number>) {
  // 减弱动态效果：整段跳过（不是把时长调短），连粒子节点都不建
  if (prefersReducedMotion())
    return

  btn.classList.remove('is-subscribing')
  void btn.offsetWidth
  btn.classList.add('is-subscribing')
  // 600 而不是原来的 660（v034）：扫光和弹跳都收到 580ms 了，留 20ms 余量就够。
  // **改 videoUi.css 里那两条 animation 的时长必须同步这个数**，否则动画播到一半被摘类会定住。
  const t = window.setTimeout(() => {
    btn.classList.remove('is-subscribing')
    timers.delete(t)
  }, 600)
  timers.add(t)

  const rect = btn.getBoundingClientRect()
  const cx = rect.left + rect.width / 2
  const cy = rect.top + rect.height / 2
  for (let i = 0; i < 10; i++) {
    const angle = (Math.PI * 2 * i) / 10 + (Math.random() - 0.5) * 0.3
    const dist = 30 + Math.random() * 18
    const dot = document.createElement('span')
    dot.className = 'blie-sub-spark'
    dot.style.left = `${cx - 3}px`
    dot.style.top = `${cy - 3}px`
    dot.style.background = SPARK_COLORS[i % SPARK_COLORS.length]
    dot.style.setProperty('--tx', `${Math.cos(angle) * dist}px`)
    dot.style.setProperty('--ty', `${Math.sin(angle) * dist}px`)
    dot.addEventListener('animationend', () => dot.remove(), { once: true })
    document.body.appendChild(dot)
  }
}

/** 面板里那颗关注键现在是不是「未关注」（按钮不在就当成已关注，免得误播） */
function readNotFollow(panel: HTMLElement): boolean {
  const btn = panel.querySelector<HTMLElement>('.upinfo-btn-panel .follow-btn')
  return !!btn?.classList.contains('not-follow')
}

/**
 * 关注键的反馈：**点击即播 + 状态变化兜底**，两条路去重。
 *
 * v035 之前只盯按钮自己的 `class` 变化，实测会「完全看不到动效」，原因有三层：
 *   1. 观察器绑在**某一个具体的按钮节点**上，Vue 重渲染 UP 卡（关注后粉丝数要变）会把节点换掉，
 *      换掉之后那个观察器盯的是一棵已经脱离文档的树 —— 永远收不到；
 *   2. B 站改类名要等接口回来（实测 300~800ms），接口慢的时候用户已经觉得「没反应」；
 *   3. 关注键在 `not-follow` 之外还会被 B 站换成 `following`（同一节点、类名整组换），
 *      只要观察目标选错就完全静默。
 *
 * 所以改成两层：
 *   · **点击**（捕获阶段委托在 document 上）：命中未关注的按钮就先记一笔，300ms 内没等到状态变化
 *     也补播一次 —— 保证「点了必有反馈」，和 demo 一致；
 *   · **状态**：观察整个 `.up-panel-container` 子树（节点被换掉也能跟上），
 *     检测到 `not-follow` 被摘掉就立刻播，并撤掉上面那个 300ms 的兜底。
 *
 * 两层都走 `play()`，用 `lastPlayAt` 去重（400ms 内只播一次），不会出现「播两遍」。
 * 减弱动态效果时 `playSubscribe` 自己会 return，这里只负责不重复调度。
 */
function setupFollowFeedback(panel: HTMLElement): () => void {
  const timers = new Set<number>()
  let pendingTimer = 0
  let lastPlayAt = 0
  let wasNotFollow = readNotFollow(panel)

  const play = (btn: HTMLElement) => {
    const now = performance.now()
    if (now - lastPlayAt < 400)
      return
    lastPlayAt = now
    playSubscribe(btn, timers)
  }

  const currentBtn = () => panel.querySelector<HTMLElement>('.upinfo-btn-panel .follow-btn')

  // ① 点击兜底：B 站要等接口，接口慢 / 被拦 / 节点被换都会让「等类名」看起来像没反应
  const onClick = (e: Event) => {
    const target = e.target as Element | null
    const btn = target?.closest?.('.upinfo-btn-panel .follow-btn') as HTMLElement | null
    if (!btn || !panel.contains(btn))
      return
    // 只有「未关注 → 关注」这个方向有动效；点已关注那颗是下拉菜单，不该放烟花
    if (!btn.classList.contains('not-follow'))
      return
    if (pendingTimer)
      window.clearTimeout(pendingTimer)
    pendingTimer = window.setTimeout(() => {
      pendingTimer = 0
      const cur = currentBtn()
      if (cur && !cur.classList.contains('not-follow'))
        play(cur)
      // 还是 not-follow：接口失败或还在路上 —— 不播，别给假反馈
    }, 300)
  }
  document.addEventListener('click', onClick, true)

  // ② 状态兜底：覆盖「点击没被我们抓到但状态变了」（键盘、脚本触发、B 站自己改）
  const check = () => {
    const btn = currentBtn()
    if (!btn) {
      wasNotFollow = false
      return
    }
    const now = btn.classList.contains('not-follow')
    if (wasNotFollow && !now) {
      if (pendingTimer) {
        window.clearTimeout(pendingTimer)
        pendingTimer = 0
      }
      play(btn)
    }
    wasNotFollow = now
  }
  const ob = new MutationObserver(check)
  // 子树 + class：节点被 Vue 换掉时 `childList` 会先报，`check` 重新查询就能拿到新按钮
  ob.observe(panel, { subtree: true, attributes: true, attributeFilter: ['class'], childList: true })

  return () => {
    document.removeEventListener('click', onClick, true)
    ob.disconnect()
    if (pendingTimer)
      window.clearTimeout(pendingTimer)
    timers.forEach(t => window.clearTimeout(t))
    timers.clear()
  }
}

function scanChecks(root: ParentNode) {
  root.querySelectorAll<HTMLElement>('label > i:not(.personal)').forEach((i) => {
    if (i.querySelector('.blie-check-svg'))
      return
    i.insertAdjacentHTML('beforeend', CHECK_SVG)
  })
}

/**
 * 给复选框补 SVG 对号。
 *
 * 弹窗是每次打开重新渲染的（Vue 重建列表），所以两层都要盯：
 * 外层盯 `body` 的直接子节点等弹窗出现，内层盯弹窗子树等列表重渲染。
 * 只盯直接子节点是有意的 —— 盯 body 全子树在 B 站上等于每秒几百次回调。
 *
 * 入参是 body 本身而不是在里面现取：这个函数在 document_start 就会跑，
 * 那时 `document.body` 还是 null，直接 observe(null) 会抛错把后面的 setup 全带掉。
 */
function watchChecks(body: HTMLElement): () => void {
  const dialogs = new Set<Element>()
  const rescan = () => dialogs.forEach(d => scanChecks(d))
  const inner = new MutationObserver(rescan)

  const attach = (el: Element) => {
    if (dialogs.has(el))
      return
    dialogs.add(el)
    scanChecks(el)
    inner.observe(el, { childList: true, subtree: true })
  }

  body.querySelectorAll('.bili-dialog-m').forEach(attach)
  const ob = new MutationObserver(() => {
    body.querySelectorAll('.bili-dialog-m').forEach(attach)
  })
  ob.observe(body, { childList: true })

  return () => {
    ob.disconnect()
    inner.disconnect()
    dialogs.clear()
  }
}

/**
 * 盯「+ 新建收藏夹」：收起时补 `.is-collapsing`，并给「两颗胶囊向中间融合」放一个替身。
 *
 * 为什么非要 JS：`.add-btn` 是被 Vue 用 `v-if` 换掉的（点开 → 换成 `form.input-group`，
 * 提交 / 失焦 / Esc → 换回来）。CSS 没有「元素重新出现」这种选择器，
 * 所以那段果冻融合（`jelly-btn-merge-in`）只能靠一帧类名触发 —— 没有它，那条 keyframes
 * 就是死代码（v034 之前确实一直没播过）。
 *
 * **融合那一段为什么还要克隆**（v035）：demo 里两颗胶囊是「向内挤压、变宽、淡出」，
 * 而 B 站收起时 form 已经被 Vue 删掉了 —— 节点都不在了，CSS 动画无从播起。
 * 所以在 form 还在的时候就留一份快照（rect + 克隆节点），收起那一刻把克隆按原位置
 * 钉在弹窗里播 `jelly-left-fuse` / `jelly-right-fuse`，播完自己删。替身带 `.blie-fuse-ghost`，
 * 下面所有「表单在不在」的判定都要把它排除，否则它会把自己当成「又展开了」。
 *
 * 判据是 **`editing: true → false`**，不是「点了按钮」：收起也可能是失焦、提交或按 Esc，
 * 那几条路径都不经过我们的点击。状态存 WeakMap（键是 `.add-group` 节点，弹窗被 Vue
 * 重建时自动回收，不用手动清）。
 */
function watchAddGroup(body: HTMLElement): () => void {
  const dialogs = new Set<Element>()
  const editingState = new WeakMap<Element, boolean>()
  const collapseTimers = new Map<Element, number>()
  /** 表单还在时的快照：收起那一刻它已经被删了，只能靠这份克隆去播「融合」 */
  const formSnapshots = new WeakMap<Element, { rect: DOMRect, clone: HTMLElement }>()

  const playFuse = (group: HTMLElement) => {
    const snap = formSnapshots.get(group)
    if (!snap)
      return
    const { rect, clone } = snap
    // 量不出来（还没排版 / 已经滚出视口）就不做，宁可只播按钮回弹，也别在错的位置糊一块
    if (rect.width <= 0 || rect.height <= 0)
      return

    const ghost = clone.cloneNode(true) as HTMLElement
    ghost.classList.add('blie-fuse-ghost')
    ghost.setAttribute('aria-hidden', 'true')
    // 用 absolute + 相对 `.add-group` 的坐标，**不能用 fixed**：
    // 弹窗自己有 `animation: yt-dialog-in ... forwards`，终态留着 `transform`，
    // 那会让所有 fixed 后代以弹窗为包含块 —— fixed 坐标会整体偏一段。
    const groupRect = group.getBoundingClientRect()
    // 尺寸必须带 `important`：form 自己那条 `height: 42px !important` 会压掉普通内联值
    ghost.style.setProperty('left', `${rect.left - groupRect.left}px`, 'important')
    ghost.style.setProperty('top', `${rect.top - groupRect.top}px`, 'important')
    ghost.style.setProperty('width', `${rect.width}px`, 'important')
    ghost.style.setProperty('height', `${rect.height}px`, 'important')
    // 融合时文字本来就要透明（见 keyframes 里的 color: transparent），先清掉 value，
    // 免得替身露出半截刚输入的字
    ghost.querySelectorAll('input').forEach((input) => {
      (input as HTMLInputElement).value = ''
    })

    group.appendChild(ghost)
    const kill = () => ghost.remove()
    ghost.addEventListener('animationend', kill, { once: true })
    // 动画被系统关掉 / 被别的东西打断时 animationend 不会来，兜一层
    window.setTimeout(kill, 900)
  }

  const syncGroups = (dialog: Element) => {
    dialog.querySelectorAll<HTMLElement>('.collection-m-exp .add-group').forEach((group) => {
      // 排除替身：它也是 form.input-group，算进来的话收起会变成死循环
      const form = group.querySelector<HTMLElement>('form.input-group:not(.blie-fuse-ghost)')
      const hasForm = !!form
      const hasBtn = !!group.querySelector('.add-btn')
      const prevEditing = editingState.get(group) ?? false

      if (form) {
        // 每次同步都刷新快照：用户可能改了输入、窗口可能变宽
        formSnapshots.set(group, { rect: form.getBoundingClientRect(), clone: form.cloneNode(true) as HTMLElement })
      }

      // 减弱动态效果：只更新状态，不加类、不造替身
      if (prevEditing && !hasForm && hasBtn && !prefersReducedMotion()) {
        // **先落状态再动手**：下面 append 替身会立刻再触发一次本回调，
        // 那时如果状态还是 true，就会无限造替身
        editingState.set(group, false)

        playFuse(group)

        const prevTimer = collapseTimers.get(group)
        if (prevTimer !== undefined)
          window.clearTimeout(prevTimer)

        // 先摘再强制重排：连着收起两次也能重新播一遍（和 watchActivate 同一个套路）
        group.classList.remove('is-collapsing')
        void group.offsetWidth
        group.classList.add('is-collapsing')

        // 700ms：融合动画是 520ms + 140ms 延迟 = 660ms 收尾，留 40ms 余量
        const t = window.setTimeout(() => {
          group.classList.remove('is-collapsing')
          collapseTimers.delete(group)
        }, 700)
        collapseTimers.set(group, t)
      }

      editingState.set(group, hasForm)
    })
  }

  const inner = new MutationObserver(() => {
    dialogs.forEach(d => syncGroups(d))
  })

  const attach = (el: Element) => {
    if (dialogs.has(el))
      return
    dialogs.add(el)
    syncGroups(el)
    inner.observe(el, { childList: true, subtree: true })
  }

  body.querySelectorAll('.bili-dialog-m').forEach(attach)
  const ob = new MutationObserver(() => {
    body.querySelectorAll('.bili-dialog-m').forEach(attach)
  })
  ob.observe(body, { childList: true })

  return () => {
    ob.disconnect()
    inner.disconnect()
    collapseTimers.forEach(t => window.clearTimeout(t))
    collapseTimers.clear()
    dialogs.clear()
  }
}

/**
 * 把「稿件举报」和「记笔记」集成进「⋮」悬停菜单。
 *
 * 原生 Vue 节点留在 `.video-toolbar-right` 原位（不移动、不拆 DOM，避免破坏 Vue patch
 * 以及影响挂载在记笔记按钮内部的 `.note-pc` 面板），只由 CSS 把外层按钮收成 0×0；
 * 这里往「⋮」浮层列表里补两个样式对齐 `.dropdown-item` 的代理条目，点击时转发 `.click()`
 * 给对应的原生触发元素，保证原生弹窗与记笔记面板都能正常唤起。
 */
const MORE_PROXY_CLASS = 'blie-more-proxy-item'
/** 兜底图标 = B 站原生工具栏图标（24 viewBox、currentColor 实心填充）。以前是细线描边 SVG，
 *  塞进 20×20 里比「用手机看 / 稍后再看」的实心图标视觉上小一圈、也细一档。 */
const MORE_PROXY_NOTE_SVG = '<svg class="video-toolbar-item-icon" width="24" height="24" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" clip-rule="evenodd" d="M6.75 10C6.75 9.58579 7.08579 9.25 7.5 9.25H16.5C16.9142 9.25 17.25 9.58579 17.25 10C17.25 10.4142 16.9142 10.75 16.5 10.75H7.5C7.08579 10.75 6.75 10.4142 6.75 10Z"></path> <path fill-rule="evenodd" clip-rule="evenodd" d="M6.75 14C6.75 13.5858 7.08579 13.25 7.5 13.25H13C13.4142 13.25 13.75 13.5858 13.75 14C13.75 14.4142 13.4142 14.75 13 14.75H7.5C7.08579 14.75 6.75 14.4142 6.75 14Z"></path> <path fill-rule="evenodd" clip-rule="evenodd" d="M12 5.25C9.48998 5.25 7.29811 5.3777 5.75109 5.50315C4.79223 5.58091 4.05407 6.31053 3.96899 7.25687C3.85555 8.51874 3.75 10.1822 3.75 12C3.75 13.8178 3.85555 15.4813 3.96899 16.7431C4.05408 17.6895 4.79214 18.4191 5.75095 18.4968C7.17292 18.6122 9.14013 18.7294 11.3987 18.7476C11.951 18.752 12.3951 19.2033 12.3906 19.7556C12.3862 20.3079 11.9349 20.752 11.3826 20.7475C9.06584 20.7289 7.04905 20.6087 5.58929 20.4903C3.67182 20.3348 2.15034 18.8499 1.97703 16.9222C1.8597 15.6172 1.75 13.892 1.75 12C1.75 10.108 1.8597 8.38283 1.97703 7.07779C2.15034 5.15 3.67203 3.66518 5.58944 3.50969C7.17721 3.38094 9.42438 3.25 12 3.25C14.5759 3.25 16.8232 3.38096 18.411 3.50973C20.3281 3.6652 21.8497 5.14946 22.0231 7.07716C22.1127 8.07392 22.1977 9.31512 22.233 10.6888C22.2471 11.2409 21.811 11.6999 21.2589 11.7141C20.7068 11.7282 20.2478 11.2921 20.2336 10.74C20.1997 9.41683 20.1177 8.21901 20.0311 7.25626C19.946 6.31026 19.2081 5.58094 18.2494 5.50319C16.7023 5.37772 14.5103 5.25 12 5.25Z"></path> <path fill-rule="evenodd" clip-rule="evenodd" d="M18.2557 13.3102C19.0368 12.5292 20.3031 12.5292 21.0841 13.3102L22.4983 14.7244C23.2794 15.5055 23.2794 16.7718 22.4983 17.5528L18.5486 21.5026C18.1735 21.8777 17.6648 22.0884 17.1344 22.0884L15.0702 22.0884C14.3246 22.0884 13.7202 21.484 13.7202 20.7384V18.6742C13.7202 18.1437 13.9309 17.635 14.306 17.26L18.2557 13.3102ZM21.0841 16.1386L19.6699 14.7244L15.7202 18.6742L15.7202 20.0884L17.1344 20.0884L21.0841 16.1386Z"></path></svg>'
const MORE_PROXY_COMPLAINT_SVG = '<svg class="video-toolbar-item-icon" width="24" height="24" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" clip-rule="evenodd" d="M9.40194 3.75C10.5566 1.74999 13.4434 1.75001 14.5981 3.75L21.7428 16.125C22.8975 18.125 21.4541 20.625 19.1447 20.625H4.8553C2.5459 20.625 1.10253 18.125 2.25723 16.125L9.40194 3.75ZM12.866 4.75C12.4811 4.08333 11.5189 4.08333 11.134 4.75L3.98928 17.125C3.60438 17.7917 4.08551 18.625 4.8553 18.625H19.1447C19.9145 18.625 20.3957 17.7917 20.0108 17.125L12.866 4.75Z"></path> <path fill-rule="evenodd" clip-rule="evenodd" d="M12 8C12.4142 8 12.75 8.33579 12.75 8.75V13.75C12.75 14.1642 12.4142 14.5 12 14.5C11.5858 14.5 11.25 14.1642 11.25 13.75V8.75C11.25 8.33579 11.5858 8 12 8Z"></path> <path fill-rule="evenodd" clip-rule="evenodd" d="M12 15.5C12.4142 15.5 12.75 15.8358 12.75 16.25V16.75C12.75 17.1642 12.4142 17.5 12 17.5C11.5858 17.5 11.25 17.1642 11.25 16.75V16.25C11.25 15.8358 11.5858 15.5 12 15.5Z"></path></svg>'

/** 同级原生 `.dropdown-item`（用手机看 / 稍后再看），排除我们自己插的代理条目 */
function getNativeMenuItem(menu: HTMLElement): HTMLElement | null {
  return menu.querySelector<HTMLElement>(`.dropdown-item:not(.${MORE_PROXY_CLASS})`)
}

function getComplaintTarget(right: HTMLElement): HTMLElement | null {
  return right.querySelector<HTMLElement>('.toolbar-right-complaint .video-complaint-inner, .toolbar-right-complaint, .video-complaint')
}

function getNoteTarget(right: HTMLElement): HTMLElement | null {
  const noteWrap = right.querySelector<HTMLElement>('.toolbar-right-note, .video-note')
  if (!noteWrap)
    return null
  const inner = noteWrap.querySelector<HTMLElement>('.video-note-inner')
  if (inner) {
    if (inner.style.display === 'none')
      return null
    return inner
  }
  return noteWrap
}

/** 「⋮」浮层本体：关着时挂在工具栏按钮 `.video-tool-more` 里，**一打开 B 站就把它 teleport 到 <body>** */
function findMorePopover(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.video-tool-more-popover')
}

/** 原生工具栏里对应按钮的图标节点（记笔记 / 举报）。按钮可能比菜单晚渲染，所以每次同步都重新找。 */
function sourceToolbarIcon(kind: 'note' | 'complaint', right: HTMLElement): SVGElement | null {
  const target = kind === 'note' ? getNoteTarget(right) : getComplaintTarget(right)
  return target?.closest('.toolbar-right-complaint, .toolbar-right-note, .video-note')
    ?.querySelector<SVGElement>('svg.video-toolbar-item-icon, svg') ?? null
}

/** 图标当前内容的签名（挂在代理条目上）：B 站按钮 / 图标节点换新、或刚出现时据此重抄一次 */
const proxyIconSig = new WeakMap<HTMLElement, string>()

/**
 * 造代理条目的图标：优先 clone 原生工具栏那只（记笔记 / 举报，24 viewBox 实心填充），
 * 原生按钮还没渲染时退回内置的同款 SVG。**保留 `video-toolbar-item-icon` 类**，
 * 这样 B 站原生 `.video-toolbar-right-item .video-toolbar-item-icon`（20×20、margin-right 6px、
 * 宽屏 24px）直接生效，和「用手机看 / 稍后再看」的图标走同一套规则。
 */
function buildProxyIcon(kind: 'note' | 'complaint', right: HTMLElement): Element {
  const svg = sourceToolbarIcon(kind, right)
  if (svg) {
    const copy = svg.cloneNode(true) as SVGElement
    copy.removeAttribute('style')
    return copy
  }
  const tpl = document.createElement('template')
  tpl.innerHTML = kind === 'note' ? MORE_PROXY_NOTE_SVG : MORE_PROXY_COMPLAINT_SVG
  return tpl.content.firstElementChild as Element
}

function refreshProxyIcon(item: HTMLElement, kind: 'note' | 'complaint', right: HTMLElement) {
  const source = sourceToolbarIcon(kind, right)
  const sig = source ? source.outerHTML : `fallback:${kind}`
  if (proxyIconSig.get(item) === sig)
    return
  const icon = item.querySelector<SVGElement>('svg')
  if (!icon)
    return
  proxyIconSig.set(item, sig)
  icon.replaceWith(buildProxyIcon(kind, right))
}

/**
 * 代理条目 = **clone 同级原生 `.dropdown-item` 再换图标和文字**（1.3.1 v008）。
 *
 * 以前是新建 div + 读原生 computedStyle 逐项抄：B 站关着时浮层挂在工具栏里，我们自己的
 * 工具栏规则（图标 margin:0、文字 14px/500）会漏进来被抄走；一打开浮层被 teleport 到
 * `<body>`，原生恢复成 13px/400、图标 margin-right 6px，代理却还停在旧值上 —— 文字位置和
 * 字体就跟上方两项对不上了。clone 原生节点后，类名、data-v 作用域、hover（`::before`
 * 半透明遮罩）、字体、图标尺寸与间距全部继承原生，开合两态天然一致。
 */
function createMoreProxyItem(kind: 'note' | 'complaint', label: string, right: HTMLElement, menu: HTMLElement): HTMLElement | null {
  const ref = getNativeMenuItem(menu)
  if (!ref)
    return null
  const item = ref.cloneNode(true) as HTMLElement
  // 只留「图标 + 文字」，其余子节点（比如稍后再看的透明点击层 .ops-watch-later）不要
  ;[...item.children].forEach((child) => {
    if (!child.matches('svg, .video-toolbar-item-text'))
      child.remove()
  })
  item.className = `video-toolbar-right-item dropdown-item ${MORE_PROXY_CLASS}`
  item.removeAttribute('style')
  item.removeAttribute('hidden')
  item.setAttribute('role', 'button')
  item.tabIndex = 0
  item.dataset.blieAction = kind

  const icon = item.querySelector<SVGElement>('svg')
  const nextIcon = buildProxyIcon(kind, right)
  if (icon)
    icon.replaceWith(nextIcon)
  else
    item.prepend(nextIcon)

  const text = item.querySelector<HTMLElement>('.video-toolbar-item-text')
  if (text) {
    text.className = 'video-toolbar-item-text'
    text.textContent = label
  }
  else {
    const span = document.createElement('span')
    span.className = 'video-toolbar-item-text'
    span.textContent = label
    item.append(span)
  }

  const trigger = (e: Event) => {
    e.preventDefault()
    e.stopPropagation()
    const realTarget = kind === 'note' ? getNoteTarget(right) : getComplaintTarget(right)
    realTarget?.click()
  }
  item.addEventListener('click', trigger)
  item.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ')
      trigger(e)
  })
  proxyIconSig.set(item, sourceToolbarIcon(kind, right)?.outerHTML ?? `fallback:${kind}`)
  return item
}

function watchMoreMenu(toolbar: HTMLElement): () => void {
  let raf = 0
  let popTarget: HTMLElement | null = null
  let popObserver: MutationObserver | null = null

  const schedule = () => {
    if (raf)
      return
    raf = requestAnimationFrame(() => {
      raf = 0
      sync()
    })
  }

  /** 盯住浮层本体（它会从工具栏被 teleport 到 <body>，所以不能只靠工具栏的观察器） */
  const bindPopover = (pop: HTMLElement | null) => {
    if (pop === popTarget && pop?.isConnected)
      return
    popObserver?.disconnect()
    popObserver = null
    popTarget = pop
    if (!pop)
      return
    popObserver = new MutationObserver((records) => {
      for (const r of records) {
        const target = r.target as Element | null
        if (target?.closest?.(`.${MORE_PROXY_CLASS}`))
          continue
        schedule()
        return
      }
    })
    popObserver.observe(pop, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-hidden', 'style', 'class'],
    })
  }

  const sync = () => {
    const right = toolbar.querySelector<HTMLElement>('.video-toolbar-right') ?? document.querySelector<HTMLElement>('.video-toolbar-right')
    if (!right)
      return
    const pop = findMorePopover()
    bindPopover(pop)
    const menu = pop?.querySelector<HTMLElement>('.video-tool-more-dropdown') ?? null
    if (!menu)
      return
    // 原生项还没渲染出来就等下一次（浮层观察器会再叫我们）
    if (!getNativeMenuItem(menu))
      return

    const hasNote = !!getNoteTarget(right)
    const hasComplaint = !!getComplaintTarget(right)

    let noteBtn = menu.querySelector<HTMLElement>(`.${MORE_PROXY_CLASS}[data-blie-action="note"]`)
    if (!noteBtn) {
      noteBtn = createMoreProxyItem('note', '记笔记', right, menu)
      if (noteBtn)
        menu.appendChild(noteBtn)
    }
    if (noteBtn && noteBtn.hidden !== !hasNote)
      noteBtn.hidden = !hasNote

    let complaintBtn = menu.querySelector<HTMLElement>(`.${MORE_PROXY_CLASS}[data-blie-action="complaint"]`)
    if (!complaintBtn) {
      complaintBtn = createMoreProxyItem('complaint', '举报', right, menu)
      if (complaintBtn)
        menu.appendChild(complaintBtn)
    }
    if (complaintBtn && complaintBtn.hidden !== !hasComplaint)
      complaintBtn.hidden = !hasComplaint

    // 原生按钮 / 图标可能比菜单晚到 —— 每次同步都对一遍图标
    if (noteBtn)
      refreshProxyIcon(noteBtn, 'note', right)
    if (complaintBtn)
      refreshProxyIcon(complaintBtn, 'complaint', right)
  }

  sync()
  const ob = new MutationObserver((records) => {
    for (const r of records) {
      const target = r.target as Element | null
      if (target?.closest?.(`.${MORE_PROXY_CLASS}`))
        continue
      schedule()
      return
    }
  })
  ob.observe(toolbar, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['style', 'class'],
  })
  // 浮层被 teleport 到 <body> / 搬回工具栏时，body 的直接子节点会变（只看直接子节点，很便宜）
  const bodyOb = new MutationObserver(schedule)
  if (document.body)
    bodyOb.observe(document.body, { childList: true })

  return () => {
    ob.disconnect()
    bodyOb.disconnect()
    popObserver?.disconnect()
    if (raf)
      cancelAnimationFrame(raf)
    document.querySelectorAll(`.${MORE_PROXY_CLASS}`).forEach(el => el.remove())
  }
}

export function setupVideoUi(): () => void {
  if (!isVideoUiPage())
    return () => {}

  ensureStyle()
  applyRoot()

  // 「⋮」浮层里的 dropdown-item 也带 .video-toolbar-right-item，但它们是整行文字条目、
  // 不是圆胶囊（宿主没有 position: relative），涟漪不该套上去
  // 关注按钮写全 `.upinfo-btn-panel .follow-btn`：裸 `.follow-btn` 在别的页面（空间页、
  // 动态卡）也有，那些宿主没有 position: relative，涟漪会跑到最近的定位祖先上去
  const offRipple = installRipple(document, '.video-toolbar-left-item, .video-toolbar-right-item:not(.dropdown-item), .upinfo-btn-panel .follow-btn, .collection-m-exp .submit-move')
  const offActivate = whenReady('#arc_toolbar_report', watchActivate)
  const offMoreMenu = whenReady('#arc_toolbar_report, .video-toolbar-container', watchMoreMenu)
  // 关注键：观察整个 UP 卡而不是按钮本身 —— 关注成功后粉丝数会变，Vue 可能把节点整块换掉，
  // 盯着旧节点就等于静默失效（v034 的 bug 就是它）
  const offFollow = whenReady('.up-panel-container', setupFollowFeedback)
  const offChecks = whenReady('body', watchChecks)
  const offAddGroup = whenReady('body', watchAddGroup)

  const off = onConfigChange((key) => {
    if (key === 'videoBeta')
      applyRoot()
  })

  return () => {
    off()
    offRipple()
    offActivate()
    offMoreMenu()
    offFollow()
    offChecks()
    offAddGroup()
    document.documentElement.classList.remove(ROOT)
  }
}
