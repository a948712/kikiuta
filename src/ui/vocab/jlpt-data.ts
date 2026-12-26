// JLPT 單字表（約 210 KB）：不在啟動時載入，要用時才讀。還沒讀好時 JLPT 是 null
export let JLPT: typeof import('../../core/jlpt.ts').JLPT | null = null;
let loading: Promise<boolean> | null = null;
export function loadJlpt(): Promise<boolean> {
  loading ??= import('../../core/jlpt.ts').then((m) => { JLPT = m.JLPT; return true; }, () => { loading = null; return false; });
  return loading;
}
