#!/usr/bin/env node
// 測試用的假 lyric-align（test/lyricalign.test.js）：--version、依歌詞寫出 JSON、FAKE_LA=fail／slow 模擬錯誤和很久
const fs = require('fs');
const a = process.argv.slice(2);
if (a.includes('--version')) { console.log('lyric-align 0.4.2'); process.exit(0); }
const mode = process.env.FAKE_LA || '';
if (mode === 'fail') { console.error('error: faster-whisper is required for transcription. Install with: pip install lyric-align[asr]'); process.exit(3); }
if (mode === 'slow') { console.error('transcribing with faster-whisper (medium, ja) ...'); setTimeout(() => {}, 60000); return; }
const [audio, lyrics] = a;
const out = a[a.indexOf('-o') + 1];
if (!fs.statSync(audio).size) process.exit(1);
const ls = fs.readFileSync(lyrics, 'utf8').split('\n').filter(Boolean);
fs.writeFileSync(out, JSON.stringify(ls.map((line, i) => ({ line, start: i === 1 ? null : 2 + i * 5, end: null, score: i === 1 ? 0.2 : 0.8, matched: i !== 1 }))));
console.error('aligned ' + (ls.length - 1) + '/' + ls.length + ' lines');
