export const styles = `
:host{all:initial}
[hidden]{display:none!important}
.chat{--bg:#fff;--fg:#19212a;--muted:#515c69;--surface:#f2f4f7;--line:#d6dce2;--field:#7c8593;--warn:#942e24;color-scheme:light;position:fixed;z-index:2147482000;right:var(--right,16px);left:var(--left,auto);bottom:calc(88px + var(--inset,0px) + var(--offset,0px) + env(safe-area-inset-bottom));width:min(380px,calc(100vw - 32px));height:min(640px,calc(100dvh - 108px - var(--inset,0px) - var(--offset,0px)));display:flex;flex-direction:column;overflow:hidden;border-radius:calc(14px*var(--corners,1));background:var(--bg);color:var(--fg);box-shadow:0 16px 52px #10182038;font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;text-align:start;-webkit-text-size-adjust:100%;overscroll-behavior:contain}
.chat[data-dark]{--bg:#171a20;--fg:#eef1f5;--muted:#bac2ce;--surface:#252a33;--line:#454c58;--field:#717a8a;--warn:#ffb1a5;color-scheme:dark}
.chat *{box-sizing:border-box}
.chat ::selection{background:var(--accent);color:var(--on-accent)}
.chat p{margin:0}
.chat :where(button,input,textarea){font:inherit;color:inherit}
.chat button{position:static;display:inline-flex;align-items:center;justify-content:center;width:auto;height:auto;background:none;color:inherit;box-shadow:none;border:0;cursor:pointer;border-radius:calc(8px*var(--corners,1));padding:0 10px;min-height:44px;font-weight:600}
.chat button:hover:not(:disabled),.chat [role=menuitem]:hover{background:var(--surface)}
.chat button:disabled{cursor:default;opacity:.65}
.chat a{color:var(--accent-text);text-underline-offset:3px}
.chat :focus-visible{outline:2px solid var(--accent-text);outline-offset:2px}
.chat header{position:relative;display:flex;align-items:center;gap:8px;padding:10px 10px 10px 16px;border-bottom:1px solid var(--line)}
.chat .avatar{flex:0 0 36px;width:36px;height:36px;border-radius:calc(18px*var(--corners,1));display:grid;place-items:center;background:var(--accent);color:var(--on-accent);font-weight:700}
.chat img.avatar{object-fit:cover;border:1px solid var(--line);background:var(--surface)}
.chat img.logo{object-fit:contain;border-radius:calc(8px*var(--corners,1))}
.chat h2{font-size:16px;line-height:1.3;letter-spacing:-.015em;margin:0;overflow-wrap:anywhere}
.chat header .title{flex:1;min-width:0}
.chat header small{display:block;font-size:12px;color:var(--muted);overflow-wrap:anywhere}
.chat .identity{padding:10px;border-bottom:1px solid var(--line);margin-bottom:4px}
.chat header .title a{display:inline-flex;align-items:center;min-height:44px}
.chat header button.add{color:var(--accent-text);text-align:start}
.chat button.icon{padding:0;flex:0 0 44px;min-width:44px;min-height:44px}
.chat svg{width:20px;height:20px}
.chat [role=menu]{position:absolute;right:12px;top:100%;z-index:2;display:grid;max-width:calc(100% - 24px);max-height:60dvh;overflow:auto;background:var(--bg);box-shadow:0 6px 24px #10182042;border-radius:calc(10px*var(--corners,1));padding:4px}
.chat[data-dark] [role=menu]{background:var(--surface)}
.chat[data-dark] [role=menuitem]:hover{background:var(--bg)}
.chat [role=menuitem]{display:flex;align-items:center;min-height:44px;padding:10px;color:var(--fg);border-radius:calc(6px*var(--corners,1))}
.chat .scroll{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;scrollbar-color:var(--line) var(--bg);padding:16px}
.chat button.older{display:block;margin:0 auto 10px;color:var(--accent-text);font-size:12px}
.chat .row{display:flex;flex-direction:column;align-items:flex-start;margin-bottom:14px;gap:3px}
.chat .row.own{align-items:flex-end}
.chat .meta{font-size:12px;color:var(--muted)}
.chat .receipt-status{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.chat .receipt{display:inline-flex;align-items:center;gap:4px;font-variant-numeric:tabular-nums}
.chat .receipt svg{width:16px;height:16px}
.chat .receipt[data-state=read]{color:var(--accent-text)}
.chat .receipt[data-state=unsent]{color:var(--warn)}
.chat .bubble{max-width:86%;background:var(--surface);border-radius:calc(12px*var(--corners,1)) calc(12px*var(--corners,1)) calc(12px*var(--corners,1)) calc(4px*var(--corners,1));padding:9px 12px;white-space:pre-wrap;overflow-wrap:anywhere}
.chat .typing-dots{display:flex;align-items:center;gap:4px;height:20px}
.chat .typing-dots i{width:6px;height:6px;border-radius:50%;background:currentColor;opacity:.35;animation:chat-dot 1s ease-in-out infinite}
.chat .typing-dots i+i{animation-delay:.14s}
.chat .typing-dots i+i+i{animation-delay:.28s}
.chat .typed .bubble{animation:chat-reveal .3s cubic-bezier(.16,1,.3,1)}
@keyframes chat-dot{30%{opacity:.9;transform:translateY(-3px)}60%{opacity:.35;transform:none}}
@keyframes chat-reveal{from{color:transparent;clip-path:inset(0 calc(100% - 50px) calc(100% - 38px) 0 round calc(12px*var(--corners,1)))}to{clip-path:inset(0 round calc(12px*var(--corners,1)) calc(12px*var(--corners,1)) calc(12px*var(--corners,1)) calc(4px*var(--corners,1)))}}
.chat .row.entering{transform-origin:bottom left;animation:chat-in-left .24s cubic-bezier(.16,1,.3,1) both}
.chat .row.own.entering{transform-origin:bottom right;animation:chat-in-right .18s cubic-bezier(.16,1,.3,1) both}
.chat .row.typing.entering{animation:chat-fade .16s ease-out both}
@keyframes chat-in-left{from{opacity:0;transform:translate3d(-4px,8px,0) scale(.97)}}
@keyframes chat-in-right{from{opacity:0;transform:translate3d(4px,6px,0) scale(.98)}}
@keyframes chat-fade{from{opacity:0;transform:translateY(4px)}}
.chat .own .bubble{background:var(--accent);color:var(--on-accent);border-radius:calc(12px*var(--corners,1)) calc(12px*var(--corners,1)) calc(4px*var(--corners,1)) calc(12px*var(--corners,1))}
.chat .bubble span:not(.typing-dots){display:block}
.chat .bubble strong{display:block;margin-top:8px;font-size:16px;font-variant-numeric:tabular-nums}
.chat .bubble a{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:44px;margin-top:10px;padding:8px 12px;border:1px solid currentColor;border-radius:calc(8px*var(--corners,1));font-weight:600;text-decoration:none}
.chat .bubble a:hover{background:var(--bg)}
.chat .bubble a svg{flex:0 0 16px;height:16px}
.chat .privacy .bubble{font-size:13px;color:var(--muted)}
.chat .privacy .bubble a{display:inline;padding:0;border:0;background:none;font-weight:400;text-decoration:underline}
.chat .call{min-width:min(240px,100%);white-space:normal}
.chat .call b{display:flex;align-items:center;gap:8px;margin-bottom:4px}
.chat .call b svg{flex:0 0 20px;color:var(--accent-text)}
.chat .call a{justify-content:center;background:var(--accent);color:var(--on-accent);border-color:var(--accent)}
.chat .call a:hover{background:var(--accent);filter:brightness(.93)}
.chat .reply-status{display:flex;gap:8px;align-items:center;font-size:13px;color:var(--muted);padding-block:4px}
.chat .reply-status .typing-dots{color:var(--accent-text)}
.chat .reply-status i{width:5px;height:5px;opacity:.85}
.chat button.retry{color:var(--accent-text);font-size:13px;text-decoration:underline;text-underline-offset:3px}
.chat button.handoff{font-size:13px;font-weight:500;margin-left:-8px;color:var(--accent-text);text-decoration:underline;text-underline-offset:3px}
.chat .suggestions{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px}
.chat .suggestions button{max-width:100%;padding:8px 12px;border:1px solid var(--field);border-radius:calc(12px*var(--corners,1));color:var(--accent-text);font-weight:500;text-align:start;overflow-wrap:anywhere}
.chat .suggestions.entering{animation:chat-fade .24s ease-out both}
.chat button.download{display:block;max-width:100%;padding:0;text-decoration:underline;text-underline-offset:3px;overflow-wrap:anywhere;text-align:start}
.chat button.download:hover:not(:disabled){background:transparent;text-decoration-thickness:2px}
.chat .date{font-size:12px;color:var(--muted);text-align:center;margin:8px 0 12px}
.chat .new-reply{color:var(--accent-text);font-size:12px;border-bottom:1px solid var(--line);margin:10px 0;padding-bottom:4px}
.chat .email-card{border-radius:calc(14px*var(--corners,1));background:var(--surface);padding:12px;display:grid;gap:8px;margin-top:12px}
.chat .email-card label{font-size:12px;color:var(--muted)}
.chat .email-card input,.chat textarea{width:100%;min-width:0;background:var(--bg);color:var(--fg);border:1px solid var(--field);border-radius:calc(10px*var(--corners,1));padding:9px 10px;caret-color:var(--accent-text)}
.chat input::placeholder,.chat textarea::placeholder{color:var(--muted)}
.chat button.primary{background:var(--accent);color:var(--on-accent);padding:0 14px}
.chat button.primary:hover:not(:disabled){filter:brightness(.93);background:var(--accent)}
.chat footer{border-top:1px solid var(--line);padding:12px 14px;display:grid;grid-template-columns:minmax(0,1fr);max-height:65%;overflow:auto;overscroll-behavior:contain}
.chat #bchat-types,.chat .upload{font-size:12px;color:var(--muted);margin-bottom:8px}
.chat .upload{display:flex;gap:12px;align-items:center}
.chat .upload div{display:grid;flex:1}
.chat .upload button{color:var(--accent-text)}
.chat .upload progress{width:100%;height:8px;accent-color:var(--accent-text)}
.chat .send-error:not(:empty),.chat footer .notice:not(:empty){margin-bottom:8px}
.chat .composer{display:flex;align-items:flex-end;gap:8px}
.chat .attached{min-width:0;background:var(--surface);margin-bottom:10px;padding:0 10px 10px;border-radius:calc(10px*var(--corners,1));font-size:12px;color:var(--muted)}
.chat .attached div{display:flex;align-items:center;gap:8px;justify-content:space-between}
.chat .attached b{color:var(--fg);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.chat .attached button{padding:0;flex-shrink:0;color:var(--accent-text)}
.chat .composer .attach{color:var(--accent-text);margin-inline:-6px}
.chat textarea{min-height:44px;resize:none;field-sizing:content;max-height:96px;line-height:1.4}
.chat .counter{text-align:right;font-size:11px;color:var(--muted);font-variant-numeric:tabular-nums}
.chat .error{color:var(--warn);font-size:12px;overflow-wrap:anywhere}
.chat .notice{font-size:12px;color:var(--muted);overflow-wrap:anywhere}
.chat .captcha{position:relative}
.chat .captcha:is(.interactive,.slow){margin-bottom:8px}
.chat .captcha iframe{position:absolute;width:100%;height:78px;border:0;opacity:0;pointer-events:none}
.chat .captcha button,.chat .captcha p{display:none}
.chat .captcha.interactive iframe{position:static;width:100%;height:78px;border:0;opacity:1;pointer-events:auto}
.chat .captcha.interactive :is(button,p),.chat .captcha.slow button{display:block}
.chat[data-page]{position:relative;inset:auto;margin:24px auto;height:min(760px,calc(100dvh - 48px));width:min(540px,calc(100vw - 32px))}
@media(prefers-reduced-motion:reduce){.chat .typing-dots i,.chat .typed .bubble,.chat .row.row.entering,.chat .suggestions.entering{animation:none}}
@media(pointer:coarse){.chat textarea,.chat input{font-size:16px}}
@media(max-width:479px){
  .chat,.chat[data-page]{position:fixed;inset:0;margin:0;width:100%;height:100vh;height:var(--viewport,100dvh);top:var(--viewport-top,0px);border-radius:0}
  .chat header{padding-top:calc(10px + env(safe-area-inset-top))}
  .chat footer{padding-bottom:calc(12px + env(safe-area-inset-bottom) + var(--inset,0px))}
}
@media(max-height:550px){
  .chat footer{max-height:62%;overflow:auto}
  .chat .composer{position:sticky;bottom:0;background:var(--bg)}
}
`;
