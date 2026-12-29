// 次數限制（wrangler.toml 的 [[ratelimits]]）。每個 Cloudflare 機房各算各的，是大概的數字。
// 擋得住一個人拿轉送功能大量使用；擋下來的請求還是會算進 Cloudflare 每天的免費次數，要連那個都擋，得綁自己的網域加規則（web/README.md）
export interface Limiter { limit(o: { key: string }): Promise<{ success: boolean }> }

/** 沒有設定（自己測試、預覽版）就不限制 */
export const tooMany = async (l: Limiter | undefined, key: string) => !!l && !(await l.limit({ key })).success;

/** 哪一個網路來的。IPv6 只看前 64 位元：一個人就有一整段，可以一直換後面的 */
export function netOf(req: Request): string {
  const ip = req.headers.get('cf-connecting-ip') || 'x';
  if (!ip.includes(':') || ip.includes('.')) return ip;
  const [head = '', tail] = ip.toLowerCase().split('::'), a = head ? head.split(':') : [], b = tail ? tail.split(':') : [];
  if (tail !== undefined) while (a.length + b.length < 8) a.push('0');
  return [...a, ...b].slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '')).join(':');
}
