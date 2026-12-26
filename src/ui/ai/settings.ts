import { confirmAsk } from '../base/dialog.ts';
import { $, setIcon } from '../base/dom.ts';
import { blurSoon } from '../base/format.ts';
import {
  AI_INFO, AI_NAME, aiCfg, aiCfgErr, aiConfig, aiFailed, aiReady, AUTO_NOTE, MODEL_NAME, modelText, provCfg,
} from './config.ts';
import { renderCost } from './cost.ts';
import { readJson } from './request.ts';
import { aiSwitched } from '../translate/ai.ts';
import { checkTrans, trans } from '../translate/display.ts';

let paintedProv = null;
export function paintAiSettings() {
  const c = aiCfg;
  if (!c) { $('#aiState').textContent = '讀不到 AI 設定，請重新開啟程式'; return; }
  const prov = c.provider, pc = provCfg(prov);
  document.querySelectorAll('#aiProvs button').forEach(b => {
    const p = b.dataset.prov;
    b.classList.toggle('sel', p === prov);
    const st = b.querySelector('i');
    if (provCfg(p).has) setIcon(st, 'check', '已填金鑰'); else st.textContent = '';
  });
  // 只有換了服務才清空金鑰欄（背景翻譯完成也會重新整理這裡，不要把正在貼的金鑰清掉）
  if (paintedProv !== prov) { $('#aiKey').value = ''; paintedProv = prov; }
  $('#aiKey').placeholder = pc.has ? `已儲存（${pc.hint}），要換才重新貼上`
    : pc.locked ? '之前存的金鑰讀不出來，請重新貼上' : AI_INFO[prov].ph;
  $('#aiKeyDel').hidden = !pc.has;
  $('#aiHow').innerHTML = AI_INFO[prov].how;
  const sel = $('#aiModel');
  const list = c.models[prov] || [];
  sel.innerHTML = '';
  for (const m of ['auto', ...list]) {
    const o = document.createElement('option');
    o.value = m;
    o.textContent = m === 'auto' ? AUTO_NOTE[prov] : (MODEL_NAME[m] || m) + (c.prices[m] && c.prices[m].free ? '（有免費額度）' : '');
    sel.appendChild(o);
  }
  if (pc.model && pc.model !== 'auto' && !list.includes(pc.model)) { const o = document.createElement('option'); o.value = o.textContent = pc.model; sel.appendChild(o); }
  sel.value = pc.model || 'auto';
  $('#aiState').textContent = (aiReady() ? `整首翻譯會用 ${AI_NAME[prov]}` : '還沒填金鑰，先用 Google 翻譯') +
    (c.encrypted === false ? '｜注意：這台電腦不能加密，金鑰會以明文儲存' : '');
  $('#aiState').classList.toggle('ok', aiReady());
  renderCost();
}
// 主程式的 AI 設定讀不到（例如初始化失敗）時，不要直接拋錯
async function needCfg() {
  if (!aiCfg) await aiConfig();
  if (!aiCfg) { $('#aiTestState').className = 'bad'; $('#aiTestState').textContent = '讀不到 AI 設定，請重新開啟程式。'; return false; }
  return true;
}
async function saveKey() {
  const v = $('#aiKey').value.trim();
  if (!v) { $('#aiTestState').textContent = '請先貼上金鑰。'; return; }
  if (!await needCfg()) return;
  await aiConfig({ [aiCfg.provider + 'Key']: v });
  if (aiCfgErr) { $('#aiTestState').className = 'bad'; setIcon($('#aiTestState'), 'x', '金鑰沒有存進去：' + aiCfgErr); return; }
  $('#aiKey').value = '';
  Object.keys(aiFailed).forEach(k => delete aiFailed[k]);
  trans.shownFor = null;          // 目前這首如果還在用 Google 翻譯，改用 AI 重翻
  checkTrans();
  $('#aiTestState').className = 'muted';
  $('#aiTestState').textContent = '已儲存。可以按「測試金鑰」確認能不能用。';
}

export function initAiSettings() {
  document.querySelectorAll('#aiProvs button').forEach(b => {
    b.onclick = async () => { $('#aiTestState').textContent = ''; await aiConfig({ provider: b.dataset.prov }); aiSwitched(); };
  });
  $('#aiModel').onchange = async (e) => { if (!await needCfg()) return; await aiConfig({ [aiCfg.provider + 'Model']: e.target.value }); aiSwitched(); };
  $('#aiKeySave').onclick = saveKey;
  $('#aiKey').onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') saveKey(); };
  $('#aiKeyDel').onclick = async () => {
    if (!await needCfg()) return;
    if (!await confirmAsk(`刪除已儲存的 ${AI_NAME[aiCfg.provider]} 金鑰？之後要用得重新貼上。`, '刪除')) return;
    await aiConfig({ [aiCfg.provider + 'Key']: '' });
    if (aiCfgErr) { $('#aiTestState').className = 'bad'; setIcon($('#aiTestState'), 'x', '金鑰沒有刪掉：' + aiCfgErr); return; }
    $('#aiTestState').className = 'muted';
    $('#aiTestState').textContent = '已刪除這個服務的金鑰。';
  };
  $('#aiTest').onclick = async (e) => {
    blurSoon(e);
    await aiConfig();
    const st = $('#aiTestState');
    if (!aiReady()) { st.textContent = '還沒填這個服務的金鑰。'; return; }
    st.className = 'muted'; st.textContent = '測試中…';
    try {
      const r = await readJson(await fetch('/ai/translate', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-App': 'lyrics-player' },
        body: JSON.stringify({ lines: ['夜空に光る星を見ていた'], test: true }),
      }));
      const out = Array.isArray(r.lines) && r.lines[0];
      if (!r.error && !out) r.error = 'AI 沒有回傳翻譯，請換個模型再試';
      setIcon(st, r.error ? 'x' : 'check', r.error ? r.error : `可以用（${modelText(r.model)}）：「夜空に光る星を見ていた」→「${out}」`);
      st.className = r.error ? 'bad' : 'ok';
      // 模型被 Google 停用時，主程式會把它從清單拿掉、改回「自動」：重新讀設定，選單跟著更新
      if (r.error && /已經停用/.test(r.error)) await aiConfig({});
    } catch (err) { st.className = 'bad'; setIcon(st, 'x', err.message); }
  };
}
