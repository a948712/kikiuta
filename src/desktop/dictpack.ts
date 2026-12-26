// 振假名字典的快取檔：把 kuromoji 的 11 個 .dat.gz（解開 100 MB）整理成一個不用解壓縮的檔案（約 33 MB，見 src/core/fasttok.ts），
// 之後每次開程式字典馬上就好。第一次用過程式後在背景做一次，壞掉或版本不對就重做；沒有它也能用（照舊讀 .dat.gz）。
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
const gunzip = promisify(zlib.gunzip);
import * as FastTok from '../core/fasttok.ts';

const rest = () => new Promise(r => setImmediate(r));   // 讓主程式去做別的事
async function sumOf(b) {
  const h = crypto.createHash('sha1');
  for (let i = 0; i < b.length; i += 1 << 21) { h.update(b.subarray(i, i + (1 << 21))); await rest(); }
  return h.digest('hex');
}
const bufOf = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);

function createDictPack({ getUserDataDir, kuromojiDir, version }) {
  const dir = () => path.join(getUserDataDir(), 'dict');
  const name = `kuromoji-${version}-${FastTok.FORMAT}.bin`;
  // 內容（Buffer）；還沒做、寫到一半或壞掉回傳 null
  async function read() {
    let b;
    try { b = await fsp.readFile(path.join(dir(), name)); } catch { return null; }
    return FastTok.isPack(b.buffer, b.byteOffset, b.length) ? b : null;
  }
  // 沒有就做一個。整理要 1 秒多，分成很多小段，中間讓主程式去做別的事。
  // 已經有了就對一次檢查碼（.sum）：read 只看頭尾，中間壞掉（硬碟的問題）要在這裡發現、重做
  async function make() {
    const old = await read(), sum = path.join(dir(), name + '.sum');
    if (old && await sumOf(old) === await fsp.readFile(sum, 'utf8').catch(() => '')) return false;
    const out = await FastTok.pack(async (f) => bufOf(await gunzip(await fsp.readFile(path.join(kuromojiDir, 'dict', f)))), rest);
    await fsp.mkdir(dir(), { recursive: true });
    const tmp = path.join(dir(), `${name}.${process.pid}.tmp`);
    try {
      const fh = await fsp.open(tmp, 'w');
      try { await fh.writeFile(out); await fh.sync(); } finally { await fh.close(); }
      await fsp.rename(tmp, path.join(dir(), name));
      await fsp.writeFile(sum, await sumOf(out));
    } catch (err) { await fsp.unlink(tmp).catch(() => {}); throw err; }
    for (const n of await fsp.readdir(dir())) if (n !== name && n !== name + '.sum') await fsp.unlink(path.join(dir(), n)).catch(() => {});   // 舊版本的、上次寫到一半留下的
    return true;
  }
  return { read, make };
}

export { createDictPack };
