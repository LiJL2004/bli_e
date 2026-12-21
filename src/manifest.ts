import fs from 'fs-extra'
import type { Manifest } from 'webextension-polyfill'
import type PkgType from '../package.json'
import { isDev, port, r } from '../scripts/utils'
import { HOST_PERMISSIONS, SITES } from './manifest.config'

export async function getManifest() {
  const pkg = await fs.readJSON(r('package.json')) as typeof PkgType

  // 登录 / 手机版等页面没有全局顶栏，骨架栏与 logo 会「凭空」出现，排除掉
  const EXCLUDE = [
    '*://passport.bilibili.com/*',
    '*://account.bilibili.com/*',
    '*://m.bilibili.com/*',
  ]

  // 仅悬浮窗可能嵌入的路由需要进子帧（blie_embed），避免在其余页面的广告/登录 iframe 里加载完整脚本
  const EMBED_ROUTES = [
    '*://www.bilibili.com/video/*',
    '*://t.bilibili.com/*',
    '*://www.bilibili.com/opus/*',
  ]

  const manifest: Manifest.WebExtensionManifest = {
    manifest_version: 3,
    // 声明默认语言后，商店会按包内 _locales 识别语言；否则只会被当成「英语(美国)」，
    // 中文清单在 Partner Center 里连加都加不了（下拉是灰的）。
    default_locale: 'zh_CN',
    name: '__MSG_extensionName__',
    version: pkg.version,
    description: '__MSG_extensionDescription__',
    action: {
      default_icon: {
        16: 'assets/icon-16.png',
        32: 'assets/icon-48.png',
        48: 'assets/icon-48.png',
      },
      // 刻意不设 default_popup：设置面板已经做在页面里（右下角 ⚙），再挂一个工具栏弹窗
      // 就是两套 UI 要同步维护。不设 popup 时点图标走浏览器自己的扩展菜单
      // （Edge 会直接列出「网站访问权限 / 管理扩展」等默认项）。
    },
    options_ui: {
      page: 'dist/options/index.html',
      open_in_tab: true,
    },
    background: {
      service_worker: 'dist/background/index.mjs',
    },
    // 图标：assets/icon-16 / 48 / 128 三档，均为手放文件，pnpm clear 不会删。
    // 想用分尺寸图标就放 assets/icon-16/32/48/128.png 再把这里改成对应路径，
    // 注意文件必须真实存在，否则 Chrome 加载时会报 "Could not load icon"。
    //
    // **只能是 png，不能写 .ico**（1.2.7 v004）：Chrome / Edge 的扩展图标解码器不认 ICO，
    // 写了 `.ico` 会直接加载失败（商店也要求 128×128 PNG）。`assets/icon-*.ico` 那一套
    // 是给商店后台「上传图标」用的素材，不参与运行。换图标时两边都要更新：
    // 把新 ico 里的位图导出成同名 png 放进来（这些 ico 都是 PNG 压缩的单帧，
    // 直接抽 `bytesInRes` 那段就是原图，不用重采样）。
    icons: {
      16: 'assets/icon-16.png',
      48: 'assets/icon-48.png',
      128: 'assets/icon-128.png',
    },
    // 只保留真正用到的权限：storage 存设置。activeTab 已移除（代码里没有读当前标签页，
    // 商店明确写着「请求不必要的权限会导致此版本被拒绝」）。
    permissions: ['storage'],
    host_permissions: HOST_PERMISSIONS,
    content_scripts: [
      {
        matches: SITES.bilibili,
        exclude_matches: [...EXCLUDE, ...EMBED_ROUTES],
        js: ['guard.js'],
        run_at: 'document_start',
        world: 'MAIN',
        all_frames: false,
      },
      {
        // 「动态悬浮窗」里的视频页 / 动态页可能是跨源 iframe，guard.js §11 需进入对应帧
        matches: EMBED_ROUTES,
        js: ['guard.js'],
        run_at: 'document_start',
        world: 'MAIN',
        all_frames: true,
      },
      {
        matches: SITES.bilibili,
        exclude_matches: [...EXCLUDE, ...EMBED_ROUTES],
        js: ['dist/contentScripts/index.global.js'],
        run_at: 'document_start',
        all_frames: false,
      },
      {
        // 仅在可能被 blie_embed 嵌入的路由启用 all_frames，防止其它页面的 iframe 重复解析大包
        matches: EMBED_ROUTES,
        js: ['dist/contentScripts/index.global.js'],
        run_at: 'document_start',
        all_frames: true,
      },
    ],
    // 只暴露两张吉祥物图（奶睿设置键 / 顶栏 logo 用 CSS 引用它们）。
    // 匹配范围收窄到 B 站：写 `<all_urls>` 的话任何网站都能探测到这个资源、
    // 从而判断「用户装了本扩展」，商店审核也会问为什么需要全站暴露。
    web_accessible_resources: [
      {
        resources: ['assets/panel-mascot.png', 'assets/logo-mascot.png'],
        matches: SITES.bilibili,
      },
    ],
    content_security_policy: {
      extension_pages: isDev
        ? `script-src 'self' http://localhost:${port}; object-src 'self'`
        : 'script-src \'self\'; object-src \'self\'',
    },
  }

  return manifest
}
