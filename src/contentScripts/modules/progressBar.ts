/**
 * 新版进度条（1.3.0 v016 新增，v044 正式实装默认启用）：
 * 视频卡悬停预览底部的彩色进度条 + 播放器主进度条渐变。
 *
 * 1.3.0 v017：悬停预览那条进度条跟预览容器里的 `<video>` 走，每帧把 `currentTime / duration`
 * 写进宿主上的 `--blie-hover-progress`，CSS 只负责 `scaleX(var(...))`。只在有可见预览时跑 rAF，
 * 没悬停就停；媒体事件走 document 捕获（媒体事件不冒泡，但捕获能收到）。
 */
import progressBarCss from './progressBar.css?inline'

const STYLE_ID = 'bili-elite-progress-bar-style'
const ROOT = 'bili-elite-new-progress'
/** 悬停预览宿主：首页 / 搜索页是 .v-inline-player，播放页右栏是 .v-recommend-inline-player */
const PREVIEW_SELECTOR = '.v-inline-player, .v-recommend-inline-player'
const VISIBLE_HOST_SELECTOR = '.v-inline-player.visible, .v-recommend-inline-player.visible'
const VISIBLE_VIDEO_SELECTOR = '.v-inline-player.visible video, .v-recommend-inline-player.visible video'
const PROGRESS_VAR = '--blie-hover-progress'
/** 媒体事件不冒泡，所以下面统一用捕获监听挂在 document 上 */
const MEDIA_EVENTS = [
  'play',
  'playing',
  'timeupdate',
  'loadedmetadata',
  'durationchange',
  'seeking',
  'seeked',
  'pause',
  'ended',
  'emptied',
]

let enabled = false
let raf = 0

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID))
    return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = progressBarCss
  ;(document.head || document.documentElement).appendChild(style)
}

/** 把预览视频的播放进度写到宿主上；duration 还没就绪 / 直播流（Infinity）时按 0 算 */
function setProgress(video: HTMLVideoElement): void {
  const host = video.closest<HTMLElement>(PREVIEW_SELECTOR)
  if (!host)
    return
  const duration = video.duration
  const ratio = Number.isFinite(duration) && duration > 0
    ? Math.min(1, Math.max(0, video.currentTime / duration))
    : 0
  host.style.setProperty(PROGRESS_VAR, ratio.toFixed(4))
}

/** 预览收起后清掉上一次的进度，下次悬停从 0 开始，不会先闪一下旧位置 */
function clearHidden(): void {
  const hosts = document.querySelectorAll<HTMLElement>(PREVIEW_SELECTOR)
  for (let i = 0; i < hosts.length; i++) {
    if (!hosts[i].classList.contains('visible'))
      hosts[i].style.removeProperty(PROGRESS_VAR)
  }
}

/**
 * 只在有可见预览时持续跑：把当前帧的真实播放位置写上去。
 * 预览容器被摘掉 `.visible` 后下一帧自然停下，不在页面上常驻空转。
 */
function tick(): void {
  raf = 0
  if (!enabled)
    return
  const hosts = document.querySelectorAll<HTMLElement>(VISIBLE_HOST_SELECTOR)
  if (!hosts.length) {
    clearHidden()
    return
  }
  for (let i = 0; i < hosts.length; i++) {
    const video = hosts[i].querySelector<HTMLVideoElement>('video')
    if (video)
      setProgress(video)
  }
  raf = requestAnimationFrame(tick)
}

function kick(): void {
  if (!enabled || raf)
    return
  raf = requestAnimationFrame(tick)
}

function onMediaEvent(event: Event): void {
  if (!enabled)
    return
  const video = event.target as HTMLVideoElement | null
  if (!video || video.tagName !== 'VIDEO')
    return
  const host = video.closest<HTMLElement>(PREVIEW_SELECTOR)
  if (!host)
    return
  if (event.type === 'emptied') {
    host.style.removeProperty(PROGRESS_VAR)
    return
  }
  setProgress(video)
  if (!video.paused && !video.ended)
    kick()
}

/** 预览复用同一个 video、只重新挂上 `.visible` 时不会再触发 play，靠指针移动补一脚 */
function onPointerOver(): void {
  if (!enabled)
    return
  if (document.querySelector(VISIBLE_HOST_SELECTOR))
    kick()
}

const SCHEDULE_WRAP_SEL = '.bpx-player-progress-schedule-wrap'
const SCHEDULE_SEG_SEL = '.bpx-player-progress-schedule'
const SCHEDULE_CUR_SEL = '.bpx-player-progress-schedule-current'
const SCALE_X_RE = /scaleX\(\s*([+-]?\d*\.?\d+(?:e[+-]?\d+)?)\s*\)/i

interface WrapState {
  mo: MutationObserver
  ro: ResizeObserver | null
  geoDirty: boolean
  raf: number
  segLefts: number[]
  segWidths: number[]
}

const wrapStates = new Map<HTMLElement, WrapState>()
let docMo: MutationObserver | null = null
let scanRaf = 0

function readScaleX(el: HTMLElement | null): number {
  if (!el)
    return 0
  const raw = el.style.transform
  const m = raw ? SCALE_X_RE.exec(raw) : null
  if (m) {
    const v = Number.parseFloat(m[1])
    return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0
  }
  const computed = getComputedStyle(el).transform
  if (!computed || computed === 'none')
    return 0
  const mm = computed.match(/^matrix\(\s*([+-]?\d*\.?\d+(?:e[+-]?\d+)?)/)
  if (!mm)
    return 0
  const v = Number.parseFloat(mm[1])
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0
}

function syncWrap(wrap: HTMLElement, state: WrapState): void {
  state.raf = 0
  if (!enabled || !wrap.isConnected) {
    detachWrap(wrap)
    return
  }
  const segs = wrap.querySelectorAll<HTMLElement>(SCHEDULE_SEG_SEL)
  if (!segs.length)
    return
  if (state.geoDirty || state.segLefts.length !== segs.length) {
    state.geoDirty = false
    const wrapRect = wrap.getBoundingClientRect()
    state.segLefts = []
    state.segWidths = []
    if (wrapRect.width > 0) {
      for (let i = 0; i < segs.length; i++) {
        const seg = segs[i]
        const segRect = seg.getBoundingClientRect()
        const left = segRect.left - wrapRect.left
        state.segLefts.push(left)
        state.segWidths.push(segRect.width)
        seg.dataset.blieSeg = '1'
        seg.style.setProperty('--blie-prog-offset-x', `${(-left).toFixed(2)}px`)
      }
    }
  }
  // 1.3.1 v020：色带总宽取「从起点到当前播放头」的实时宽度 playedW（而不是整条视频总宽），
  // 这样无论播到 19% 还是 80%，已播放部分始终是一条完整的 蓝→绿→黄 渐变，并在章节间隙自然断开。
  let playedW = 0
  const ps: number[] = []
  for (let i = 0; i < segs.length; i++) {
    const p = readScaleX(segs[i].querySelector<HTMLElement>(SCHEDULE_CUR_SEL))
    ps.push(p)
    if (p > 0) {
      const tip = (state.segLefts[i] ?? 0) + (state.segWidths[i] ?? 0) * p
      if (tip > playedW)
        playedW = tip
    }
  }
  const totalWStr = `${Math.max(1, playedW).toFixed(2)}px`
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i]
    const clipR = ((1 - ps[i]) * 100).toFixed(3)
    seg.style.setProperty('--blie-prog-total-w', totalWStr)
    seg.style.setProperty('--blie-prog-clip-r', `${clipR}%`)
  }
}

function scheduleWrapSync(wrap: HTMLElement, geo = false): void {
  const state = wrapStates.get(wrap)
  if (!state)
    return
  if (geo)
    state.geoDirty = true
  if (!enabled || state.raf)
    return
  state.raf = requestAnimationFrame(() => syncWrap(wrap, state))
}

function detachWrap(wrap: HTMLElement): void {
  const state = wrapStates.get(wrap)
  if (!state)
    return
  wrapStates.delete(wrap)
  if (state.raf)
    cancelAnimationFrame(state.raf)
  state.mo.disconnect()
  state.ro?.disconnect()
  const segs = wrap.querySelectorAll<HTMLElement>(SCHEDULE_SEG_SEL)
  for (let i = 0; i < segs.length; i++) {
    delete segs[i].dataset.blieSeg
    segs[i].style.removeProperty('--blie-prog-total-w')
    segs[i].style.removeProperty('--blie-prog-offset-x')
    segs[i].style.removeProperty('--blie-prog-clip-r')
  }
}

function detachAllWraps(): void {
  for (const wrap of [...wrapStates.keys()])
    detachWrap(wrap)
}

function bindWrap(wrap: HTMLElement): void {
  if (wrapStates.has(wrap))
    return
  const mo = new MutationObserver((records) => {
    let geoChanged = false
    for (let i = 0; i < records.length; i++) {
      if (records[i].type === 'childList') {
        geoChanged = true
        break
      }
    }
    scheduleWrapSync(wrap, geoChanged)
  })
  mo.observe(wrap, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['style'],
  })
  let ro: ResizeObserver | null = null
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(() => scheduleWrapSync(wrap, true))
    ro.observe(wrap)
  }
  wrapStates.set(wrap, { mo, ro, geoDirty: true, raf: 0, segLefts: [], segWidths: [] })
  scheduleWrapSync(wrap, true)
}

function scanAllWraps(): void {
  scanRaf = 0
  if (!enabled)
    return
  for (const wrap of [...wrapStates.keys()]) {
    if (!wrap.isConnected)
      detachWrap(wrap)
  }
  const found = document.querySelectorAll<HTMLElement>(SCHEDULE_WRAP_SEL)
  for (let i = 0; i < found.length; i++)
    bindWrap(found[i])
}

function scheduleScan(): void {
  if (!enabled || scanRaf)
    return
  scanRaf = requestAnimationFrame(scanAllWraps)
}

function attach(): void {
  if (enabled)
    return
  enabled = true
  for (const type of MEDIA_EVENTS)
    document.addEventListener(type, onMediaEvent, true)
  document.addEventListener('pointerover', onPointerOver, { passive: true })
  window.addEventListener('resize', onWinResize, { passive: true })
  // 开关打开时可能正悬停在某张卡上：立刻补一次
  const videos = document.querySelectorAll<HTMLVideoElement>(VISIBLE_VIDEO_SELECTOR)
  for (let i = 0; i < videos.length; i++) {
    setProgress(videos[i])
    if (!videos[i].paused && !videos[i].ended)
      kick()
  }
  scanAllWraps()
  docMo = new MutationObserver(() => scheduleScan())
  docMo.observe(document.documentElement, { childList: true, subtree: true })
}

function onWinResize(): void {
  for (const wrap of wrapStates.keys())
    scheduleWrapSync(wrap, true)
}

function detach(): void {
  if (!enabled)
    return
  enabled = false
  for (const type of MEDIA_EVENTS)
    document.removeEventListener(type, onMediaEvent, true)
  document.removeEventListener('pointerover', onPointerOver)
  window.removeEventListener('resize', onWinResize)
  if (raf) {
    cancelAnimationFrame(raf)
    raf = 0
  }
  if (scanRaf) {
    cancelAnimationFrame(scanRaf)
    scanRaf = 0
  }
  if (docMo) {
    docMo.disconnect()
    docMo = null
  }
  detachAllWraps()
  const hosts = document.querySelectorAll<HTMLElement>(PREVIEW_SELECTOR)
  for (let i = 0; i < hosts.length; i++)
    hosts[i].style.removeProperty(PROGRESS_VAR)
}

export function setupProgressBar(): () => void {
  ensureStyle()
  document.documentElement.classList.add(ROOT)
  attach()

  return () => {
    detach()
    document.documentElement.classList.remove(ROOT)
  }
}
