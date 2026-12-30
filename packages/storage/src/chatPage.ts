// packages/storage/src/chatPage.ts
//
// What a website visitor sees of live chat: the button for the business's
// website, and the chat itself. Both are sent out by the relay (chatRelay.ts).
//
// Unlike the forms, a chat can't work without a script. There's one, it's ours,
// and it runs by nonce. Everything anyone types is put on the page as text,
// never as HTML.

import { esc, PublicForm, textOn } from './webForms';

const inScript = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

/* Runs in the visitor's browser. Plain JavaScript, so it can be sent as it is. */
const CLIENT = `
var $=function(i){return document.getElementById(i)},K='chat:'+C.id,me=null,ws=null,wait=1000,over=false,here=true,auto=false,seen={},queue=[],answered=false,slow;
function load(){try{return JSON.parse(sessionStorage.getItem(K))}catch(e){return null}}
function keep(v){try{v?sessionStorage.setItem(K,JSON.stringify(v)):sessionStorage.removeItem(K)}catch(e){}}
function show(w){['start','talk','done'].forEach(function(x){$(x).hidden=x!==w})}
function status(t){$('status').textContent=t}
function add(m,sending){
  var p=seen[m.id];
  if(!p){p=document.createElement('div');p.className='m '+(m.from==='us'?'us':'them');
    var b=document.createElement('b');b.textContent=m.from==='us'?m.name:'You';
    var s=document.createElement('span');s.textContent=m.text;p.appendChild(b);p.appendChild(s);
    (m.links||[]).forEach(function(l){var a=document.createElement('a');a.href='/help/'+encodeURIComponent(l.id);a.target='_blank';a.rel='noopener';a.textContent=l.title;p.appendChild(a)});
    $('log').appendChild(p);seen[m.id]=p;$('log').scrollTop=$('log').scrollHeight;
    if(m.from==='us'){if(!m.auto)answered=true;if(parent!==window)parent.postMessage('biscuit-chat-said','*')}}
  p.classList.toggle('sending',!!sending);say()}
function say(){$('auto').hidden=!auto;status(!ws||ws.readyState!==1?'Connecting…':auto?(here?'Automatic replies, from our help pages. Ask for a person if they don’t help.':'Automatic replies, from our help pages. Nobody’s here right now, so if they don’t help, ask for a person and we’ll reply by email.'):!here&&!answered?'Nobody’s here right now. We have your messages and will reply by email.':!here?'We’ve had to step away. We have your messages and will reply by email.':answered?'':slow?'Sorry to keep you waiting. You can stay, or leave it with us: we’ll reply by email.':'We’ve got your message. Someone will be with you shortly.')}
function finish(t){over=true;keep(null);if(ws)ws.close();$('why').textContent=t;show('done');$('done').focus()}
function connect(){
  ws=new WebSocket(location.origin.replace(/^http/,'ws')+'/c/'+C.id+'/socket',['biscuit',me.id+'.'+me.secret]);
  ws.onopen=function(){wait=1000};
  ws.onmessage=function(e){if(e.data==='pong')return;var m=JSON.parse(e.data);
    if(m.t==='all'){here=m.here;auto=!!m.auto;m.lines.forEach(function(l){add(l)});var had={};m.lines.forEach(function(l){had[l.id]=1});
      queue=queue.filter(function(q){return!had[q.id]});queue.forEach(send);say()}
    if(m.t==='line'){auto=!!m.auto;queue=queue.filter(function(q){return q.id!==m.line.id});add(m.line)}
    if(m.t==='here'){here=m.here;say()}
    if(m.t==='slow')status('That’s a lot of messages at once. Give it a minute.');
    if(m.t==='ended')finish('This chat has ended. We have a copy of it, and your email address if we need to follow up.')};
  ws.onclose=function(){if(over)return;say();setTimeout(connect,wait);wait=Math.min(wait*2,30000)}}
function send(q){if(ws&&ws.readyState===1)ws.send(JSON.stringify({t:'say',id:q.id,text:q.text}))}
function begin(){show('talk');connect();setTimeout(function(){slow=true;say()},90000);$('text').focus()}
setInterval(function(){if(ws&&ws.readyState===1)ws.send('ping')},30000);
$('start').onsubmit=function(e){e.preventDefault();var f=e.target,b=f.querySelector('button');b.disabled=true;$('bad').textContent='';
  fetch('/c/'+C.id+'/start',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:f.name.value,email:f.email.value,message:f.message.value,website:f.website.value,token:C.token})})
  .then(function(r){return r.json()}).then(function(r){
    if(r.token)C.token=r.token;
    if(r.missed)return finish('Sorry, we’ve just missed you. We have your message and will reply by email.');
    if(!r.id){b.disabled=false;$('bad').textContent=r.error||'That didn’t send. Please try again.';return}
    me={id:r.id,secret:r.secret};keep(me);begin()})
  .catch(function(){b.disabled=false;$('bad').textContent='That didn’t send. Check you’re online and try again.'})};
$('talk').onsubmit=function(e){e.preventDefault();var t=$('text').value.trim();if(!t)return;
  var q={id:crypto.randomUUID(),from:'them',name:'',text:t};queue.push(q);add(q,true);send(q);$('text').value='';$('text').focus()};
$('text').onkeydown=function(e){if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();$('talk').requestSubmit()}};
$('end').onclick=function(){if(ws&&ws.readyState===1)ws.send('{"t":"end"}');else finish('You’ve left the chat.')};
function press(t){return function(){if(ws&&ws.readyState===1)ws.send(JSON.stringify({t:t}))}}
$('solved').onclick=press('solved');$('person').onclick=press('person');
$('again').onclick=function(){location.reload()};
me=load();
if(me)begin();else if(!C.open)location.replace(C.form);else{show('start')}
`;

/** The chat, as a page or inside the button's panel. */
export function renderChat(form: PublicForm, o: { id: string; open: boolean; /** Nobody's here, but help articles can answer. */ auto?: boolean; token: string; nonce: string; embed: boolean }): string {
  const formLink = `/f/${o.id}?away=1${o.embed ? '&embed=1' : ''}`;
  const c = form.colour, on = textOn(c);
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(`Chat | ${form.business}`)}</title><style>
*{box-sizing:border-box}[hidden]{display:none!important}html,body{height:100%}body{margin:0;font:1rem/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1f2937;background:#fff}
main{height:100%;max-width:40rem;margin:0 auto;display:flex;flex-direction:column}header{background:${c};color:${on};padding:.85rem 1rem}h1{font-size:1.05rem;margin:0}
form,#done{padding:1rem;display:flex;flex-direction:column}#start,#done{overflow:auto}#talk{flex:1;min-height:0;padding:0}
label{font-weight:600;margin:.6rem 0 .2rem}input,textarea{width:100%;font:inherit;padding:.55rem .65rem;border:1px solid #6b7280;border-radius:.5rem;background:#fff;color:#111827}
button{font:inherit;font-weight:700;margin-top:1rem;padding:.65rem 1.2rem;border:0;border-radius:.5rem;background:${c};color:${on};cursor:pointer}button:disabled{opacity:.6}
:focus-visible{outline:3px solid #2563eb;outline-offset:2px}small{color:#4b5563;margin-top:.8rem}.x{position:absolute;left:-9999px}#bad{color:#b91c1c;margin:.6rem 0 0}
#log{flex:1;overflow-y:auto;padding:1rem;display:flex;flex-direction:column;gap:.6rem}.m{max-width:85%;padding:.5rem .75rem;border-radius:.75rem;background:#e5e7eb;white-space:pre-wrap;overflow-wrap:anywhere}
.m b{display:block;font-size:.75rem;color:#374151}.m.them{align-self:flex-end;background:#dbeafe}.m.us{align-self:flex-start}.sending{opacity:.6}.m a{display:block;margin-top:.35rem;color:#1d4ed8}#auto{display:flex;flex-wrap:wrap;gap:.5rem;padding:0 1rem .5rem}#auto button{margin:0;padding:.4rem .8rem;background:#fff;color:#111827;border:1px solid #6b7280;font-size:.9rem}
#status{margin:0;padding:0 1rem .5rem;color:#4b5563;font-size:.9rem;min-height:1.6rem}.row{display:flex;gap:.5rem;padding:.75rem 1rem;border-top:1px solid #d1d5db;align-items:flex-end}.row button{margin:0}
#end{background:none;color:#374151;text-decoration:underline;font-weight:400;font-size:.9rem;margin:0;padding:.2rem 1rem .8rem;align-self:flex-start}
</style></head><body><main><header><h1>${esc(form.business)}</h1></header>
<noscript><p style="padding:1rem">Chat needs JavaScript. <a href="${formLink}">Send us a message instead</a>.</p></noscript>
<form id="start" hidden>${o.auto ? '<p style="margin:0">Nobody’s here right now, but our help pages may have your answer. If not, we’ll reply by email.</p>' : ''}<label for="name">Your name</label><input id="name" name="name" required maxlength="200" autocomplete="name"><label for="email">Email, in case we get cut off</label><input id="email" name="email" type="email" required maxlength="254" autocomplete="email"><label for="message">How can we help?</label><textarea id="message" name="message" rows="3" required maxlength="1000"></textarea><div class="x" aria-hidden="true"><label for="website">Leave this empty</label><input id="website" name="website" tabindex="-1" autocomplete="off"></div><p id="bad" role="alert"></p><button type="submit">Start chat</button><small>${esc(form.business)} keeps a copy of the chat and will use your details to reply to you.${form.privacyUrl ? ` <a href="${esc(form.privacyUrl)}" target="_blank" rel="noopener noreferrer">Privacy notice</a>` : ''}</small></form>
<form id="talk" hidden><div id="log" role="log" aria-live="polite" tabindex="0" aria-label="Messages"></div><p id="status" role="status"></p><div id="auto" hidden><button type="button" id="solved">That answered it</button><button type="button" id="person">I need a person</button></div><div class="row"><textarea id="text" rows="2" maxlength="1000" aria-label="Your message"></textarea><button type="submit">Send</button></div><button type="button" id="end">End chat</button></form>
<div id="done" tabindex="-1" hidden><p id="why" role="status"></p><button type="button" id="again">Start again</button></div>
</main><script nonce="${o.nonce}">(function(){var C=${inScript({ id: o.id, open: o.open, token: o.token, form: formLink })};${CLIENT}})()</script></body></html>`;
}

/** The button, for the business's own website. Styles are set one by one, so a site's rules about style sheets can't break it. */
export function widgetScript(form: PublicForm, o: { id: string; open: boolean; auto?: boolean; origin: string }): string {
  return `(function(){var C=${inScript({ id: o.id, label: o.auto ? 'Ask us a question' : o.open ? 'Chat with us' : 'Send us a message', open: o.open, origin: o.origin, colour: form.colour, text: textOn(form.colour), title: `Chat with ${form.business}` })};
var K='biscuit-chat-'+C.id;if(window[K])return;window[K]=1;
function css(e,s){for(var k in s)e.style[k]=s[k]}
function start(){
var host=document.createElement('div'),root=host.attachShadow({mode:'open'}),b=document.createElement('button'),f=null,open=false,label=C.label;
css(host,{position:'fixed',right:'16px',bottom:'16px',zIndex:'2147483000'});
css(b,{font:'600 16px system-ui,sans-serif',padding:'12px 20px',border:'0',borderRadius:'999px',cursor:'pointer',background:C.colour,color:C.text,boxShadow:'0 2px 10px rgba(0,0,0,.3)',float:'right'});
b.type='button';b.textContent=label;b.setAttribute('aria-expanded','false');
function save(v){try{v?sessionStorage.setItem(K,'1'):sessionStorage.removeItem(K)}catch(e){}}
function toggle(){open=!open;save(open);
if(open&&!f){f=document.createElement('iframe');f.title=C.title;f.src=C.origin+'/c/'+C.id+'?embed=1';css(f,{display:'block',width:'min(380px,calc(100vw - 32px))',height:'min(560px,calc(100vh - 100px))',border:'1px solid #9ca3af',borderRadius:'12px',background:'#fff',marginBottom:'12px',boxShadow:'0 6px 30px rgba(0,0,0,.3)'});root.insertBefore(f,b)}
if(f)f.style.display=open?'block':'none';b.textContent=open?'Close':label;b.setAttribute('aria-expanded',String(open))}
b.onclick=toggle;
addEventListener('message',function(e){if(f&&e.source===f.contentWindow&&e.data==='biscuit-chat-said'&&!open)b.textContent='New message'});
root.appendChild(b);document.body.appendChild(host);
try{if(sessionStorage.getItem(K))toggle()}catch(e){}}
document.body?start():addEventListener('DOMContentLoaded',start)})();`;
}
