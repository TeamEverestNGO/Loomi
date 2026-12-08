export const KEYFRAMES = `
@keyframes cx-fade{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
@keyframes cx-blink{50%{opacity:0}}
@keyframes cx-breathe{0%,100%{transform:scale(.82) rotate(0deg);opacity:.7}50%{transform:scale(1.08) rotate(90deg);opacity:1}}
@keyframes cx-slide{from{opacity:0;transform:translateX(28px)}to{opacity:1;transform:none}}
@keyframes cx-sweep{from{top:-40%}to{top:100%}}
@keyframes cx-turn{0%{transform:rotate(0) scale(.9)}50%{transform:rotate(180deg) scale(1.1)}100%{transform:rotate(360deg) scale(.9)}}
@keyframes cx-dot{0%,100%{opacity:.35;transform:scale(.8)}50%{opacity:1;transform:scale(1.15)}}
@keyframes ts-shimmer{from{-webkit-mask-position:150% 0;mask-position:150% 0}to{-webkit-mask-position:-50% 0;mask-position:-50% 0}}
@keyframes ts-up{from{opacity:.4;transform:translateY(4px)}to{opacity:1;transform:translateY(0)}}
@keyframes ts-fade{from{opacity:.4}to{opacity:1}}
@keyframes ts-spin{to{transform:rotate(360deg)}}
.cx-fadein{animation:cx-fade .3s cubic-bezier(0.22,1,0.36,1) both}
.cx-caret{display:inline-block;width:.45em;height:1.05em;margin-left:2px;vertical-align:-.15em;background:rgb(var(--accent));border-radius:2px;animation:cx-blink 1s steps(1) infinite}
.cx-spark{display:inline-grid;place-items:center;color:rgb(var(--accent));animation:cx-breathe 1.8s ease-in-out infinite}
.cx-panel{animation:cx-slide .28s cubic-bezier(0.22,1,0.36,1) both}
.cx-spin{animation:cx-turn 2.2s cubic-bezier(.45,.05,.55,.95) infinite}
.cx-pulse{animation:cx-dot 1.2s ease-in-out infinite}
.cx-scan{overflow:hidden;box-shadow:inset 0 0 0 2px rgb(var(--accent)/.7)}
.cx-scan::after{content:'';position:absolute;left:0;right:0;height:40%;background:linear-gradient(180deg,transparent,rgb(var(--accent)/.45),transparent);animation:cx-sweep 1.4s ease-in-out infinite}
.cx-actions{opacity:0;transition:opacity .15s}
.group:hover .cx-actions,.cx-actions:focus-within,.cx-actions[data-show]{opacity:1}
@media (hover:none){.cx-actions{opacity:1}}
.cx-artifact .doc{font-size:14px;line-height:1.65;max-width:none}
.cx-artifact .doc>:first-child{margin-top:0}
.cx-artifact .doc .cx-tbl{margin:.75rem 0;overflow-x:auto;border:1px solid rgb(var(--line)/.8);border-radius:10px;
  background:linear-gradient(to right,rgb(var(--surface)) 30%,rgb(var(--surface)/0)) left center/28px 100% no-repeat local,
  linear-gradient(to left,rgb(var(--surface)) 30%,rgb(var(--surface)/0)) right center/28px 100% no-repeat local,
  radial-gradient(farthest-side at 0 50%,rgb(0 0 0/.14),transparent) left center/12px 100% no-repeat scroll,
  radial-gradient(farthest-side at 100% 50%,rgb(0 0 0/.14),transparent) right center/12px 100% no-repeat scroll,rgb(var(--surface))}
.cx-artifact .doc .cx-tbl table{width:100%;margin:0!important;border:0!important;border-radius:0!important;border-collapse:separate!important;border-spacing:0!important;
  font-size:12.5px!important;line-height:1.45!important;box-shadow:none!important;background:transparent!important;overflow:visible!important}
.cx-artifact .doc .cx-tbl th,.cx-artifact .doc .cx-tbl td{padding:6px 10px!important;border:0!important;border-bottom:1px solid rgb(var(--line)/.6)!important;
  text-align:left;vertical-align:top;min-width:56px;max-width:340px;height:auto!important;line-height:1.45!important;background:transparent}
.cx-artifact .doc .cx-tbl th+th,.cx-artifact .doc .cx-tbl td+td{border-left:1px solid rgb(var(--line)/.45)!important}
.cx-artifact .doc .cx-tbl th{background:rgb(var(--sunk))!important;color:rgb(var(--muted))!important;font-size:11.5px!important;font-weight:600!important;white-space:nowrap;text-transform:none!important;letter-spacing:0!important}
.cx-artifact .doc .cx-tbl tr:last-child td{border-bottom:0!important}
.cx-artifact .doc .cx-tbl tbody tr:hover td{background:rgb(var(--accent)/.05)}
.cx-artifact .doc .cx-tbl td.cx-nw{white-space:nowrap}
.cx-artifact .doc .cx-tbl td.cx-num{white-space:nowrap;font-variant-numeric:tabular-nums}
.cx-resize:hover>span,.cx-resize:focus-visible>span,.cx-resize[data-drag]>span{background:rgb(var(--accent)/.55)}
@media (prefers-reduced-motion:reduce){.cx-caret,.cx-fadein,.cx-spark,.cx-spin,.cx-pulse,.cx-panel,.cx-scan::after,[style*="ts-up"],[style*="ts-fade"],[style*="ts-spin"]{animation:none!important}[style*="ts-shimmer"]{animation:none!important;opacity:0}}
`;
