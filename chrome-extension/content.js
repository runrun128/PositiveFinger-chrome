(()=>{'use strict';if(globalThis.__PFInstalled)return;globalThis.__PFInstalled=true;let enabled=false,sound=false,lastAt=0,audio,inputTimer;
 const editor=e=>{const t=e.target;if(!(t instanceof Element))return null;const el=t.closest('textarea,input,[contenteditable]');if(!el||el.getAttribute('contenteditable')==='false')return null;const tag=el.matches('[contenteditable]')?'CONTENTEDITABLE':el.tagName;const privateField=!!el.closest('[data-pf-private]')||!!el.closest('form')?.querySelector('input[type=password]')||el.getAttribute('aria-hidden')==='true';return PFEngine.eligible({tag,type:el.type,autocomplete:el.getAttribute('autocomplete')||'',hint:[el.id,el.getAttribute('name'),el.getAttribute('aria-label'),el.getAttribute('placeholder')].filter(Boolean).join(' '),privateField})?el:null};
 function clickSound(){if(!sound)return;try{audio??=new AudioContext();if(audio.state==='suspended')audio.resume();const oscillator=audio.createOscillator(),gain=audio.createGain();oscillator.type='triangle';oscillator.frequency.value=820;gain.gain.setValueAtTime(.025,audio.currentTime);gain.gain.exponentialRampToValueAtTime(.0001,audio.currentTime+.025);oscillator.connect(gain).connect(audio.destination);oscillator.start();oscillator.stop(audio.currentTime+.03)}catch{}}
 async function detect(text) {
   if (!enabled || !text || Date.now() - lastAt < 30000 || !PFEngine.isPositive(text)) return;
   lastAt = Date.now();
   try {
     await chrome.runtime.sendMessage({type: 'detected', requestId: crypto.randomUUID()});
   } catch {
     enabled = false;
   }
 }
 // YouTube comments can be posted with a button, without an Enter key.
 document.addEventListener('input',e=>{if(!enabled||!e.isTrusted||e.isComposing)return;const el=editor(e);if(!el)return;clearTimeout(inputTimer);inputTimer=setTimeout(()=>detect((el.value??el.textContent??'').slice(-2000)),700)},true);
 document.addEventListener('compositionstart', () => clearTimeout(inputTimer), true);
 document.addEventListener('compositionend', e => {
   if (!enabled || !e.isTrusted) return;
   const el = editor(e);
   if (!el) return;
   clearTimeout(inputTimer);
   inputTimer = setTimeout(() => detect((el.value ?? el.textContent ?? '').slice(-2000)), 700);
 }, true);
 document.addEventListener('keydown',e=>{if(!enabled||!e.isTrusted)return;const el=editor(e);if(!el)return;if(!e.metaKey&&!e.ctrlKey&&!e.altKey&&(e.key.length===1||['Backspace','Enter'].includes(e.key)))clickSound();if(e.key==='Enter'&&!e.isComposing&&e.keyCode!==229){const value=el.value??el.textContent??'';detect(value.slice(-2000))}},true);
 chrome.runtime.onMessage.addListener(msg=>{if(msg.type==='settings'){if(typeof msg.enabled==='boolean')enabled=msg.enabled;if(typeof msg.sound==='boolean')sound=msg.sound}});
})();
