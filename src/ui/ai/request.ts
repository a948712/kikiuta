// AI：查字典校驗
// signal：字典／文法視窗關掉時取消（主程式也會停掉對 AI 的請求，不再計費）
import * as ZhTw from '../../core/zhtw.ts';
import { nameModels } from './config.ts';

// 讀主程式回傳的 JSON；不是 JSON 時（例如主程式出錯回了一段文字）給看得懂的錯誤，不要說成「連不到」
export async function readJson(res) {
  const text = await res.text();
  try {
    const j = JSON.parse(text);
    if (j && typeof j.error === 'string') j.error = nameModels(j.error);
    return j;
  } catch {
    return { error: `程式回傳的資料讀不懂（HTTP ${res.status}${text ? '：' + text.slice(0, 80) : ''}）` };
  }
}
export async function postAI(path, body, signal) {
  try {
    const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-App': 'lyrics-player' }, body: JSON.stringify(body), signal });
    const j = await readJson(r);
    return /^\/ai\/(dict|grammar|explain)$/.test(path) ? ZhTw.answer(j) : j;   // 中文說明偶爾會夾簡體；歌名是日文，不能轉
  } catch (err) {
    if (signal && signal.aborted) return { error: '已取消', cancelled: true };
    return { error: '連不到程式本身：' + err.message };
  }
}
