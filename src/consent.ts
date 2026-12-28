// Self-contained OAuth screen. Do not load client-supplied images, fonts or scripts.
const copy = {
  zh: {
    title: "连接到 AstrBot",
    origin: "接收授权的网站",
    access:
      "该应用将获得你的 AstrBot API 密钥拥有的全部权限。请核对上方地址，只授权给你信任的应用。",
    label: "连接密钥",
    hint: "填写部署时设置的 AUTH_TOKEN。请勿输入 AstrBot API 密钥。",
    placeholder: "输入 AUTH_TOKEN",
    show: "显示密钥",
    hide: "隐藏密钥",
    cancel: "取消",
    approve: "允许连接",
    error: "密钥不正确，请核对 AUTH_TOKEN 后重试。",
    invalid: "授权请求无效或已过期，请回到应用重新发起连接。",
    pkce: "请在客户端启用 PKCE（S256），然后重新连接。",
  },
  en: {
    title: "Connect to AstrBot",
    origin: "Authorization destination",
    access:
      "This app will get all permissions granted to your AstrBot API key. Check the address above and continue only if you trust this app.",
    label: "Connection token",
    hint: "Use the AUTH_TOKEN you set during deployment. Keep your AstrBot API key private.",
    placeholder: "Enter AUTH_TOKEN",
    show: "Show token",
    hide: "Hide token",
    cancel: "Cancel",
    approve: "Allow access",
    error: "Incorrect token. Check your AUTH_TOKEN and try again.",
    invalid:
      "This authorization request is invalid or expired. Return to your app and reconnect.",
    pkce: "Enable PKCE (S256) in your client and reconnect.",
  },
};
const landscape = `<svg class="sky" aria-hidden="true" viewBox="0 0 500 150" preserveAspectRatio="xMidYMid slice">
<defs>
<linearGradient id="dusk" x2=".25" y2="1"><stop stop-color="#121939"/><stop offset=".52" stop-color="#404597"/><stop offset=".82" stop-color="#9586e1"/><stop offset="1" stop-color="#ffbeab"/></linearGradient>
<linearGradient id="moon" x2=".2" y2="1"><stop stop-color="#fffbea"/><stop offset="1" stop-color="#ffcdbc"/></linearGradient>
<radialGradient id="halo"><stop stop-color="#ffc2b0" stop-opacity=".66"/><stop offset="1" stop-color="#f9a4b0" stop-opacity="0"/></radialGradient>
<linearGradient id="trail"><stop stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
<path id="star" d="M0-5Q.6-.6 4 0Q.6.6 0 5Q-.6.6-4 0Q-.6-.6 0-5" fill="#fff"/>
</defs>
<path fill="url(#dusk)" d="M0 0h500v150H0z"/>
<circle cx="372" cy="89" r="115" fill="url(#halo)"/>
<g fill="#fff">${Array.from({ length: 84 }, (_, i) => `<circle cx="${(i * 197 + 11) % 497}" cy="${(i * i * 37 + 13 * i + 7) % 108}" r="${[0.45, 0.65, 0.85, 0.5][i % 4]}" opacity="${[0.7, 0.4, 0.85][i % 3]}"/>`).join("")}</g>
<use href="#star" x="227" y="62"/><use href="#star" x="458" y="29"/><use href="#star" x="151" y="81"/>
<path d="M263 55L356 10 264 57Z" fill="url(#trail)"/><circle fill="white" cx="264" cy="56" r="1.8"/>
<circle cx="372" cy="89" r="39" fill="url(#moon)"/>
<path fill="#7468b5" d="M0 87l60 7 27 9 31-2 35 11 63-15 19 2 31-10 33 9 22-4 25 8 37 3 17-8 46-7 54-19v79H0z"/>
<path fill="#444687" d="M0 83l40 12 21 1 62 19 23-2 53 10 53-9 15 2 23-8 35 4 10-3 37 9 38-11 37-22 53-1v66H0z"/>
<path fill="#292e61" d="M0 108l49-5 54 14 48 4 29 9 35-4 54 8 52-8 31 1 73-22 75-7v52H0z"/>
<g fill="#151c42"><path d="M0 108l26 3 24 7 43-2 39 8 45 6 43 11 70 6 61-10 62-9 32-13 55-10v45H0z"/>
<path d="M64 118V99h42v19zm2-22a19 19 0 0 1 38 0zM89 80l18-16 6 7-17 15z"/><path fill="#ffe1ae" d="M71 104h4v7h-4zm9 0h4v7h-4zm9 0h4v7h-4zm9 0h4v7h-4z"/></g>
</svg>`;
const css = `
*{box-sizing:border-box}
:root{color-scheme:light dark;--ink:#171b36;--sub:#555e78;--muted:#68718c;--panel:#fff;--line:#d7dcec;--field:#f6f7fd;--accent:#5044ce;--warn:#b12538;--bg:#eff1fa}
@media(prefers-color-scheme:dark){:root{--ink:#f0f1ff;--sub:#c0c5de;--muted:#acb2ce;--panel:#191d32;--line:#3a415e;--field:#11162a;--accent:#aca5ff;--warn:#ff9cae;--bg:#0e1121}}
body{margin:0;min-height:100vh;min-height:100svh;display:grid;place-items:center;padding:28px 16px;background:radial-gradient(ellipse at 12% 18%,#9083f021,transparent 54%),radial-gradient(ellipse at 94% 89%,#82baf12b,transparent 52%),var(--bg);color:var(--ink);font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Arial,"PingFang SC","Microsoft YaHei",sans-serif}
main{width:min(100%,488px);min-width:0;border-radius:24px;background:var(--panel);box-shadow:0 25px 70px -18px #1e235c36,0 3px 8px #1b214809;overflow:hidden}
header{position:relative;aspect-ratio:10/3;isolation:isolate}
.sky{position:absolute;inset:0;width:100%;height:100%;z-index:-1}
.brand{display:flex;align-items:center;gap:9px;color:white;padding:23px 30px;font-size:20px;letter-spacing:-.5px;font-weight:650}
.brand span{font:600 11px/1.5 ui-monospace,monospace;letter-spacing:1px;border:1px solid #ffffff55;padding:1px 6px;border-radius:6px}
section{padding:28px 34px 32px}
h1{margin:0 0 18px;font-size:27px;line-height:1.25;letter-spacing:-.7px}
.site{display:flex;gap:13px;align-items:center;border-radius:13px;background:var(--field);padding:13px 15px}
.site svg{color:var(--accent);flex:none}
small{font-size:12px;color:var(--sub);display:block}
bdi{display:block;overflow-wrap:anywhere;font-weight:600;line-height:1.45}
p{color:var(--sub);font-size:14px;margin:14px 0 22px}
label{display:block;font-weight:600;font-size:14px;margin-bottom:7px}
.field{position:relative}
input,button{font:inherit;color:inherit;background:transparent;border:1px solid var(--line);border-radius:11px}
input{width:100%;padding:12px 48px 12px 14px;font-size:16px;height:48px}
input::placeholder{color:var(--muted)}
input:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px #8071ed30}
input[aria-invalid=true]{border-color:var(--warn)}
button{cursor:pointer;display:flex;align-items:center;justify-content:center;gap:9px;min-height:46px;font-weight:600;transition:background .15s}
button:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
button:hover{background:var(--field)}
#toggle{position:absolute;top:3px;right:4px;border:0;color:var(--sub);min-height:42px;width:42px}
#toggle[aria-pressed=false] path:last-child{display:none}
#hint{font-size:13px;color:var(--muted);margin:8px 0 0}
#err{color:var(--warn);margin:8px 0 0;font-size:13px}
footer{display:grid;grid-template-columns:1fr 1.8fr;gap:12px;margin-top:25px}
.allow{background:#5145ce;border-color:#493fc0;color:#fff;box-shadow:0 3px 7px #3f35ae24}
.allow:hover{background:#4237b4}
@media(max-width:500px){section{padding:22px}h1{font-size:24px}.brand{padding:14px 20px;font-size:18px}main{border-radius:19px}body{padding:16px 12px}footer{gap:8px}}
`;
function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
type Screen =
  { origin: string; incorrect?: boolean } | { error: "invalid" | "pkce" };
export function consent(request: Request, screen: Screen) {
  const language = /^zh\b/i.test(request.headers.get("accept-language") ?? "")
    ? "zh"
    : "en";
  const t = copy[language];
  const nonce = crypto.randomUUID();
  const status = "error" in screen ? 400 : screen.incorrect ? 403 : 200;
  const body =
    "error" in screen
      ? `<p role="alert">${t[screen.error]}</p>`
      : `
<div class="site">
<svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" aria-hidden="true"><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></svg>
<div><small>${t.origin}</small><bdi dir="ltr">${escapeHtml(screen.origin)}</bdi></div>
</div>
<p>${t.access}</p>
<form id="cancel" method="post"><input type="hidden" name="action" value="deny"></form>
<form method="post">
<label for="key">${t.label}</label>
<div class="field"><input id="key" name="key" type="password" placeholder="${t.placeholder}" autocomplete="off" autocapitalize="none" spellcheck="false" required aria-describedby="hint${screen.incorrect ? " err" : ""}" aria-invalid="${!!screen.incorrect}">
<button type="button" id="toggle" aria-label="${t.show}" aria-pressed="false"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M2 12Q12-3 22 12Q12 27 2 12Z"/><circle cx="12" cy="12" r="3"/><path d="M3 3l18 18"/></svg></button></div>
${screen.incorrect ? `<p role="alert" id="err">${t.error}</p>` : ""}
<p id="hint">${t.hint}</p>
<footer><button type="submit" form="cancel">${t.cancel}</button>
<button class="allow" type="submit" name="action" value="allow">${t.approve}<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h16m-6-6 6 6-6 6"/></svg></button></footer>
</form>
<script nonce="${nonce}">
const token=document.getElementById('key'),toggle=document.getElementById('toggle')
toggle.onclick=()=>{
 const visible=token.type==='password'
 token.type=visible?'text':'password'
 toggle.setAttribute('aria-pressed',String(visible))
 toggle.setAttribute('aria-label',visible?'${t.hide}':'${t.show}')
}

</script>`;
  return new Response(
    `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${t.title}</title><style nonce="${nonce}">${css}</style></head>
<body><main><header>${landscape}<div class="brand"><svg width="26" height="26" viewBox="0 0 28 28" aria-hidden="true" fill="white"><path d="M14 0Q16 12 28 14Q16 16 14 28Q12 16 0 14Q12 12 14 0"/><circle cx="23" cy="5" r="2"/></svg>AstrBot <span>MCP</span></div></header>
<section><h1>${t.title}</h1>${body}</section></main></body></html>`,
    {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'`,
        "Referrer-Policy": "strict-origin",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        Vary: "Accept-Language",
      },
    },
  );
}
