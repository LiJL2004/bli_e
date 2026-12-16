import hostCss from './m3HostTheme.css?inline'

const STYLE_ID = 'bili-elite-m3-host'

/**
 * 注入「B 站宿主页面」那份 M3 样式（发送按钮 / 换一换 / 频道胶囊 / 分页器 / 空间页按钮…）。
 *
 * 1.2.6 v046 起它**不再碰**播放页的关注键与三连（那是 videoUi.css 的黑白主题），
 * 所以和 videoUi.css 已经没有抢节点的关系；index.ts 里仍排在 setupVideoUi() 之后 ——
 * 播放页那几条（选集 / 标签）要压过 videoUi.css 的同名规则，靠源码顺序决胜。
 *
 * 样式本身用 `html[data-bili-m3]` 当闸门（属性常开，留给将来一键关闭）。
 */
export function setupM3HostTheme() {
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = hostCss
  ;(document.head || document.documentElement).appendChild(style)
}
