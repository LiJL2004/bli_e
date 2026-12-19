/**
 * 空间页优化（1.2.5 v034）：把个人空间（space.bilibili.com）的控件换成
 * 设置面板同一套 Google 观感 —— 侧边分类、排序 / 筛选胶囊、「播放全部」，以及
 * （1.2.6 v052 起）顶部副导航栏的方案 C。
 *
 * 样式本体在 spaceOptimize.css；这里只做三件事：
 *   1. 尽早注入样式（document_start，避免先看到 B 站原版再跳一下）；
 *   2. 按开关切 `<html>` 上的 root 类（关掉 = 一个字节都不改）；
 *   3. 给这几类控件装涟漪（与面板 / 搜索页同一套 installRipple）。
 *
 * **v032 改过顶部导航 tab，v033 回退过；v052 重新做了（方案 C）**：
 * v032 失败是因为当时想靠 CSS 挪字号 / 内边距，而 B 站那根底线 .nav-tab-cursor 的
 * left / width 是它自己的 JS 按节点位置写的内联值 —— 一动排版就和文字错位。
 * 方案 C 换了个做法：那根底线整根 display:none，改由 spaceNav.ts 按选中项的位置
 * 驱动一根独立指示条，所以「不能动排版」这条限制已经不成立了。
 * **但 tab 的盒模型仍然不能动**（间距是 margin-left 30px，改 padding / 字号会让后面
 * 每个 tab 和右侧搜索框整体平移），悬停底色直接铺在 tab 自己的盒子上。
 */
import { get, onConfigChange } from '../config'
import { installRipple } from './ripple'
import spaceOptimizeCss from './spaceOptimize.css?inline'

const HOST = 'space.bilibili.com'
/** root 类：所有规则都挂在它下面（跟着「空间页优化」开关走） */
const ROOT = 'bili-elite-space'
/**
 * 宿主类（1.2.6 v047）：只表示「这一页是个人空间」，**与开关无关**。
 *
 * 为什么要它：m3HostTheme.css 里要给「视频投稿 / 投稿管理 / 查看更多 / 分页器」这些
 * 只在空间页出现的按钮统一形状与底色，但它们的类名（`.vui_button--default` /
 * `.contribution-btn` …）在别的页面也用 —— 直接在那边写通用选择器会把搜索页、
 * 消息页一起改掉（v046 就踩过 `.vui_button--active` 这个坑）。挂一个宿主类，
 * 那边就能用 `html.bili-elite-space-host` 把规则精确圈在这一站。
 */
const HOST_ROOT = 'bili-elite-space-host'
const STYLE_ID = 'bili-elite-space-style'
/** 侧边分类、排序胶囊、「播放全部」、副导航栏的 tab —— 空间页里独立摆放的可点控件 */
const RIPPLE_TARGETS = '.side-nav__item, .radio-filter__item, .playall-btn, .nav-tab__item, .fav-item, .favlist-aside .vui_sidebar-item, .fav-sidenav .nav-item, .view-switcher__trigger, .toutu-editor-trigger, .lists-view-mode__action, .toutu-editor__header .vui_tabs--nav-item, .toutu-photo-list__item button'
/**
 * 动态流卡片底部的三颗操作键（转发 / 评论 / 点赞）：与动态页 `t.bilibili.com` 同一套涟漪。
 *
 * **不跟「空间页优化」开关走**：卡片本身的 M3 样式归 `m3HostTheme.css` §11（常开），
 * 点击反馈也得常开 —— 否则关掉这个开关就变成「卡片是新样式、按下去没反应」。
 * `installRipple` 走 document 上的事件委托，动态 Tab 里后插入的卡片不用重新装。
 */
const DYN_RIPPLE_TARGETS = '.bili-dyn-action'

let offRipple: (() => void) | null = null
let offDynRipple: (() => void) | null = null

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID))
    return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = spaceOptimizeCss
  // document_start 时 <head> 可能还没解析出来，退到 <html> 上也能生效
  ;(document.head || document.documentElement).appendChild(style)
}

export function setupSpaceOptimize(): () => void {
  if (location.hostname !== HOST)
    return () => {}

  ensureStyle()
  // 宿主类常驻：开关关掉时只影响「空间页优化」那套（ROOT），不影响 M3 的宿主适配
  document.documentElement.classList.add(HOST_ROOT)
  // 卡片操作键的涟漪同样常驻（见 DYN_RIPPLE_TARGETS 的说明）
  offDynRipple = installRipple(document, DYN_RIPPLE_TARGETS)

  const apply = (on: boolean) => {
    document.documentElement.classList.toggle(ROOT, on)
    if (on && !offRipple)
      offRipple = installRipple(document, RIPPLE_TARGETS)
    else if (!on && offRipple) {
      offRipple()
      offRipple = null
    }
  }

  apply(!!get('spaceOptimize'))

  const off = onConfigChange((key) => {
    if (key === 'spaceOptimize')
      apply(!!get(key))
  })

  return () => {
    off()
    apply(false)
    offDynRipple?.()
    offDynRipple = null
    document.documentElement.classList.remove(HOST_ROOT)
    document.getElementById(STYLE_ID)?.remove()
  }
}
