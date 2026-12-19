/**
 * 实验室 · 新版进度条（1.3.0 v016）：纯 CSS 功能，开关只负责在 `<html>` 上切一个根类。
 *
 * 样式本体在 progressBar.css：视频卡悬停预览底部的彩色进度条 + 播放器主进度条渐变。
 * 只在第一次打开开关时注入样式（默认关闭，不打开就一个字节都不加），关掉只摘根类，
 * 样式留着下次直接用（所有规则都挂在根类下，摘类后完全失效）。
 *
 * 1.3.0 v017：悬停预览那条进度条原来是 2.2s 匀速扫满的装饰动画，和预览实际播到哪无关。
 * 现在改成跟预览容器里的 `<video>` 走：每帧把 `currentTime / duration` 写进宿主上的
 * `--blie-hover-progress`，CSS 只负责 `scaleX(var(...))`。只在有可见预览时跑 rAF，
 * 没悬停就停；媒体事件走 document 捕获（媒体事件不冒泡，但捕获能收到）。
 */
import { get, onConfigChange } from '../config'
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

function attach(): void {
  if (enabled)
    return
  enabled = true
  for (const type of MEDIA_EVENTS)
    document.addEventListener(type, onMediaEvent, true)
  document.addEventListener('pointerover', onPointerOver, { passive: true })
  // 开关打开时可能正悬停在某张卡上：立刻补一次
  const videos = document.querySelectorAll<HTMLVideoElement>(VISIBLE_VIDEO_SELECTOR)
  for (let i = 0; i < videos.length; i++) {
    setProgress(videos[i])
    if (!videos[i].paused && !videos[i].ended)
      kick()
  }
}

function detach(): void {
  if (!enabled)
    return
  enabled = false
  for (const type of MEDIA_EVENTS)
    document.removeEventListener(type, onMediaEvent, true)
  document.removeEventListener('pointerover', onPointerOver)
  if (raf) {
    cancelAnimationFrame(raf)
    raf = 0
  }
  const hosts = document.querySelectorAll<HTMLElement>(PREVIEW_SELECTOR)
  for (let i = 0; i < hosts.length; i++)
    hosts[i].style.removeProperty(PROGRESS_VAR)
}

export function setupProgressBar(): () => void {
  const apply = (on: boolean) => {
    if (on)
      ensureStyle()
    document.documentElement.classList.toggle(ROOT, on)
    if (on)
      attach()
    else
      detach()
  }

  apply(!!get('newProgressBar'))

  const off = onConfigChange((key) => {
    if (key === 'newProgressBar')
      apply(!!get(key))
  })

  return () => {
    off()
    detach()
    document.documentElement.classList.remove(ROOT)
  }
}
