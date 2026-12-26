import { confirmAsk } from '../base/dialog.ts';
import { $, setIcon, showToast } from '../base/dom.ts';
import { reloadPlayer } from '../player/youtube.ts';

const ytPost = async (p) => (await fetch(p, { method: 'POST', headers: { 'X-App': 'lyrics-player' } })).json();
function paintAcct(a) {
  const el = $('#ytAcct');
  $('#ytLogin').disabled = false;
  if (!a || a.error) {
    el.className = 'muted';
    el.textContent = a && a.error ? '讀不到登入狀態：' + a.error : '讀不到登入狀態，請重新開啟程式';
    $('#ytLogin').hidden = !(a && a.error); $('#ytLogout').hidden = true;
    return;
  }
  if (a.loggedIn && a.expired) {
    $('#ytLogin').hidden = false; $('#ytLogout').hidden = false;
    el.className = 'bad';
    setIcon(el, 'warn', 'YouTube 登入過期了，請重新登入。');
    return;
  }
  $('#ytLogin').hidden = a.loggedIn; $('#ytLogout').hidden = !a.loggedIn;
  el.className = a.loggedIn ? 'ok' : 'muted';
  if (!a.loggedIn) el.textContent = '還沒登入（播放時可能會有廣告）';
  else setIcon(el, 'check', `已登入${a.name ? '：' + a.name : ''}${a.handle ? '（' + a.handle + '）' : ''}` +
      (a.premium ? '｜YouTube Premium，播放不會有廣告' : '｜如果是 Premium 會員，播放就不會有廣告'));
}
async function loadAcct(force) {
  try { paintAcct(await ytPost('/yt/account' + (force ? '?force=1' : ''))); } catch { paintAcct(null); }
}

export function initAccount() {
  $('#ytLogin').onclick = async () => {
    $('#ytLogin').disabled = true;
    $('#ytAcct').className = 'muted';
    $('#ytAcct').textContent = '請在跳出來的視窗登入 Google，完成後會自動關閉…';
    let a = null;
    let waiting = true;
    const poll = setInterval(async () => {
      try {
        const m = (await (await fetch('/yt/loginmsg', { headers: { 'X-App': 'lyrics-player' } })).json()).msg;
        if (m && waiting) $('#ytAcct').textContent = m;
      } catch {}
    }, 1500);
    try { a = await ytPost('/yt/login'); }
    catch { try { a = await ytPost('/yt/account?force=1'); } catch {} }
    waiting = false; clearInterval(poll);
    paintAcct(a);
    if (a && a.loggedIn) { reloadPlayer(); showToast('已登入 YouTube，播放器已重新載入。'); }
    else if (a && !a.error) {
      $('#ytAcct').textContent = '沒有登入：' + (a.why || '登入視窗關掉了') +
        (a.via === 'window' ? '。（找不到 Chrome 或 Edge，改用內建視窗，Google 可能會擋。）' : '。');
    }
  };
  $('#ytLogout').onclick = async () => {
    if (!await confirmAsk('要登出這個程式裡的 YouTube 帳號嗎？', '登出')) return;
    let a = null;
    try { a = await ytPost('/yt/logout'); } catch {}
    paintAcct(a);
    reloadPlayer();
  };
  loadAcct();
}
