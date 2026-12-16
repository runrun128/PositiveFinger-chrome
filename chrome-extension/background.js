import './engine.js';
import { catalog } from './catalog.js';
const BASE='https://ctyzaihzltcncspujmnb.supabase.co',KEY='sb_publishable_iMRH0X5OmCc3yy7BkNMAgg_HTKChfT1';
// Content scripts can never read access or refresh tokens.
const ready=Promise.all([chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'}),chrome.storage.session.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'})]);
let chain=Promise.resolve();
class RequestError extends Error {
 constructor(status, message) { super(message); this.status = status }
 get definitive() { return this.status >= 400 && this.status < 500 && ![408, 429].includes(this.status) }
}
const companionIDs = new Set(catalog.companions.map(companion => companion.id));
let refreshPromise;
async function activeSession() {
 const {session} = await chrome.storage.local.get('session');
 if (!session) throw Error('先にログインしてください');
 if (session.expires_at * 1000 >= Date.now() + 90000) return session;
 if (!refreshPromise) {
  refreshPromise = (async () => {
   const response = await fetch(BASE + '/auth/v1/token?grant_type=refresh_token', {
    method:'POST',headers:{apikey:KEY,'Content-Type':'application/json'},
    body:JSON.stringify({refresh_token:session.refresh_token}),signal:AbortSignal.timeout(15000)
   });
   if (!response.ok) throw new RequestError(response.status, 'ログインし直してください');
   const updated = await response.json();
   await chrome.storage.local.set({session:updated});
   return updated;
  })().finally(() => { refreshPromise = undefined });
 }
 return refreshPromise;
}

async function request(path, body = {}, auth = true) {
 const session = auth ? await activeSession() : null;
 const response = await fetch(BASE + path, {
  method:'POST', headers:{apikey:KEY,'Content-Type':'application/json',...(session ? {Authorization:'Bearer ' + session.access_token} : {})},
  body:JSON.stringify(body),signal:AbortSignal.timeout(15000)
 });
 const value = await response.json().catch(() => null);
 if (!response.ok) throw new RequestError(response.status, value?.message || value?.msg || '通信できませんでした');
 return value;
}

async function sync() {
 const state = await request('/rest/v1/rpc/pf_bootstrap');
 await chrome.storage.session.set({state});
 return state;
}

async function missions() {
 try { return await request('/rest/v1/rpc/pf_daily_missions') }
 catch (error) {
  // Keep the rest of the account usable if the mission service is unavailable.
  return {error: error.message};
 }
}

function pendingAction(pending, user) {
 if (pending?.user !== user || typeof pending.intent !== 'string') return null;
 const [action, item, day] = pending.intent.split(':');
 return {action, item: item || undefined, day: day || undefined};
}

async function accountData() {
 const {session, sound = false, pending, lastPrize, sites = []} = await chrome.storage.local.get(
  ['session', 'sound', 'pending', 'lastPrize', 'sites']
 );
 const {enabledTabs = []} = await chrome.storage.session.get('enabledTabs');
 const [tab] = await chrome.tabs.query({active:true, currentWindow:true});
 const pattern = sitePattern(tab?.url);
 const user = session?.user?.id;
 const settings = {
  available: !!pattern,
  site: pattern?.slice(0, -2) ?? '',
  enabled: enabledTabs.includes(tab?.id),
  saved: sites.includes(pattern)
 };
 const local = {sound, settings, pending: user ? pendingAction(pending, user) : null,
  prize: lastPrize?.user === user && companionIDs.has(lastPrize?.item) ? lastPrize.item : null};
 if (!user) return {...local, signedIn:false, state:null};
 try {
  const [state, daily] = await Promise.all([sync(), missions()]);
  return {...local, signedIn:true, state, daily};
 } catch (error) {
  const {state = null} = await chrome.storage.session.get('state');
  return {...local, signedIn:true, state, syncError:error.message};
 }
}

async function operation(action, item, day) {
 const {session, pending} = await chrome.storage.local.get(['session', 'pending']);
 if (!session) throw Error('先にログインしてください');
 const intent = action + ':' + (item || '') + (day ? ':' + day : '');
 if (pending && (pending.user !== session.user.id || pending.intent !== intent)) {
  throw Error('前の操作の結果が未確認です。先に「結果を確認」を押してください。');
 }
 const record = pending || {id: crypto.randomUUID(), user:session.user.id, intent};
 await chrome.storage.local.set({pending:record});
 try {
  let result;
  if (action === 'dailyMission') {
   result = await request('/rest/v1/rpc/pf_claim_daily_mission', {
    p_mission:item, p_day:day, p_request:record.id
   });
  } else {
   result = await request('/rest/v1/rpc/pf_action', {
    p_action:action, p_request:record.id, ...(item ? {p_item:item} : {})
   });
  }
  if (action === 'gacha') {
   if (!companionIDs.has(result?.item)) {
    throw Error('抽選結果を確認できませんでした。「結果を確認」で同じ抽選を確認できます。');
   }
   await chrome.storage.local.set({lastPrize:{user:session.user.id, item:result.item}});
  }
  await chrome.storage.local.remove('pending');
  return {result, ...(await accountData())};
 } catch (error) {
  if (error instanceof RequestError && error.definitive) {
   await chrome.storage.local.remove('pending');
  }
  throw error;
 }
}

function sitePattern(url){try{const u=new URL(url);return ['https:','http:'].includes(u.protocol)?u.origin+'/*':null}catch{return null}}
async function enableTab(tab){if(!tab?.id)return;const {session,sound=false}=await chrome.storage.local.get(['session','sound']);if(!session)return;await chrome.scripting.executeScript({target:{tabId:tab.id},files:['rust-judge.js','engine.js','content.js']});
 // A restricted embedded frame must not prevent the main YouTube editor from working.
 try{await chrome.scripting.executeScript({target:{tabId:tab.id,allFrames:true},files:['rust-judge.js','engine.js','content.js']})}catch{}const {enabledTabs=[]}=await chrome.storage.session.get('enabledTabs');await chrome.storage.session.set({enabledTabs:[...new Set([...enabledTabs,tab.id])]});await chrome.tabs.sendMessage(tab.id,{type:'settings',enabled:true,sound})}
async function handle(msg,sender){await ready;const popup=sender.id===chrome.runtime.id&&sender.url===chrome.runtime.getURL('popup.html');
 if(!popup){if(sender.id!==chrome.runtime.id||!sender.tab?.id||msg?.type!=='detected'||!PFEngine.validRequest(msg.requestId))throw Error('無効なリクエスト');const prefs=await chrome.storage.session.get(['enabledTabs','lastDetection']);if(!prefs.enabledTabs?.includes(sender.tab.id))throw Error('このページはオフです');if(Date.now()-(prefs.lastDetection||0)<30000)return {awarded:false};await chrome.storage.session.set({lastDetection:Date.now()});const result=await request('/rest/v1/rpc/pf_action',{p_action:'expression',p_request:msg.requestId});await sync();return result}
 if(msg.type==='login'||msg.type==='signup'){const value=await request(msg.type==='signup'?'/auth/v1/signup':'/auth/v1/token?grant_type=password',{email:String(msg.email).trim(),password:String(msg.password)},false);if(!value.access_token)return {confirmation:true};await chrome.storage.local.set({session:value});await chrome.storage.session.remove(['state','lastDetection']);const saved=await chrome.storage.local.get('pending');if(saved.pending&&saved.pending.user!==value.user?.id)await chrome.storage.local.remove(['pending','lastPrize']);return accountData()}
 if(msg.type==='logout'){const {enabledTabs=[]}=await chrome.storage.session.get('enabledTabs');for(const id of enabledTabs)try{await chrome.tabs.sendMessage(id,{type:'settings',enabled:false})}catch{}await chrome.storage.local.remove(['session','pending','lastPrize']);await chrome.storage.session.remove(['state','enabledTabs','lastDetection']);return {ok:true}}
 if(msg.type==='state')return accountData();
 if(msg.type==='pending-state'){
  const {session,pending}=await chrome.storage.local.get(['session','pending']);
  return {pending:session?.user?.id ? pendingAction(pending,session.user.id) : null};
 }
 if(msg.type==='equip-companion'){
  if(!companionIDs.has(msg.item))throw Error('相棒を確認できませんでした');
  await request('/rest/v1/rpc/pf_equip',{p_slot:'character',p_item:msg.item});
  return accountData();
 }
 if(msg.type==='dismiss-prize'){
  await chrome.storage.local.remove('lastPrize');
  return {ok:true};
 }
 if(msg.type==='sound'){await chrome.storage.local.set({sound:!!msg.enabled});const {enabledTabs=[]}=await chrome.storage.session.get('enabledTabs');for(const id of enabledTabs)try{await chrome.tabs.sendMessage(id,{type:'settings',sound:!!msg.enabled})}catch{}return {ok:true}}
 if(msg.type==='site-save'){const [tab]=await chrome.tabs.query({active:true,currentWindow:true});const pattern=sitePattern(tab?.url);if(!pattern||!await chrome.permissions.contains({origins:[pattern]}))throw Error('サイトの許可を確認してください');const {sites=[]}=await chrome.storage.local.get('sites');await chrome.storage.local.set({sites:[...new Set([...sites,pattern])]});await enableTab(tab);return {ok:true}}
 if(msg.type==='site-remove'){const [tab]=await chrome.tabs.query({active:true,currentWindow:true});const pattern=sitePattern(tab?.url);if(!pattern)throw Error('通常のWebページで使ってください');const {sites=[]}=await chrome.storage.local.get('sites');await chrome.storage.local.set({sites:sites.filter(x=>x!==pattern)});const tabs=await chrome.tabs.query({url:pattern});for(const t of tabs){const {enabledTabs=[]}=await chrome.storage.session.get('enabledTabs');await chrome.storage.session.set({enabledTabs:enabledTabs.filter(id=>id!==t.id)});try{await chrome.tabs.sendMessage(t.id,{type:'settings',enabled:false})}catch{}}await chrome.permissions.remove({origins:[pattern]});return {ok:true}}
 if(msg.type==='enable'){const [tab]=await chrome.tabs.query({active:true,currentWindow:true});if(!tab?.id||!/^https?:/.test(tab.url||''))throw Error('通常のWebページで使ってください');const {session}=await chrome.storage.local.get('session');if(!session)throw Error('先にログインしてください');const {enabledTabs=[]}=await chrome.storage.session.get('enabledTabs');await chrome.scripting.executeScript({target:{tabId:tab.id},files:['rust-judge.js','engine.js','content.js']});await chrome.storage.session.set({enabledTabs:[...new Set([...enabledTabs,tab.id])]});const {sound=false}=await chrome.storage.local.get('sound');await chrome.tabs.sendMessage(tab.id,{type:'settings',enabled:true,sound});return {ok:true}}
 if(msg.type==='disable'){const [tab]=await chrome.tabs.query({active:true,currentWindow:true});if(!tab?.id)return {ok:true};const {enabledTabs=[]}=await chrome.storage.session.get('enabledTabs');await chrome.storage.session.set({enabledTabs:enabledTabs.filter(id=>id!==tab.id)});try{await chrome.tabs.sendMessage(tab.id,{type:'settings',enabled:false})}catch{}return {ok:true}}
 if(msg.type==='claim-mission'){
  if(!/^[a-z][a-z_]{0,30}$/.test(msg.item??'')||!/^\d{4}-\d{2}-\d{2}$/.test(msg.day??''))throw Error('ミッションを確認できませんでした');
  return operation('dailyMission',msg.item,msg.day);
 }
 if(msg.type==='action'&&['checkin','mission','gacha','exchange','join_event','claim_event'].includes(msg.action))return operation(msg.action,typeof msg.item==='string'?msg.item:undefined);
 throw Error('無効な操作');
}
chrome.runtime.onMessage.addListener((msg,sender,reply)=>{const task=chain.then(()=>handle(msg,sender));chain=task.catch(()=>{});task.then(data=>reply({ok:true,data}),error=>reply({ok:false,error:error.message}));return true});
chrome.tabs.onRemoved.addListener(async id=>{const {enabledTabs=[]}=await chrome.storage.session.get('enabledTabs');await chrome.storage.session.set({enabledTabs:enabledTabs.filter(x=>x!==id)})});
chrome.tabs.onUpdated.addListener(async(id,change)=>{if(change.status==='loading'){const {enabledTabs=[]}=await chrome.storage.session.get('enabledTabs');await chrome.storage.session.set({enabledTabs:enabledTabs.filter(x=>x!==id)})}});

chrome.tabs.onUpdated.addListener(async(id,change,tab)=>{if(change.status!=='complete'&&!change.url)return;try{const pattern=sitePattern(tab.url),{sites=[]}=await chrome.storage.local.get('sites');if(pattern&&sites.includes(pattern)&&await chrome.permissions.contains({origins:[pattern]}))await enableTab(tab)}catch{}});
