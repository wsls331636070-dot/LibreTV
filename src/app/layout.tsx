import type { Metadata, Viewport } from 'next';
import './globals.css';
import { Providers } from '@/components/providers';
import { Splash } from '@/components/splash';

export const metadata: Metadata = {
  title: {
    default: 'LibreTV - 免费在线视频搜索与观看平台',
    template: '%s - LibreTV',
  },
  description:
    'LibreTV 是一个免费的在线视频搜索平台，无广告、安全，提供来自多个视频源的内容搜索与观看服务，无需注册即可使用。',
  manifest: '/manifest.webmanifest',
  // iOS「添加到主屏幕」：全屏 standalone 打开、状态栏与深色底融合、主屏名称短一点
  appleWebApp: {
    capable: true,
    title: 'LibreTV',
    statusBarStyle: 'black-translucent',
  },
  applicationName: 'LibreTV',
  // 图标与门户站（LibreTV-portal）同一套：同一张 artwork 导出的多尺寸 + 根目录 favicon.ico 兜底。
  // 只声明单张 512 时，抓取端只能拿大图缩放，小尺寸下易糊、看起来「没填满」。
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: '48x48' },
      { url: '/icons/icon-96.png', sizes: '96x96', type: 'image/png' },
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
};

export const viewport: Viewport = {
  themeColor: '#090909',
  width: 'device-width',
  initialScale: 1,
  // viewport-fit=cover：页面铺满刘海/灵动岛区域，安全区由各组件的 safe-area 内边距处理
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        {/* 首屏前同步主题，避免亮暗闪烁 */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "(function(){try{var t=localStorage.getItem('libretv-theme')||'dark';var d=t==='dark'||(t==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d);}catch(e){}})()",
          }}
        />
        {/* 启动页会话标记：本会话已展示过时给 html 加类，CSS 直接隐藏，避免重复闪现 */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{if(sessionStorage.getItem('libretv-splash-shown')==='1')document.documentElement.classList.add('splash-seen');}catch(e){}",
          }}
        />
        {/* 启动页兜底：JS 异常导致 React 未接管时，4 秒后强制撤下 splash，绝不困住用户 */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "setTimeout(function(){var s=document.getElementById('app-splash');if(s){s.style.opacity='0';s.style.pointerEvents='none';setTimeout(function(){s.style.display='none';},600);}},4000);",
          }}
        />
        <noscript>
          <style>{'#app-splash{display:none !important}'}</style>
        </noscript>
      </head>
      <body>
        <Splash />
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
