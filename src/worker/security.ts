// 畫面檔案的安全標頭。網頁會直接連的外部網址：YouTube 播放器（iframe_api、嵌入影片）、縮圖（i.ytimg.com）、
// Google 翻譯和 Jotoba 字典（shim.ts 用手機自己的網路連）；其他都經過這支程式（同網域）
export const CSP = [
  "default-src 'self'",
  "script-src 'self' https://www.youtube.com https://s.ytimg.com",
  'frame-src https://www.youtube.com https://www.youtube-nocookie.com',
  "img-src 'self' https: data:",
  "style-src 'self' 'unsafe-inline'",
  "connect-src 'self' https://translate.googleapis.com https://jotoba.de",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join('; ');
/** 每個畫面檔案都要帶的標頭：worker 的回應，和 Cloudflare 直接提供的檔案（web/build.js 寫進 _headers） */
export const SECURITY: Record<string, string> = {
  'Content-Security-Policy': CSP,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};
