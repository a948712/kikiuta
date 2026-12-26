/** 讀一個振假名字典檔並解壓縮（邊讀邊解）。有的網站主機會自己先解好（Content-Encoding: gzip），所以看內容開頭決定要不要解 */
export async function readDict(url: string): Promise<ArrayBuffer> {
  const r = await fetch(url);
  if (!r.ok || !r.body) throw new Error('字典讀不到：' + r.status);
  const reader = r.body.getReader(), first = await reader.read();
  const body = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(c) { if (first.value) c.enqueue(first.value); if (first.done) c.close(); },
    async pull(c) { const { done, value } = await reader.read(); if (done) c.close(); else c.enqueue(value); },
  });
  const gz = first.value && first.value[0] === 0x1f && first.value[1] === 0x8b;
  return new Response(gz ? body.pipeThrough(new DecompressionStream('gzip')) : body).arrayBuffer();
}
