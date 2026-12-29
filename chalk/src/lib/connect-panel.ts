// Shared "Lab 로그인으로 연결" panel for the instructor pages.
//
// A page marks the spot with CONNECT_MARKER; withConnectPanel() puts the panel and
// its script there, so it runs before the page's own script. The script reads
// GET /connect/status (member, expiry and scope list, never a token) and exposes
//   window.chalkConnection = { ready, current, refresh(), disconnect(), onChange(fn) }
// Pages send no Authorization header: the server takes the issuer from the
// httpOnly session (src/lib/connect.ts).

export const CONNECT_MARKER = "<!--@chalk-connect-->";

export const CONNECT_PANEL_SCRIPT = String.raw`(()=>{
if(window.chalkConnection)return;
const listeners=new Set();let current=null,expiryTimer,revision=0,knownExpiry=NaN,byUser=false;
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
const button=(label,fn,cls)=>{const b=node('button',label,cls);b.type='button';b.onclick=fn;return b;};
const go=()=>{location.assign('/connect/start?next='+encodeURIComponent(location.pathname));};
function draw(){for(const box of document.querySelectorAll('[data-chalk-connect]')){
 const focused=box.contains(document.activeElement)?document.activeElement.textContent:null;
 const status=box.querySelector('[role="status"]'),s=current;
 for(const b of box.querySelectorAll('button'))b.remove();
 if(!s){box.dataset.state='checking';status.textContent='강사 연결을 확인하고 있습니다…';continue;}
 if(s.connected){box.dataset.state='connected';const until=new Date(s.expires_at);
  status.textContent=(s.member&&s.member.name?s.member.name+' · ':'')+'Lab 로그인으로 연결됨 · '+until.toLocaleString()+'까지';
  box.append(button('다시 연결',go),button('연결 해제',disconnect,'ghost'));
 }else{box.dataset.state=s.expired?'expired':s.unavailable?'unknown':'disconnected';
  status.textContent=s.expired?'강사 연결이 만료됐습니다. 다시 연결해주세요.':s.unavailable?'강사 연결 상태를 확인하지 못했습니다. 네트워크를 확인한 뒤 다시 시도해주세요.':s.configured===false?'Lab 연결이 아직 설정되지 않았습니다. 운영진에게 알려주세요.':'Lab 멤버 로그인으로 강사 권한을 연결합니다. 강사 토큰은 입력하지 않습니다.';
  if(s.configured!==false)box.append(button(s.expired?'다시 연결':'Lab 로그인으로 연결',go,'primary'));}
 // Keep focus inside the panel when the pressed button was replaced; never pull it in from elsewhere.
 if(focused!==null)([...box.querySelectorAll('button')].find(b=>b.textContent===focused)||box.querySelector('button'))?.focus();}}
function scheduleExpiry(){clearTimeout(expiryTimer);const expires=current&&current.connected?Date.parse(current.expires_at):NaN;
 // Invalid dates do not poll; overdue or far-future values are clamped to the timer limits.
 if(Number.isFinite(expires)){const delay=expires-Date.now();expiryTimer=setTimeout(delay>2147483647?scheduleExpiry:()=>read(true),Math.min(2147483647,Math.max(1000,delay)));}}
// auto: the expiry timer's own read. It redraws only the panel and tells no page listener,
// so no page clears an open editor or a typed draft because the deadline passed.
async function read(auto){const version=++revision,user=byUser;byUser=false;clearTimeout(expiryTimer);let state;
 try{const r=await fetch('/connect/status',{cache:'no-store',credentials:'same-origin'});state=r.ok?await r.json():{connected:false,unavailable:true};}catch{state={connected:false,unavailable:true};}
 // A late read must not restore a connection that was just disconnected.
 if(version!==revision)return current;
 // The cookie can vanish at expiry: a connected:false after the known deadline is an expiry.
 if(state.connected)knownExpiry=Date.parse(state.expires_at);
 else if(state.configured!==false&&Date.now()>=knownExpiry)state={...state,expired:true};
 // by_user tells listeners that the instructor pressed disconnect; every other loss is automatic and must keep drafts.
 if(user&&!state.connected)state={...state,by_user:true};
 current=state;scheduleExpiry();
 draw();if(auto!==true)for(const f of listeners){try{f(current);}catch{}}return current;}
async function disconnect(){++revision;knownExpiry=NaN;clearTimeout(expiryTimer);try{await fetch('/connect/disconnect',{method:'POST',credentials:'same-origin'});}catch{}byUser=true;return read();}
draw();const ready=read();
window.chalkConnection={ready,get current(){return current;},refresh:()=>read(),disconnect,onChange(f){listeners.add(f);}};
})();`;

// The attribute keeps `<script>` (bare) meaning "the page's own script" for the
// page-contract tests that read it; the browser runs both the same way.
const PANEL = `<div class="chalk-connect" data-chalk-connect><p role="status" aria-live="polite"></p></div><script data-chalk-connect-panel>${CONNECT_PANEL_SCRIPT}</script>`;

export function withConnectPanel(html: string): string {
  return html.includes(CONNECT_MARKER) ? html.replace(CONNECT_MARKER, () => PANEL) : html;
}
