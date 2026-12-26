// 振假名斷詞（跟電腦版同一套，結果跟 kuromoji 一樣，載入快很多）。第一次叫才讀字典
import * as FastTok from '../core/fasttok.ts';
import { readDict } from '../shared/dictfile.ts';
import { B } from './config.ts';

let job: ReturnType<typeof FastTok.load> | null = null;
export function loadTokenizer() {
  job ??= FastTok.load((name: string) => readDict(B.runtime.getURL('dict/' + name)));
  return job.catch((err) => { console.warn('Kikiuta: 振假名字典載入失敗', err); job = null; return null; });
}
