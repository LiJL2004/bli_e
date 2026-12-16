/**
 * 动态页优化：将 t.bilibili.com 动态流改造为 Google Material 3 卡片与中性画布风格，
 * 减少原版插画背景与高饱和色块带来的视觉噪音。
 *
 * 样式本体在 dynamicOptimize.css；这里只做三件事：
 *   1. 尽早注入样式（document_start，避免先看到 B 站原版再跳一下）；
 *   2. 挂 <html> 上的 root 类（所有规则都挂在它下面）；
 *   3. 给可点控件装涟漪（与设置面板 / 空间页同一套 installRipple）。
 */
import { installRipple } from './ripple'
import dynamicOptimizeCss from './dynamicOptimize.css?inline'

const HOST = 't.bilibili.com'
/** root 类：所有规则都挂在它下面 */
const ROOT = 'bili-elite-dyn-opt'
const STYLE_ID = 'bili-elite-dyn-style'
/** 动态详情页 t.bilibili.com/{id}：结构是 opus 详情，与动态流不是一套，第一版不接 */
const DETAIL_PATH = /^\/\d+\/?$/

/**
 * 参与涟漪的控件。新增可点控件时顺手加进来 —— 漏了不报错，只是那一颗没有涟漪。
 *
 * 刻意**不含**这三类：
 *   · `.bili-dyn-item`（整张卡）：点任意处会被 dynamicOverlay 接管开悬浮窗，铺涟漪只是噪音；
 *   · `.bili-dyn-publishing__topic`（选择话题）：它是下拉触发器，弹层
 *     `.bili-topic-search__popover` 就在它内部 —— 宿主一裁切，展开的面板整块看不见。
 *   · `.bili-dyn-publishing__tools__item`（发布框底部那排图标键）：表情与「更多」两颗
 *     的弹层（`.bili-popover`，表情包 386×301）同样挂在按钮内部，宿主一 `overflow: hidden`
 *     就被裁没 —— 表现是「点表情按钮没反应」（1.2.6 v071 用户反馈）。这一排 24×24 的
 *     小键本来也没什么涟漪可看，宁可不铺。
 *
 * `.bili-dyn-up-list__item`（UP 主选择栏）从 v053 起**加回来**了：以前排除它是因为
 * 选中态的光晕（box-shadow）会被涟漪宿主的 `overflow: hidden` 裁掉。方案 B 把光环改成
 * 「内圈 2.5px 卡片色 + 外圈 5px 主色」之后，最外只溢出 4px（单项 68 宽、头像 50 居中），
 * 正好落在框内 —— 约束变成了「不许给单项加左右内边距」，写在 dynamicOptimize.css §6 / §11。
 */
const RIPPLE_TARGETS = [
  '.bili-dyn-publishing__action', // 发布按钮
  '.bili-dyn-list-tabs__item', // 分类 Tab 胶囊
  '.bili-dyn-up-list__item', // 顶部的 UP 主选择栏（头像横向列表）
  '.bili-dyn-action', // 卡片底部转发 / 评论 / 点赞
  '.trending', // 右栏 bilibili 热搜条目（真实类名，列表是 .trending-list）
  '.bili-dyn-live-users__item', // 左栏正在直播条目
].join(',')

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID))
    return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = dynamicOptimizeCss
  // document_start 时 <head> 可能还没解析出来，退到 <html> 上也能生效
  ;(document.head || document.documentElement).appendChild(style)
}

export function setupDynamicOptimize(): () => void {
  if (location.hostname !== HOST)
    return () => {}
  if (DETAIL_PATH.test(location.pathname))
    return () => {}

  ensureStyle()
  document.documentElement.classList.add(ROOT)

  // 涟漪：样式表由 installRipple 自己注入到 document（与顶栏 / 空间页共用同一份），
  // 系统开了「减弱动态效果」时它内部会直接返回空函数，这里不用再判
  const offRipple = installRipple(document, RIPPLE_TARGETS)

  return () => {
    offRipple()
    document.documentElement.classList.remove(ROOT)
    document.getElementById(STYLE_ID)?.remove()
  }
}