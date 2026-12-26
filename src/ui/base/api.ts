// 問本機程式（電腦版是主程式，手機版是雲端小幫手）。
// 本機 API 會檢查 X-App 標頭，擋掉別的網頁借用；所以畫面的程式都從這裡送，不要自己寫 fetch（test/architecture.test.js 會檢查）
export const APP_HEADERS = { 'X-App': 'lyrics-player' };

interface ApiInit extends RequestInit {
  /** 要送的資料：用 POST 送 JSON */
  json?: unknown;
}
export function api(path: string, { json, headers, ...init }: ApiInit = {}): Promise<Response> {
  if (json !== undefined) return fetch(path, { method: 'POST', ...init, headers: { ...headers, ...APP_HEADERS, 'Content-Type': 'application/json' }, body: JSON.stringify(json) });
  return fetch(path, { ...init, headers: { ...headers, ...APP_HEADERS } });
}
