/**
 * 临时诊断工具（实验室 → 首页加载诊断）：
 * 在首页刷新后的 0~3.5s 内自动采样推荐栅格与前 10 张卡片的状态时间线，
 * 并在左下角显示一个「复制诊断报告」浮钮。排查完毕后可整文件移除。
 */
import { get, onConfigChange } from '../config'

const UI_ID = 'bili-elite-home-load-probe'
const GRID_SEL = '.container.is-version8'
const SAMPLE_MS = [0, 80, 180, 320, 500, 750, 1000, 1400, 1900, 2500, 3500]
const MAX_SAMPLE_CARDS = 10

interface CardSample {
  idx: number
  tag: string
  cls: string
  h: number
  hasSkeleton: boolean
  img: null | {
    complete: boolean
    nw: number
    cls: string
    op: string
  }
  maskOp: string | null
  imageBg: string | null
  infoOp: string | null
}

interface Snapshot {
  t: number
  vh: number
  vw: number
  rootClasses: string[]
  grid: null | {
    children: number
    visible: number
    cols: number
    lastBottom: number
    gapToBottom: number
    hasAnchor: boolean
    ghostCount: number
    fillCount: number
  }
  counts: {
    skeleton: number
    wait: number
    inAnim: number
    blank: number
    maskVisible: number
    imgLoading: number
    imgLoaded: number
    imgIncomplete: number
  }
  cards: CardSample[]
}

interface MutationEvent {
  t: number
  type: 'anchor' | 'child-add' | 'wait-add' | 'in-add' | 'in-rm'
  detail: string
}

function shortCls(el: Element): string {
  return [...el.classList]
    .filter(c => c.includes('card') || c.includes('blie-') || c.includes('bili-elite') || c.includes('skeleton') || c.includes('load-more'))
    .slice(0, 6)
    .join(' ')
}

function takeSnapshot(): Snapshot {
  const vh = window.innerHeight || document.documentElement.clientHeight
  const vw = window.innerWidth || document.documentElement.clientWidth
  const rootClasses = [...document.documentElement.classList].filter(c => c.startsWith('bili-elite-'))
  const grid = document.querySelector<HTMLElement>(GRID_SEL)
  const counts = {
    skeleton: 0,
    wait: 0,
    inAnim: 0,
    blank: 0,
    maskVisible: 0,
    imgLoading: 0,
    imgLoaded: 0,
    imgIncomplete: 0,
  }
  if (!grid) {
    return { t: Math.round(performance.now()), vh, vw, rootClasses, grid: null, counts, cards: [] }
  }

  const allChildren = Array.from(grid.children) as HTMLElement[]
  const ghostShell = grid.querySelector<HTMLElement>(':scope > .bili-elite-ghost-fill')
  const fillShell = grid.querySelector<HTMLElement>(':scope > .bili-elite-skeleton-fill')
  const hasAnchor = !!grid.querySelector(':scope > .load-more-anchor')
  const visible = allChildren.filter(
    el => el.offsetHeight > 0 && !el.classList.contains('bili-elite-ghost-fill') && !el.classList.contains('bili-elite-skeleton-fill') && !el.classList.contains('load-more-anchor'),
  )
  const last = visible[visible.length - 1]
  const lastBottom = last ? Math.round(last.getBoundingClientRect().bottom) : 0
  const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length || 0

  for (const el of allChildren) {
    if (el.classList.contains('blie-home-card-wait'))
      counts.wait++
    if (el.classList.contains('blie-home-card-in'))
      counts.inAnim++
    if (el.classList.contains('bili-elite-cell-blank'))
      counts.blank++
    if (el.querySelector('.bili-video-card__skeleton:not(.hide), .floor-skeleton, .bili-live-card__skeleton:not(.hide)'))
      counts.skeleton++
    const mask = el.querySelector<HTMLElement>('.bili-video-card__mask')
    if (mask && Number.parseFloat(getComputedStyle(mask).opacity || '1') > 0.05)
      counts.maskVisible++
    const img = el.querySelector<HTMLImageElement>('.bili-video-card__cover img')
    if (img) {
      if (img.classList.contains('is-loading'))
        counts.imgLoading++
      if (img.classList.contains('is-loaded'))
        counts.imgLoaded++
      if (!img.complete || img.naturalWidth === 0)
        counts.imgIncomplete++
    }
  }

  const cards: CardSample[] = visible.slice(0, MAX_SAMPLE_CARDS).map((el, idx) => {
    const img = el.querySelector<HTMLImageElement>('.bili-video-card__cover img')
    const mask = el.querySelector<HTMLElement>('.bili-video-card__mask')
    const imageEl = el.querySelector<HTMLElement>('.bili-video-card__image, .bili-live-card__cover')
    const infoEl = el.querySelector<HTMLElement>('.bili-video-card__info, .bili-live-card__info')
    const infoChild = infoEl?.firstElementChild as HTMLElement | null
    return {
      idx,
      tag: el.tagName.toLowerCase(),
      cls: shortCls(el),
      h: Math.round(el.getBoundingClientRect().height),
      hasSkeleton: !!el.querySelector('.bili-video-card__skeleton:not(.hide), .floor-skeleton, .bili-live-card__skeleton:not(.hide)'),
      img: img
        ? {
            complete: img.complete,
            nw: img.naturalWidth,
            cls: img.className,
            op: getComputedStyle(img).opacity,
          }
        : null,
      maskOp: mask ? getComputedStyle(mask).opacity : null,
      imageBg: imageEl ? getComputedStyle(imageEl).backgroundColor : null,
      infoOp: infoChild ? getComputedStyle(infoChild).opacity : null,
    }
  })

  return {
    t: Math.round(performance.now()),
    vh,
    vw,
    rootClasses,
    grid: {
      children: allChildren.length,
      visible: visible.length,
      cols,
      lastBottom,
      gapToBottom: vh - lastBottom,
      hasAnchor,
      ghostCount: ghostShell?.childElementCount ?? 0,
      fillCount: fillShell?.childElementCount ?? 0,
    },
    counts,
    cards,
  }
}

function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).then(() => true, () => false)
  }
  return Promise.resolve(false)
}

function fallbackCopy(text: string): boolean {
  const ta = document.createElement('textarea')
  ta.value = text
  ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0'
  document.body.appendChild(ta)
  ta.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  }
  catch {
    ok = false
  }
  ta.remove()
  return ok
}

function startProbe(): () => void {
  const snapshots: Snapshot[] = []
  const events: MutationEvent[] = []
  const timers: number[] = []
  let gridObs: MutationObserver | null = null
  let docObs: MutationObserver | null = null
  let btn: HTMLButtonElement | null = null
  let done = false

  const updateBtn = (text?: string) => {
    if (!btn)
      return
    btn.textContent = text ?? (done
      ? `首页诊断完成 (${snapshots.length}帧/${events.length}事件) · 点击复制报告`
      : `首页诊断记录中 (${snapshots.length}/${SAMPLE_MS.length})...`)
  }

  const ensureUi = () => {
    if (btn || !document.body)
      return
    btn = document.createElement('button')
    btn.id = UI_ID
    btn.type = 'button'
    btn.style.cssText = [
      'position:fixed',
      'left:16px',
      'bottom:16px',
      'z-index:2147483646',
      'padding:8px 14px',
      'border:none',
      'border-radius:999px',
      'background:#1a73e8',
      'color:#fff',
      'font-size:12px',
      'font-weight:600',
      'font-family:system-ui,-apple-system,sans-serif',
      'box-shadow:0 6px 20px rgba(26,115,232,0.35)',
      'cursor:pointer',
    ].join(';')
    btn.addEventListener('click', async () => {
      const payload = JSON.stringify({
        url: location.href,
        ua: navigator.userAgent,
        capturedAt: new Date().toISOString(),
        snapshots,
        events: events.slice(0, 120),
      }, null, 2)
      const ok = (await copyText(payload)) || fallbackCopy(payload)
      console.log('[bili-elite homeLoadProbe]', payload)
      updateBtn(ok ? '已复制 JSON 到剪贴板（同时输出到控制台）' : '已输出到控制台（请打开 F12 复制）')
      window.setTimeout(() => updateBtn(), 2400)
    })
    document.body.appendChild(btn)
    updateBtn()
  }

  const attachGridObserver = (grid: Element) => {
    if (gridObs)
      return
    gridObs = new MutationObserver((records) => {
      const t = Math.round(performance.now())
      for (const rec of records) {
        if (rec.type === 'childList') {
          for (const node of rec.addedNodes) {
            if (node.nodeType !== 1)
              continue
            const el = node as Element
            if (el.classList.contains('load-more-anchor'))
              events.push({ t, type: 'anchor', detail: 'added' })
            else if (events.length < 120)
              events.push({ t, type: 'child-add', detail: shortCls(el) || el.tagName.toLowerCase() })
          }
        }
        else if (rec.type === 'attributes' && rec.target.nodeType === 1) {
          const el = rec.target as Element
          const cls = el.classList
          if (events.length < 120) {
            if (cls.contains('blie-home-card-wait'))
              events.push({ t, type: 'wait-add', detail: shortCls(el) })
            else if (cls.contains('blie-home-card-in'))
              events.push({ t, type: 'in-add', detail: shortCls(el) })
            else if ((rec.oldValue || '').includes('blie-home-card-in'))
              events.push({ t, type: 'in-rm', detail: shortCls(el) })
          }
        }
      }
    })
    gridObs.observe(grid, {
      childList: true,
      attributes: true,
      attributeFilter: ['class'],
      attributeOldValue: true,
      subtree: true,
    })
  }

  const tryAttach = () => {
    ensureUi()
    const grid = document.querySelector(GRID_SEL)
    if (grid) {
      attachGridObserver(grid)
      docObs?.disconnect()
      docObs = null
    }
  }

  tryAttach()
  if (!gridObs) {
    docObs = new MutationObserver(tryAttach)
    docObs.observe(document.documentElement, { childList: true, subtree: true })
  }

  for (const ms of SAMPLE_MS) {
    timers.push(window.setTimeout(() => {
      tryAttach()
      snapshots.push(takeSnapshot())
      if (snapshots.length === SAMPLE_MS.length) {
        done = true
        gridObs?.disconnect()
        docObs?.disconnect()
      }
      updateBtn()
    }, ms))
  }

  return () => {
    for (const id of timers)
      window.clearTimeout(id)
    gridObs?.disconnect()
    docObs?.disconnect()
    btn?.remove()
    btn = null
  }
}

export function setupHomeLoadProbe(): () => void {
  let stop: (() => void) | null = null
  const sync = () => {
    if (get('homeLoadProbe')) {
      if (!stop)
        stop = startProbe()
    }
    else {
      stop?.()
      stop = null
    }
  }
  sync()
  const off = onConfigChange((key) => {
    if (key === 'homeLoadProbe')
      sync()
  })
  return () => {
    off()
    stop?.()
    stop = null
  }
}
