/** 雲端小幫手轉送的網址。手機的離線快取（src/web/sw.ts）也用這一份：這些都是即時資料，不能存起來 */
export const isApi = (path: string) =>
  /^\/(lrclib\/(search|get)|jisho|zh|tts|raw|ytm|ytcc|sync|ai\/(config|translate|dict|grammar|title|explain|align|words|hear))$/.test(path);
