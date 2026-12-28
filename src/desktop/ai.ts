// 電腦版的 AI：設定和金鑰存在 userData/ai.json（用系統鑰匙圈加密），真正做事的是 src/ai（三個版本共用）。
// 金鑰不會傳給畫面，也不會送去 AI 服務以外的地方。
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { PROVIDERS, isProvider, type Provider } from '../ai/models.ts';
import { forgetGemini } from '../ai/gemini.ts';
import { bodyLimit, describeAi, keyOf, limitOf, runAi, type AiConfig, type AiJob } from '../ai/service.ts';
import { claudeSdk } from './claude-sdk.ts';
import { sendJson } from './web.ts';
import { withRetrySync } from './retry.ts';

interface SafeStorage {
  isEncryptionAvailable?(): boolean;
  getSelectedStorageBackend?(): string;
  encryptString(s: string): Buffer;
  decryptString(b: Buffer): string;
}
export function createAiService({ getUserDataDir, safeStorage }: { getUserDataDir: () => string; safeStorage: SafeStorage | null }) {
  const aiFile = () => path.join(getUserDataDir(), 'ai.json');
  // Linux 沒有系統鑰匙圈時 safeStorage 會退回 basic_text（用寫死在程式裡的密碼「加密」），等於明文，當成不能加密
  // （以前用 basic_text 存的 enc: 金鑰還是解得開，見 canDecrypt）
  const canDecrypt = () => !!(safeStorage && safeStorage.isEncryptionAvailable && safeStorage.isEncryptionAvailable());
  const canEncrypt = () => canDecrypt() && !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text');

  // 解不開的加密金鑰（換電腦、換 Windows 帳號、系統鑰匙圈暫時不能用）：原樣保留，存檔時寫回去，不要被空字串蓋掉
  const locked: Partial<Record<Provider, string>> = {};
  function decodeKey(raw: unknown) {
    if (typeof raw !== 'string' || !raw) return '';
    if (raw.startsWith('enc:')) {
      if (!canDecrypt()) return '';
      try { return safeStorage.decryptString(Buffer.from(raw.slice(4), 'base64')); } catch { return ''; }
    }
    return raw;
  }

  function encodeKey(plain: string) {
    if (!plain) return '';
    if (canEncrypt()) {
      try { return 'enc:' + safeStorage.encryptString(plain).toString('base64'); } catch {}
    }
    return plain;
  }

  // 解密過的設定留在記憶體：每次 AI 請求都要讀設定，不要每次都叫系統鑰匙圈解密。
  // 存檔時清掉；檔案被別的方式改了（修改時間或大小不同）也重新讀。有金鑰暫時解不開時不留，下次再試。
  let cache: { sig: string; out: AiConfig } | null = null;
  let corruptSig: string | null = null;     // 已經另存過的壞檔
  let unreadable = false;    // ai.json 存在但讀不到（不是不存在）
  const readRetry = (f: string) => withRetrySync(() => fs.readFileSync(f, 'utf8'));
  let plainOnDisk = false;   // 檔案裡有沒有明文金鑰（舊版存的，或加密失敗）
  const fileSig = () => { try { const st = fs.statSync(aiFile()); return st.mtimeMs + ':' + st.size; } catch { return ''; } };

  function aiLoad(): AiConfig {
    const sig = fileSig();
    if (cache && cache.sig === sig) return structuredClone(cache.out);
    cache = null;
    let txt: string;
    try { txt = readRetry(aiFile()); } catch (err: any) {
      if (err && err.code === 'ENOENT') { unreadable = false; return {}; }
      // 檔案在但讀不到（被鎖住、沒權限）：不能當成「沒有設定」，不然下次存檔會把金鑰全部蓋掉
      unreadable = true;
      console.error('[ai] 讀不到 ai.json', err && err.code);
      return {};
    }
    unreadable = false;
    let raw: any;
    try { raw = JSON.parse(txt); } catch { raw = null; }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      // 內容壞掉（例如停電寫到一半）：先另存一份，讓使用者還有機會救回金鑰，之後再當成空設定
      // 同一個壞檔只留一份（每次讀設定都會到這裡，不然會越存越多）
      if (sig !== corruptSig) {
        try { fs.copyFileSync(aiFile(), `${aiFile()}.corrupt-${Date.now()}`); corruptSig = sig; } catch {}
      }
      return {};
    }
    const out: any = { ...raw };
    plainOnDisk = PROVIDERS.some(p => typeof raw[p + 'Key'] === 'string' && raw[p + 'Key'] && !raw[p + 'Key'].startsWith('enc:'));
    for (const p of PROVIDERS) {
      const k = raw[p + 'Key'];
      if (!k) { delete locked[p]; continue; }
      const plain = decodeKey(k);
      if (!plain && String(k).startsWith('enc:')) locked[p] = k; else delete locked[p];
      out[p + 'Key'] = plain;
    }
    if (sig && !Object.keys(locked).length) cache = { sig, out: structuredClone(out) };
    return out;
  }

  function aiSave(c: AiConfig) {
    const file = aiFile();
    if (unreadable && fs.existsSync(file)) {
      aiLoad();   // 再試一次，可能已經解鎖
      if (unreadable) throw new Error('AI 設定檔（ai.json）暫時讀不到，為了不蓋掉金鑰先不存檔，請稍後再試');
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const stored: any = { ...c };
    for (const p of PROVIDERS) {
      if (stored[p + 'Key']) stored[p + 'Key'] = encodeKey(stored[p + 'Key']);
      else if (locked[p] && !(p + 'Key' in c && c[`${p}Key`] === null)) stored[p + 'Key'] = locked[p];
      else { delete stored[p + 'Key']; if (c[`${p}Key`] === null) delete locked[p]; }
    }
    cache = null;
    plainOnDisk = PROVIDERS.some(p => typeof stored[p + 'Key'] === 'string' && !stored[p + 'Key'].startsWith('enc:'));
    const tmp = `${file}.${process.pid}.tmp`;
    // 只有自己這個使用者能讀（Windows 會忽略這個設定，檔案本來就在使用者自己的資料夾）
    const fd = fs.openSync(tmp, 'w', 0o600);
    try { fs.writeFileSync(fd, JSON.stringify(stored, null, 2)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    try { withRetrySync(() => fs.renameSync(tmp, file)); } catch (err) { try { fs.unlinkSync(tmp); } catch {} throw err; }
    try { fs.chmodSync(file, 0o600); } catch {}
  }

  /** 某個 Gemini 模型已經停用：記下來（下次開程式也記得），設定選的是它就改回「自動」 */
  function markGeminiGone(model: string) {
    try {
      const c = aiLoad(), gone = new Set(Array.isArray(c.geminiGone) ? c.geminiGone : []);
      if (gone.has(model) && c.geminiModel !== model) return;
      gone.add(model);
      c.geminiGone = [...gone].slice(-50);
      if (c.geminiModel === model) c.geminiModel = 'auto';
      aiSave(c);
    } catch (err: any) { console.error('[ai] 記錄停用模型失敗', err && (err.code || err.message)); }
  }
  const jobOf = (config: AiConfig, signal?: AbortSignal): AiJob => ({ config, claude: claudeSdk, onGeminiGone: markGeminiGone, ...(signal ? { signal } : {}) });

  async function publicConfig(c: AiConfig) {
    const out: any = await describeAi(jobOf(c));
    for (const p of PROVIDERS) out[p].locked = !keyOf(c, p) && !!locked[p];
    out.encrypted = canEncrypt() && !plainOnDisk;
    return out;
  }
  /** 設定畫面送來的修改 */
  function applyConfig(body: Record<string, unknown>) {
    const c = aiLoad();
    if (isProvider(body.provider)) c.provider = body.provider;
    for (const p of PROVIDERS) {
      const k = body[p + 'Key'], m = body[p + 'Model'];
      if (typeof k === 'string') c[`${p}Key`] = k.trim() || null;   // 空的＝使用者自己按刪除：連解不開的舊金鑰一起刪
      if (typeof k === 'string' && p === 'gemini') forgetGemini();
      if (typeof m === 'string' && /^[\w.-]{1,60}$/.test(m)) c[`${p}Model`] = m;
    }
    if (Object.keys(body).length) aiSave(c);
    return c;
  }

  function readBody(req: IncomingMessage, max = 512 * 1024) {
    return new Promise<Record<string, any>>((resolve, reject) => {
      let n = 0; const parts: Buffer[] = [];
      req.on('data', (d: Buffer) => { n += d.length; if (n > max) { reject(new Error('too large')); req.destroy(); } else parts.push(d); });
      req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}') || {}); } catch (e) { reject(e); } });
      req.on('error', reject);
    });
  }

  async function aiRoute(p: string, req: IncomingMessage, res: ServerResponse) {
    if (req.method !== 'POST') { res.writeHead(405); return res.end(); }
    let body;
    try { body = await readBody(req, bodyLimit(p)); } catch { return sendJson(res, 400, { error: '請求格式錯誤' }); }
    const limit = limitOf(p);
    if (!limit && p !== '/ai/config') { res.writeHead(404); return res.end(); }
    // 前端取消（換歌、關掉翻譯、按取消）時連線會被關掉：對 AI 的請求也停止，不再花錢；另外加一個整體時間上限
    const ac = new AbortController();
    res.on('close', () => { if (!res.writableEnded) ac.abort(); });
    try {
      if (p === '/ai/config') return sendJson(res, 200, await publicConfig(applyConfig(body)));
      const { _last, ...out } = await runAi(p, body, jobOf(aiLoad(), AbortSignal.any([ac.signal, AbortSignal.timeout(limit)]))) as { _last?: AiConfig['last'] };
      if (_last) {
        // 只是花費預估用的統計：存不進去也不能把已經付費、翻譯好的結果丟掉
        try { const c = aiLoad(); aiSave({ ...c, last: { ...c.last, ..._last } }); } catch (err: any) { console.error('[ai] 存使用量統計失敗', err && (err.code || err.message)); }
      }
      return sendJson(res, 200, out);
    } catch (err: any) {
      return sendJson(res, err?.httpStatus === 400 && err.message === '沒有歌詞' ? 400 : 200, { error: err?.message || String(err) });
    }
  }

  return { aiRoute, aiLoad, aiSave };
}
