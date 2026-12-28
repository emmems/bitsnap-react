// The panel shares this shadow root: class names here must not appear in panel/styles.ts,
// apart from `.message` itself. The `out` keyframes come from the loader. Selectors stay short because the chunk has a 5 KB limit.
export const styles = `
.message{--bg:#fff;--fg:#19212a;position:fixed;z-index:2147482000;right:var(--right);left:var(--left);bottom:calc(84px + var(--inset) + var(--offset) + env(safe-area-inset-bottom));max-width:min(276px,calc(100vw - 32px));background:var(--bg);color:var(--fg);border-radius:calc(14px*var(--corners,1)) calc(14px*var(--corners,1)) calc(4px*var(--corners,1));box-shadow:0 8px 28px #10182038;font:14px/1.45 system-ui,sans-serif;transform-origin:bottom right;animation:message-in .42s cubic-bezier(.16,1,.3,1)}
.message[data-dark]{--bg:#252a33;--fg:#eef1f5}
:host([data-left]) .message{border-radius:calc(14px*var(--corners,1)) calc(14px*var(--corners,1)) calc(14px*var(--corners,1)) calc(4px*var(--corners,1));transform-origin:bottom left}
.message,.message *{box-sizing:border-box;margin:0}
.message ::selection{background:var(--accent);color:var(--on-accent)}
:where(.message button){font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer;text-align:start}
.message :focus-visible{outline:2px solid var(--accent-text);outline-offset:-2px;border-radius:calc(10px*var(--corners,1))}
.says{animation:message-fade .24s;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:8;overflow:hidden;overflow-wrap:anywhere;white-space:pre-line}
.dots{display:flex;align-items:center;gap:4px;height:20px}
.dots i{width:6px;height:6px;border-radius:50%;background:currentColor;opacity:.35;animation:message-dot 1s ease-in-out infinite}
.dots i+i{animation-delay:.14s}
.dots i+i+i{animation-delay:.28s}
.dismiss{flex:0 0 36px;height:36px;display:grid;place-items:center}
.dismiss svg{width:16px;opacity:.7}
.dismiss:hover svg{opacity:1}
.brief{display:flex}
.brief .dismiss{margin-top:4px}
.say{flex:1;min-width:0;display:flex;gap:9px;padding:12px 2px 12px 14px}
.say:hover .says,.ask:hover{text-decoration:underline 1px;text-underline-offset:3px}
.card{width:304px;max-width:calc(100vw - 32px);padding:6px 14px}
.from{display:flex;align-items:center;gap:8px;margin-right:-10px}
.face,.initial{flex:0 0 26px;width:26px;height:26px;border-radius:calc(13px*var(--corners,1))}
.face{object-fit:contain;border:1px solid #8885;background:#8882}
.say .face{margin:-3px 0}
.initial{display:grid;place-items:center;background:var(--accent);color:var(--on-accent);font-weight:600}
.shop{flex:1;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.card .says{font-size:15px;font-weight:600;margin:4px 0 12px}
.card .dots{margin:6px 0 14px}
.replies{display:flex;flex-wrap:wrap;gap:8px}
.replies button{flex:auto;max-width:100%;min-height:40px;padding:8px 14px;border:1px solid;border-radius:calc(10px*var(--corners,1));color:var(--accent-text);font-weight:600;text-align:center;overflow-wrap:anywhere;animation:message-in .36s cubic-bezier(.16,1,.3,1) .09s backwards;transition:.15s}
.replies button+button{animation-delay:.15s}
.replies button:hover{background:var(--accent-text);color:var(--bg)}
.ask{min-height:36px;margin-top:4px;color:var(--accent-text);font-size:13px}
.message[data-closing]{animation:out .16s ease-in forwards;pointer-events:none}
.message-live{position:fixed;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
@keyframes message-in{from{opacity:0;transform:translateY(14px) scale(.92)}}
@keyframes message-fade{from{opacity:0}}
@keyframes message-dot{30%{opacity:.9;transform:translateY(-3px)}60%{opacity:.35;transform:none}}
@media(max-width:479px){.message{bottom:calc(80px + var(--inset) + var(--offset) + env(safe-area-inset-bottom))}}
@media(pointer:coarse),(max-width:479px){.dismiss{flex-basis:44px;height:44px}.brief .dismiss{margin:0}.replies button,.ask{min-height:44px}}
@media(prefers-reduced-motion:reduce){.message{animation:message-fade .12s!important}.message[data-closing]{animation:none!important;opacity:0;transition:opacity .12s!important}}
`;
