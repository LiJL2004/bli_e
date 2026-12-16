/**
 * 消息中心页 UI（1.3.0 v002）：把 message.bilibili.com 从 B 站那套「薄荷绿插画背景 +
 * 半透明白块」改成与动态页同一块 Material 3 中性画布 + 卡片，并给可点控件补上动效。
 *
 * 样式本体在 messageCenter.css（那里有完整的 DOM 结构与选择器约定）；这里只做四件事：
 *   1. 尽早注入样式（document_start，避免先看到原版薄荷绿再跳一下）；
 *   2. 挂 `<html>` 上的 root 类（所有规则都挂在它下面）；
 *   3. 给左侧分类 / 会话项 / 发送键装涟漪（与面板、空间页同一套 installRipple）；
 *   4. 给左侧分类挂 M3 弹簧滑块（slidingPill.ts），选中底色由滑块画、滑移而不是硬切。
 *
 * ## 为什么整站生效，而不是只认 `#/whisper`
 *
 * 消息中心是 hash 路由的单页应用（`#/whisper`、`#/reply`、`#/at`…）。外层那套
 * 「画布 + 左侧分类 + 卡片」是**所有 tab 共用**的，只有右侧内容区随 tab 换。
 * 只对 whisper 生效的话，用户在左侧点「回复我的」就会看到「画布变回薄荷绿、卡片又变回
 * 半透明白」的来回跳。样式本身对不存在的节点零命中，整站挂没有额外代价。
 *
 * 同理这里**不监听 hashchange**：CSS 是静态的，切 tab 时 B 站自己重建 DOM，规则跟着生效。
 * 左侧栏（`aside`）本身不随路由重建（实测 `#/whisper → #/love` 节点不变），所以滑块挂一次就够。
 */
import { installRipple } from './ripple'
import { mountSlidingPillWhenReady } from './slidingPill'
import messageCenterCss from './messageCenter.css?inline'

const HOST = 'message.bilibili.com'
/** root 类：所有规则都挂在它下面 */
const ROOT = 'bili-elite-msg-opt'
const STYLE_ID = 'bili-elite-msg-style'

/**
 * 参与涟漪的控件（由 installRipple 在 document 捕获阶段监听 pointerdown）。
 *
 * 【为什么 `[data-id^="contact_"]` 现在可以安全铺涟漪】
 * 旧版 `._SessionItem_` 里那颗「删除 ×」是挂在**左侧外部**的（`left:0` + `translate(-100%)`），
 * 宿主一旦 `overflow: hidden` 就会被裁掉，所以当时只能放弃这一项、改用 hover 状态层。
 * 1.3.0 v002 起 `messageCenter.css` 把删除按钮改成「右侧微浮圆钮」，宿主
 * `position: relative; overflow: hidden` 反而成了它定位与裁切涟漪的前提，可以放心铺。
 *
 * 刻意**不含**这几类：
 *   · `_ContactSettings_` / `_MoreAction_`（聊天窗右上角 ⋮ 与卡片 ⋮）：会往外弹菜单，
 *     宿主一 `overflow: hidden` 菜单就被裁没 —— 与动态页发布框 1.2.6 v071 同一个坑；
 *   · `_MessageSendBox__ToolBtn_`（图片 / 表情）：表情包面板大概率挂在这颗键内部，同理不铺；
 *   · 消息气泡：不可点（右键菜单走 B 站自己的 contextmenu），铺涟漪只是噪音。
 */
const RIPPLE_TARGETS = [
  '.message-sidebar__item', // 左侧分类（含「消息设置」）
  '[data-id^="contact_"]', // 最近消息会话项（删除按钮已右移，宿主可以裁切）
  'div[class^="_MessageSendBox__SendBtn_"]', // 发送
].join(',')

/**
 * 涟漪排除项：会话项右侧的删除 ×。
 * 点它 = 删掉这个会话，整行随后立刻从 DOM 移除，再在整行上炸一圈涟漪等于给
 * 一个正在消失的节点做反馈（顶栏历史胶囊的删除叉 1.2.6 v065 是同一个理由）。
 * 必须交给 installRipple 的 exclude —— 它挂在 document 捕获阶段，调用方后加的
 * pointerdown 拦不住。
 */
const RIPPLE_EXCLUDE = 'div[class^="_SessionItem__Remove_"]'

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID))
    return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = messageCenterCss
  // document_start 时 <head> 可能还没解析出来，退到 <html> 上也能生效
  ;(document.head || document.documentElement).appendChild(style)
}

/**
 * 等左侧栏渲染出来再挂滑块。
 *
 * setupMessageCenter() 在 document_start 就跑，那时 `.message-sidebar` 还不存在
 * （Vue 挂载在 #app 之后才有），直接 querySelector 一定是 null，滑块就静默不装。
 * 实测左侧栏不随 hash 路由重建（`#/whisper → #/love` 节点不变），所以挂一次就够。
 */
function attachSidebarPill(): () => void {
  return mountSlidingPillWhenReady('.message-sidebar', {
    itemSelector: '.message-sidebar__item',
    activeSelector: '.is-active',
    pillBg: 'var(--blie-msg-accent-soft)',
  })
}

export function setupMessageCenter(): () => void {
  if (location.hostname !== HOST)
    return () => {}

  ensureStyle()
  document.documentElement.classList.add(ROOT)

  // 涟漪：样式表由 installRipple 自己注入到 document（与顶栏 / 空间页共用同一份），
  // 系统开了「减弱动态效果」时它内部会直接返回空函数，这里不用再判
  const offRipple = installRipple(document, RIPPLE_TARGETS, RIPPLE_EXCLUDE)
  const offPill = attachSidebarPill()

  return () => {
    offRipple()
    offPill()
    document.documentElement.classList.remove(ROOT)
    document.getElementById(STYLE_ID)?.remove()
  }
}
