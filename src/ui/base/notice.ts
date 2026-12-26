import { $ } from './dom.ts';

export function showNotice(msg) { const n = $('#playerNotice'); n.textContent = msg || ''; n.hidden = !msg; }
