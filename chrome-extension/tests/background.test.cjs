const {test}=require('node:test');const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');
const catalog = JSON.parse(fs.readFileSync('chrome-extension/catalog.js','utf8').split('export const catalog = ')[1].trim().slice(0,-1));
function setup(network){const local={session:{access_token:'private',expires_at:9999999999,user:{id:'test'}}},session={enabledTabs:[7]},messages=[],requests=[],injections=[],updates=[];let listener;let granted=false,blockedFrames=false;const area=data=>({async setAccessLevel(v){assert.equal(v.accessLevel,'TRUSTED_CONTEXTS')},async get(keys){return Object.fromEntries((Array.isArray(keys)?keys:[keys]).map(k=>[k,data[k]]))},async set(v){Object.assign(data,v)},async remove(keys){for(const k of Array.isArray(keys)?keys:[keys])delete data[k]}});const chrome={storage:{local:area(local),session:area(session)},runtime:{id:'pf',getURL:p=>'chrome-extension://pf/'+p,onMessage:{addListener:f=>listener=f}},permissions:{contains:async()=>granted,remove:async()=>{granted=false;return true}},scripting:{executeScript:async options=>{injections.push(options);if(blockedFrames&&options.target.allFrames)throw Error('Cannot access contents of frame')}},tabs:{query:async()=>[{id:7,url:'https://www.youtube.com/watch?v=test'}],sendMessage:async(id,msg)=>messages.push({id,msg}),onRemoved:{addListener(){}},onUpdated:{addListener:f=>updates.push(f)}}};vm.runInNewContext(fs.readFileSync('chrome-extension/background.js','utf8').replace(/^import .*;$/gm,''),{chrome,PFEngine:require('../engine.js'),catalog,fetch:async(...args)=>{requests.push(args);if(network)return network(...args);throw Error('unexpected network')},URL,AbortSignal,crypto:require('node:crypto').webcrypto,Date,TypeError});return {local,session,messages,requests,injections,updates,grant:()=>{granted=true},blockFrames:()=>{blockedFrames=true},send:(msg,sender)=>new Promise(resolve=>listener(msg,sender,resolve))}}
test('web content cannot perform wallet actions or read account state',async()=>{const h=setup();for(const type of ['state','action','login','logout','equip-companion','claim-mission','pending-state','dismiss-prize']){const reply=await h.send({type,action:'gacha'},{id:'pf',tab:{id:7},url:'https://example.com'});assert.equal(reply.ok,false)}assert.equal(h.requests.length,0);assert.ok(h.local.session)});
test('detection requires an enabled tab and a valid event ID',async()=>{const h=setup();for(const [id,requestId] of [[8,'11111111-1111-4111-8111-111111111111'],[7,'invalid']]){const reply=await h.send({type:'detected',requestId},{id:'pf',tab:{id},url:'https://example.com'});assert.equal(reply.ok,false)}assert.equal(h.requests.length,0)});
test('logout disables injected scripts before removing credentials',async()=>{const h=setup();const reply=await h.send({type:'logout'},{id:'pf',url:'chrome-extension://pf/popup.html'});assert.equal(reply.ok,true);assert.equal(h.messages[0].id,7);assert.equal(h.messages[0].msg.enabled,false);assert.equal(h.local.session,undefined);assert.equal(h.session.enabledTabs,undefined)});

test('persistent site requires browser permission then reinjects after navigation',async()=>{const h=setup(),sender={id:'pf',url:'chrome-extension://pf/popup.html'};assert.equal((await h.send({type:'site-save'},sender)).ok,false);assert.equal(h.local.sites,undefined);h.grant();assert.equal((await h.send({type:'site-save'},sender)).ok,true);assert.equal(h.local.sites[0],'https://www.youtube.com/*');assert.equal(h.injections.length,2);await h.updates[1](7,{status:'complete'},{id:7,url:'https://www.youtube.com/another'});assert.equal(h.injections.length,4);await h.updates[1](7,{status:'complete'},{id:7,url:'https://other.example/'});assert.equal(h.injections.length,4);assert.equal((await h.send({type:'site-remove'},sender)).ok,true);assert.equal(h.local.sites.length,0);assert.equal(h.session.enabledTabs.length,0);assert.equal(h.messages.at(-1).msg.enabled,false)});

test('YouTube SPA URL updates reactivate a permitted site even without complete',async()=>{const h=setup();h.grant();await h.send({type:'site-save'},{id:'pf',url:'chrome-extension://pf/popup.html'});await h.updates[0](7,{status:'loading'});assert.equal(h.session.enabledTabs.length,0);await h.updates[1](7,{url:'https://www.youtube.com/watch?v=next'},{id:7,url:'https://www.youtube.com/watch?v=next'});assert.ok(h.session.enabledTabs.includes(7));assert.equal(h.messages.at(-1).msg.enabled,true)});
test('restricted embedded frames do not block the main editor',async()=>{const h=setup();h.grant();h.blockFrames();const reply=await h.send({type:'site-save'},{id:'pf',url:'chrome-extension://pf/popup.html'});assert.equal(reply.ok,true);assert.equal(h.injections[0].target.allFrames,undefined);assert.equal(h.messages.at(-1).msg.enabled,true)});

const popup = {id:'pf',url:'chrome-extension://pf/popup.html'};
const response = (body,status=200) => ({ok:status>=200&&status<300,status,async json(){return body}});
const sampleWallet = {wallet:{balance:25},profile:{equipped_character:'hana'},inventory:[{item_id:'hana',quantity:1}]};

test('new iOS companions can be equipped and day missions use the same server RPC', async () => {
  const h = setup(async(url, options) => {
    if (url.endsWith('/pf_bootstrap')) return response(sampleWallet);
    if (url.endsWith('/pf_daily_missions')) return response({day:'2026-12-13',items:[{id:'visit'}]});
    if (url.endsWith('/pf_equip')) {
      assert.deepEqual(JSON.parse(options.body), {p_slot:'character',p_item:'hana'});
      return response({});
    }
    if (url.endsWith('/pf_claim_daily_mission')) {
      const body = JSON.parse(options.body);
      assert.equal(body.p_mission,'visit');
      assert.equal(body.p_day,'2026-12-13');
      assert.ok(require('../engine.js').validRequest(body.p_request));
      return response({balance:30});
    }
    throw Error('unexpected route');
  });
  assert.equal((await h.send({type:'equip-companion',item:'made-up'},popup)).ok,false);
  const equip = await h.send({type:'equip-companion',item:'hana'},popup);
  assert.equal(equip.data.state.profile.equipped_character,'hana');
  assert.equal(equip.data.daily.items[0].id,'visit');
  assert.equal((await h.send({type:'claim-mission',item:'visit',day:'2026-12-13'},popup)).ok,true);
});

test('a retry reuses the draw UUID and an expanded prize stays visible after reopening', async () => {
  const requested = [];
  const h = setup(async(url,options) => {
    if (url.endsWith('/pf_action')) {
      requested.push(JSON.parse(options.body).p_request);
      if (requested.length === 1) return response({message:'timeout'},503);
      return response({item:'mochi'});
    }
    if (url.endsWith('/pf_bootstrap')) return response(sampleWallet);
    if (url.endsWith('/pf_daily_missions')) return response({items:[]});
    throw Error('unexpected route');
  });
  assert.equal((await h.send({type:'action',action:'gacha'},popup)).ok,false);
  assert.equal((await h.send({type:'pending-state'},popup)).data.pending.action,'gacha');
  const retry = await h.send({type:'action',action:'gacha'},popup);
  assert.equal(retry.data.prize,'mochi');
  assert.deepEqual(requested,[requested[0],requested[0]]);
  assert.equal((await h.send({type:'state'},popup)).data.prize,'mochi');
  await h.send({type:'dismiss-prize'},popup);
  assert.equal((await h.send({type:'state'},popup)).data.prize,null);
});

test('a successful draw is recoverable even if refreshing the account fails', async () => {
  const h = setup(async(url) => {
    if (url.endsWith('/pf_action')) return response({item:'sora'});
    return response({message:'offline'},503);
  });
  const reply = await h.send({type:'action',action:'gacha'},popup);
  assert.equal(reply.ok,true);
  assert.equal(reply.data.prize,'sora');
  assert.equal(reply.data.syncError,'offline');
  assert.equal(h.local.pending,undefined);
  assert.equal(h.local.lastPrize.item,'sora');
});
