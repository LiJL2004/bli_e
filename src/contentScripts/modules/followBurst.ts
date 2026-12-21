/**
 * 空间页 Banner 上「关注」键的关注 / 取消关注反馈：弹跳 + 彩虹扫光 + 一圈彩色微粒。
 *
 * 播放页那一套在 videoUi.ts / videoUi.css（v035 做的），这里是把同一份观感搬到
 * `space.bilibili.com` —— 两页的按钮不是同一个组件（那边 `.follow-btn` + `.not-follow`，
 * 这边 `.space-follow-btn` + `.gray`），选择器一条都对不上，所以代码照抄一份、
 * 样式在 followBurst.css。**改时长 / 颜色 / 粒子数时两边一起改。**
 *
 * 真实 DOM（已登录实测 space.bilibili.com/{mid}）：
 *   .space-head-follow.b-follow
 *     └── .follow-btn > .menu-popover > .follow-btn-wrapper
 *           └── .space-follow-btn       ← 未关注；已关注追加 `.gray`、文字变「已关注」
 *   **点已关注那颗是直接取关，没有二次确认菜单**（`.menu-popover` 里的插槽是空的）。
 *
 * ## 为什么是「点击即播」而不是「等状态变化再播」
 *
 * v056 第一版是等 `.gray` 冒出来才播，实测延迟非常明显 —— 真机上量到：
 *
 *   t=0      点击
 *   t=155ms  B 站重渲染按钮（状态还没变）
 *   t=1040ms `.gray` 出现（接口往返）
 *   t=1394ms 我们轮询发现 → 才开始播
 *
 * 用户点完要等 1.4 秒才看到动效，等于「点了没反应」。所以改成**点击当帧就播**，
 * 状态观察退化成兜底（只负责键盘 / 脚本触发这类我们没抓到的点击）。
 *
 * 代价是乐观反馈：接口失败时已经播过了。关注这种操作失败率极低，而「点了没反应」
 * 比「偶尔白开心一下」糟糕得多 —— 这是用户明确要求的取舍。
 *
 * ## 两个方向给不同强度的反馈
 *
 * 关注 → 弹跳 + 彩虹 + 粒子（庆祝）；取消关注 → 只弹跳。
 * 取关是「安静」的操作，给它撒彩带语义不对，但同样需要当帧有反馈。
 */
import { prefersReducedMotion } from './designTokens'
import burstCss from './followBurst.css?inline'

const HOST = 'space.bilibili.com'
const BTN = '.space-follow-btn'
const STYLE_ID = 'bili-elite-follow-burst'
/** 播放中挂在按钮上的类名（样式在 followBurst.css） */
const BURST = 'blie-fb-playing'
/** 与 BURST 同时挂上，用来关掉彩虹（取关只弹跳） */
const QUIET = 'blie-fb-quiet'
/** 轮询间隔：只作为兜底，延迟多少都不影响手感（点击那条是当帧播的） */
const POLL_MS = 400
/**
 * 乐观反馈的有效期：点击时记下「我预期会变成什么」，状态真的变了就把它消费掉，
 * 免得兜底那条再播一遍。超过这个时间还没变（接口失败 / 被拦）就当作废，
 * 否则之后一次真正的关注会被它吞掉。
 */
const EXPECT_TTL = 3000
/** 与 videoUi.css 同一组配色，两边一起改 */
const SPARK_COLORS = ['#ff0033', '#ff6b00', '#ffd500', '#00e676', '#00b0ff', '#aa00ff', '#ff4081', '#18ffff']

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID))
    return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = burstCss
  // document_start 时 <head> 可能还没解析出来，退到 <html> 上也能生效
  ;(document.head || document.documentElement).appendChild(style)
}

/** 已关注 = 带 `.gray`（B 站用这个类名切换，实测自 `space-follow-btn gray`） */
function isFollowed(el: Element | null): boolean {
  return !!el && el.classList.contains('gray')
}

/** 播一次：加类名（弹跳，celebrate 时再带扫光）+ 可选地在按钮中心炸 10 颗粒子 */
function play(btn: HTMLElement, timers: Set<number>, celebrate: boolean): void {
  // 减弱动态效果：整段跳过（不是把时长调短），连粒子节点都不建
  if (prefersReducedMotion())
    return

  // 先摘再强制重排：连着点两次也能重新播
  btn.classList.remove(BURST, QUIET)
  void btn.offsetWidth
  if (!celebrate)
    btn.classList.add(QUIET)
  btn.classList.add(BURST)
  // 600 而不是 580：两条动画都是 580ms，留 20ms 余量再摘类，否则会停在最后一帧。
  // **改 followBurst.css 里那两条 animation 的时长必须同步这个数。**
  const t = window.setTimeout(() => {
    btn.classList.remove(BURST, QUIET)
    timers.delete(t)
  }, 600)
  timers.add(t)

  if (!celebrate)
    return

  const rect = btn.getBoundingClientRect()
  const cx = rect.left + rect.width / 2
  const cy = rect.top + rect.height / 2
  const host = document.body || document.documentElement
  for (let i = 0; i < 10; i++) {
    const angle = (Math.PI * 2 * i) / 10 + (Math.random() - 0.5) * 0.3
    const dist = 30 + Math.random() * 18
    const dot = document.createElement('span')
    dot.className = 'blie-fb-spark'
    dot.style.left = `${cx - 3}px`
    dot.style.top = `${cy - 3}px`
    dot.style.background = SPARK_COLORS[i % SPARK_COLORS.length]
    dot.style.setProperty('--tx', `${Math.cos(angle) * dist}px`)
    dot.style.setProperty('--ty', `${Math.sin(angle) * dist}px`)
    dot.addEventListener('animationend', () => dot.remove(), { once: true })
    host.appendChild(dot)
  }
}

/** 根据按钮真实文案同步 data-blie-followed，解决 B 站文案先于 `.gray` 约 900ms 切换导致的闪色 */
function syncFollowStateAttr(btn: Element | null): boolean {
  if (!(btn instanceof HTMLElement))
    return false
  const txt = (btn.textContent || '').trim()
  const followed = txt.includes('已关注') || txt.includes('互相关注')
  const val = followed ? '1' : '0'
  if (btn.dataset.blieFollowed !== val)
    btn.dataset.blieFollowed = val
  return followed
}

export function setupFollowBurst(): () => void {
  if (location.hostname !== HOST)
    return () => {}

  ensureStyle()

  const timers = new Set<number>()
  let lastPlayAt = 0
  /** 当前盯着的按钮。Vue 换节点后它会变，变了就重记基线（不算一次状态变化） */
  let watched: HTMLElement | null = null
  let wasFollowed = false
  /** 点击时记下的预期结果 + 有效期，用来消费掉兜底那条 */
  let expect: 'follow' | 'unfollow' | null = null
  let expectUntil = 0

  let btnMo: MutationObserver | null = null
  const watchBtnText = (btn: HTMLElement | null) => {
    btnMo?.disconnect()
    btnMo = null
    if (!btn)
      return
    syncFollowStateAttr(btn)
    btnMo = new MutationObserver(() => syncFollowStateAttr(btn))
    btnMo.observe(btn, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class'] })
  }

  const playOnce = (btn: HTMLElement, celebrate: boolean) => {
    const now = performance.now()
    if (now - lastPlayAt < 400)
      return
    lastPlayAt = now
    play(btn, timers, celebrate)
  }

  const currentBtn = () => document.querySelector<HTMLElement>(BTN)

  let pollTimer: number | null = null
  const stopPoll = () => {
    if (pollTimer === null)
      return
    window.clearInterval(pollTimer)
    pollTimer = null
  }
  const startPoll = () => {
    if (pollTimer !== null)
      return
    pollTimer = window.setInterval(scan, POLL_MS)
  }

  // ① 主路径：点击当帧就播，不等接口；仅在点击后的 EXPECT_TTL 窗口内短时轮询兜底
  const onClick = (e: Event) => {
    const target = e.target as Element | null
    const btn = target?.closest?.(BTN) as HTMLElement | null
    if (!btn)
      return
    const followed = isFollowed(btn)
    // 已关注那颗点下去是直接取关，所以两个方向都立刻给反馈
    playOnce(btn, !followed)
    expect = followed ? 'unfollow' : 'follow'
    expectUntil = performance.now() + EXPECT_TTL
    startPoll()
  }
  document.addEventListener('click', onClick, true)

  // ② 短时兜底：仅在点击后的 EXPECT_TTL 窗口内运行，确认消费或超时即停，避免空间页常驻轮询
  function scan() {
    if (document.hidden)
      return
    const btn = currentBtn()
    if (btn !== watched) {
      // 换节点只重记基线。**不清 expect**：B 站在请求途中就会重渲染一次按钮
      // （实测 t=155ms），清掉的话接口回来时兜底那条会再播一遍
      watched = btn
      wasFollowed = isFollowed(btn)
      watchBtnText(btn)
      if (!expect)
        stopPoll()
      return
    }
    if (!btn) {
      if (!expect || performance.now() > expectUntil) {
        expect = null
        stopPoll()
      }
      return
    }
    syncFollowStateAttr(btn)
    if (expect && performance.now() > expectUntil) {
      expect = null
      stopPoll()
    }

    const now = isFollowed(btn)
    if (now === wasFollowed)
      return

    // 状态真的变了：这次变化如果是点击那条预期过的，说明反馈已经给过，只消费不重播
    if (expect === (now ? 'follow' : 'unfollow')) {
      expect = null
      stopPoll()
    }
    else {
      playOnce(btn, now)
    }
    wasFollowed = now
  }

  const onPageHide = () => stopPoll()
  window.addEventListener('pagehide', onPageHide)

  // 首帧先记一次基线，别把「进页面时已经关注了」当成刚关注
  scan()

  // 空间页顶部可能异步挂载按钮：短监听直到绑上 .space-follow-btn 即停
  const rootMo = new MutationObserver(() => {
    const btn = currentBtn()
    if (btn && btn !== watched) {
      watched = btn
      wasFollowed = isFollowed(btn)
      watchBtnText(btn)
    }
  })
  rootMo.observe(document.documentElement, { childList: true, subtree: true })

  return () => {
    document.removeEventListener('click', onClick, true)
    window.removeEventListener('pagehide', onPageHide)
    stopPoll()
    btnMo?.disconnect()
    rootMo.disconnect()
    timers.forEach(t => window.clearTimeout(t))
    timers.clear()
  }
}
