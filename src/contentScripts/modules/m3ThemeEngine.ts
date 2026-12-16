/**
 * Material 3 主题闸门（轻量化版）：
 * 全站样式实际消费 designTokens.css 中的静态 --gm3-* 变量，不再在 document_start
 * 运行 @material/material-color-utilities 的 HCT 色板计算与 36 个未使用的 --md-sys-color-* 写入。
 * 保留 data-bili-m3 属性与公开函数签名，供 m3HostTheme.css 与 Shadow 宿主切换明暗态。
 */

const ATTR = 'data-bili-m3'
export const M3_DEFAULT_SEED = '#0B57D0'

let night = false
const shadows = new Set<ShadowRoot>()

function sync() {
  const mode = night ? 'dark' : 'light'
  document.documentElement.setAttribute(ATTR, mode)
  for (const shadow of shadows) {
    if (shadow.host instanceof HTMLElement)
      shadow.host.setAttribute(ATTR, mode)
  }
}

export function bootstrapM3Theme() {
  night = document.documentElement.classList.contains('bili-elite-night')
  sync()
}

export function setM3NightMode(on: boolean) {
  if (night === on) return
  night = on
  sync()
}

export function registerM3ShadowRoot(shadow: ShadowRoot) {
  shadows.add(shadow)
  if (shadow.host instanceof HTMLElement)
    shadow.host.setAttribute(ATTR, night ? 'dark' : 'light')
}
