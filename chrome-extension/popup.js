import { catalog } from './catalog.js';

const app = document.getElementById('app');
const notice = document.getElementById('status');
const refreshButton = document.getElementById('reload');
const paths = {
  home: '<path d="m3 10 9-7 9 7v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 21v-7h6v7"/>',
  capsule: '<rect x="4" y="8" width="16" height="8" rx="4" transform="rotate(-45 12 12)"/><path d="m9.2 9.2 5.6 5.6"/>',
  book: '<path d="M12 6a5 5 0 0 0-4-2H3v15h5a5 5 0 0 1 4 2 5 5 0 0 1 4-2h5V4h-5a5 5 0 0 0-4 2Z"/><path d="M12 6v15"/>',
  gift: '<path d="M3 9h18v4H3zM5 13h14v8H5zM12 9v12"/><path d="M12 9C5 9 6 2 9 4c2 1 3 5 3 5Zm0 0c7 0 6-7 3-5-2 1-3 5-3 5Z"/>',
  flag: '<path d="M5 21V4m0 1c5-5 9 4 14 0v10c-5 4-9-5-14 0"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2 6M20 5v6h-6"/>',
  sparkles: '<path d="M12 2c0 5-2 7-7 7 5 0 7 2 7 7 0-5 2-7 7-7-5 0-7-2-7-7ZM5 16v5m-2-3h5m12-4v5m-2-3h5"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  shield: '<path d="M12 22s7-3 7-10V5l-7-3-7 3v7c0 7 7 10 7 10Z"/><path d="m9 12 2 2 4-4"/>',
  eye: '<path d="M2 12s3-6 10-6 10 6 10 6-3 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>'
};
const tabs = [
  ['home', 'ホーム', 'home'], ['play', '相棒', 'capsule'], ['words', 'ことば', 'book'],
  ['shop', '交換所', 'gift'], ['events', 'イベント', 'flag']
];
const companions = new Map(catalog.companions.map(person => [person.id, person]));
const jst = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' });
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[c]);
const number = value => Math.max(0, Math.trunc(Number(value)) || 0);
const today = () => jst.format(new Date());
const locked = allow => allow ? '' : 'disabled';
const icon = name => `<svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;
refreshButton.innerHTML = icon('refresh');

let page = 'home';
let filter = 'すべて';
let data = null;
let busy = false;
let initialError = false;
let credentials = { email: '', password: '', showingPassword: false };

function message(text = '', error = false) {
  notice.textContent = text;
  notice.classList.toggle('error', error);
}

function readableError(error) {
  const text = String(error?.message || error);
  if (text.includes('Only permissions specified in the manifest')) {
    return '拡張機能を再読み込みし、この画面を開き直してください。';
  }
  if (text.includes('Invalid login credentials')) return 'メールアドレスかパスワードを確認してください。';
  if (text.includes('Email not confirmed')) return '確認メール内のリンクを開いてからログインしてください。';
  return text;
}

async function send(message) {
  const reply = await chrome.runtime.sendMessage(message);
  if (!reply?.ok) throw new Error(reply?.error || '接続できませんでした。');
  return reply.data;
}

function image(id, classes = '') {
  const companion = companions.get(id) ?? catalog.companions[0];
  return `<img class="character ${classes}" src="companions/${companion.id}.png" alt="" width="312" height="288">`;
}

function quantity(id) {
  return number(data?.state?.inventory?.find(row => row.item_id === id)?.quantity);
}

function isOwned(id) {
  return id === 'momo' || quantity(id) > 0;
}

function equipped() {
  const id = data?.state?.profile?.equipped_character;
  return companions.has(id) && isOwned(id) ? id : 'momo';
}

function wordOfDay() {
  return catalog.words[Number(today().replaceAll('-', '')) % catalog.words.length];
}

function render() {
  refreshButton.disabled = busy;
  app.setAttribute('aria-busy', String(data === null && !initialError));
  if (data === null) {
    app.innerHTML = initialError
      ? '<section class="panel"><h1>接続できませんでした</h1><button class="primary" data-command="reload">読み込み直す</button></section>'
      : '<div class="skeleton" aria-label="読み込み中"><i></i><i></i><i></i></div>';
  } else if (!data.signedIn) {
    app.innerHTML = renderAuth();
  } else {
    const navigation = tabs.map(([id, label, glyph]) =>
      `<button data-page="${id}" ${page === id ? 'aria-current="page"' : ''}>${icon(glyph)}<span>${label}</span></button>`
    ).join('');
    const views = {home, play, words, shop, events};
    app.innerHTML = `<nav class="tabs" aria-label="アプリ内メニュー">${navigation}</nav>`
      + pendingPanel()
      + (!data.state && data.prize && page === 'play' ? prizePanel() : '')
      + (data.state ? views[page]() : '<section class="panel"><h1>アカウントを読み込めませんでした</h1><button class="primary" data-command="reload">読み込み直す</button></section>')
      + '<button class="text-link" data-command="logout">ログアウト</button>';
  }
}

function renderAuth() {
  return `<section class="auth-hero">${image('momo')}<div><h1>ことばに、ごほうび。</h1>
    <p>iPhoneと同じアカウントで<br>相棒とポイントを共有できます。</p></div></section>
    <form id="auth" class="panel">
      <label for="email">メールアドレス</label>
      <input id="email" name="email" type="email" value="${escape(credentials.email)}" autocomplete="username" placeholder="you@example.com" required>
      <label for="password">パスワード</label>
      <div class="password"><input id="password" name="password" type="${credentials.showingPassword ? 'text' : 'password'}" autocomplete="current-password" required>
        <button type="button" class="icon-button" data-command="password" aria-label="パスワードを${credentials.showingPassword ? '隠す' : '表示'}">${icon('eye')}</button></div>
      <div class="actions"><button class="primary" name="mode" value="login">ログイン</button><button class="secondary" name="mode" value="signup">新規登録</button></div>
      <p class="fine">${icon('shield')} 使いたいページを選んで判定をオンにできます。</p>
    </form>`;
}

function home() {
  const buddy = companions.get(equipped());
  const wallet = data.state.wallet;
  const word = wordOfDay();
  const news = data.state.announcements ?? [];
  return `<section class="hero">
    <div><p class="eyebrow">つかえるポイント</p><p class="balance">${number(wallet.balance).toLocaleString('ja-JP')}<small> pt</small></p>
    <p class="buddy-name">相棒の${escape(buddy.name)}</p><p class="fine">${escape(buddy.note)}</p></div>
    ${image(buddy.id)}</section>
    ${siteControls()}
    <section class="panel word-card"><div><span class="eyebrow">${icon('book')} きょうの一語</span>
      <h2>${escape(word.word)}</h2><p>${escape(word.note)}</p></div>
      <button class="secondary" data-page="words">図鑑へ</button></section>
    ${missionPanel(wallet)}
    ${news.length ? `<section class="panel"><h2>お知らせ</h2>${news.slice(0,3).map(item =>
        `<details><summary>${escape(item.title)}</summary><p>${escape(item.body)}</p></details>`
      ).join('')}</section>` : ''}`;
}

function siteControls() {
  const settings = data.settings ?? {};
  return `<section class="panel">
    <div class="split"><h2>このページで使う</h2><span class="badge ${settings.enabled ? 'on' : ''}">${settings.enabled ? '判定オン' : '判定オフ'}</span></div>
    <p class="site-name">${escape(settings.site || '通常のWebページで利用できます')}</p>
    <div class="actions"><button class="primary" data-command="${settings.enabled ? 'disable' : 'enable'}" ${locked(settings.available)}>
        このページで${settings.enabled ? 'オフ' : 'オン'}にする</button>
      <button class="secondary" data-command="${settings.saved ? 'site-remove' : 'site-save'}" ${locked(settings.available)}>
        ${settings.saved ? 'サイトの許可を解除' : 'このサイトで常に使う'}</button></div>
    <label class="switch-row">タイプ音 <input id="typing-sound" type="checkbox" ${data.sound ? 'checked' : ''}></label>
  </section>`;
}

function missionPanel(wallet) {
  const daily = data.daily;
  const checked = wallet.checkin_day === today();
  return `<section class="panel"><h2>きょうのミッション</h2>
    <div class="checkin split"><span>連続チェックイン <strong>${number(wallet.streak)}日</strong></span>
    <button class="${checked ? 'secondary' : 'reward'}" data-action="checkin" ${locked(!checked && !data.pending)}>
      ${checked ? '受取済み' : '+10 pt チェックイン'}</button></div>
    ${daily?.day === today() && Array.isArray(daily.items) ? daily.items.map(item => {
      const target = Math.max(1, number(item.target));
      const progress = Math.min(number(item.progress), target);
      const ready = !item.claimed && !item.limit_reached && progress >= target;
      const label = item.claimed ? '受取済み' : item.limit_reached ? '本日終了' : ready ? `+${number(item.reward)} ptを受け取る` : '達成前';
      return `<div class="mission"><div><strong>${escape(item.title)}</strong><p class="fine">${escape(item.detail)}</p></div>
        <div class="split"><progress aria-label="${escape(item.title)}の進捗" value="${progress}" max="${target}"></progress>
          <span class="fine">${progress}/${target}</span></div>
        <button class="${ready ? 'reward' : 'secondary'}" data-action="dailyMission" data-item="${escape(item.id)}" data-day="${escape(daily.day)}" ${locked(ready && !data.pending)}>${label}</button>
      </div>`;
    }).join('') : '<p class="fine">ミッションを確認できませんでした。更新ボタンで読み込み直せます。</p>'}
  </section>`;
}

function pendingPanel() {
  const pending = data.pending;
  if (!pending) return '';
  return `<div class="notice"><span>前の操作の結果を確認できます。</span>
    <button class="secondary" data-action="${escape(pending.action)}" data-item="${escape(pending.item)}" data-day="${escape(pending.day)}">結果を確認</button></div>`;
}

function prizePanel() {
  const prize = companions.get(data.prize);
  return prize ? `<section class="prize panel" aria-label="抽選結果">
    <button class="icon-button prize-close" data-command="dismiss-prize" aria-label="結果を閉じる">${icon('x')}</button>
    ${image(prize.id)}<h1>${escape(prize.name)}がやってきた！</h1><p>${escape(prize.note)}</p>
    <button class="primary" data-command="equip" data-item="${prize.id}" ${locked(equipped() !== prize.id)}>
      ${equipped() === prize.id ? '相棒に設定済み' : '相棒にする'}</button></section>` : '';
}

function play() {
  const balance = number(data.state.wallet.balance);
  const owned = catalog.companions.filter(person => isOwned(person.id)).length;
  return `${prizePanel()}<section class="capsule"><div><h1>相棒カプセル</h1><p>全10種・各10%・重複あり</p>
    <button class="primary" data-action="gacha" ${locked(balance >= 25 && !data.pending)}>25 ptでまわす</button>
    <p class="fine">${balance < 25 ? `あと ${25 - balance} pt` : `残高 ${balance.toLocaleString('ja-JP')} pt`}</p></div>
    <div class="capsule-art" aria-hidden="true">${image('soda')}${image('momo')}${image('hana')}</div></section>
    <div class="split section-title"><h2>相棒ずかん</h2><span class="badge">${owned} / ${catalog.companions.length}</span></div>
    <div class="collection">${catalog.companions.map(person => {
      const owned = isOwned(person.id);
      const selected = equipped() === person.id;
      return `<article class="companion-card ${selected ? 'selected' : ''}">
        ${image(person.id, owned ? '' : 'silhouette')}
        <strong>${owned ? escape(person.name) : '未出会い'}</strong>
        <span class="fine">${person.id === 'momo' ? 'はじめの相棒' : owned ? `出会った回数 ${quantity(person.id)}回` : 'カプセルで出会おう'}</span>
        ${owned ? `<button class="${selected ? 'selected-label' : 'secondary'}" data-command="equip" data-item="${person.id}" ${locked(!selected)}>
          ${selected ? `${icon('check')} 相棒` : '相棒にする'}</button>` : ''}
      </article>`;
    }).join('')}</div>`;
}

function words() {
  const word = wordOfDay();
  const all = ['すべて', ...new Set(catalog.words.map(entry => entry.category))];
  const entries = filter === 'すべて' ? catalog.words : catalog.words.filter(entry => entry.category === filter);
  return `<h1>ことば図鑑</h1><section class="panel todays-word"><p class="eyebrow">${icon('sparkles')} きょうの一語</p>
    <h2>${escape(word.word)}</h2><p>${escape(word.note)}</p></section>
    <div class="filters" aria-label="ことばの分類">${all.map(category =>
      `<button data-filter="${escape(category)}" aria-pressed="${category === filter}">${escape(category)}</button>`
    ).join('')}</div>
    <div class="collection word-grid">${entries.map(entry =>
      `<article class="panel"><p class="eyebrow">${escape(entry.category)}</p><h2>${escape(entry.word)}</h2><p>${escape(entry.note)}</p></article>`
    ).join('')}</div>`;
}

function shop() {
  const items = [
    {id:'wordfriend', title:'称号「ことばの友」', cost:50, detail:'ホームに表示する称号。'},
    {id:'sky', title:'背景「ソーダの空」', cost:100, detail:'iPhoneのホームをさわやかな空色に。'}
  ];
  return `<h1>ポイント交換所</h1>${items.map(item => {
    const owned = quantity(item.id) > 0;
    return `<section class="panel"><h2>${escape(item.title)}</h2><p>${escape(item.detail)}</p>
      <button class="primary" data-action="exchange" data-item="${item.id}" ${locked(!owned && !data.pending && number(data.state.wallet.balance) >= item.cost)}>
        ${owned ? '交換済み' : `${item.cost} ptで交換`}</button></section>`;
  }).join('')}`;
}

function events() {
  const list = data.state.events ?? [];
  return '<h1>みんなのクエスト</h1>' + (list.length ? list.map(event => {
    const member = data.state.memberships?.find(item => item.event_id === event.id);
    const goal = Math.max(1, number(event.goal));
    const progress = Math.min(number(event.progress), goal);
    const active = Date.now() >= Date.parse(event.starts_at) && Date.now() < Date.parse(event.ends_at);
    const label = member ? member.claimed ? '受取済み' : '報酬を受け取る' : '参加する';
    const enabled = member ? !member.claimed && number(member.contribution) > 0 && progress >= goal : active;
    return `<section class="panel"><span class="badge ${active ? 'on' : ''}">${active ? '開催中' : '期間外'}</span>
      <h2>${escape(event.title)}</h2><p>${escape(event.description)}</p>
      <progress aria-label="みんなの進捗" value="${progress}" max="${goal}"></progress>
      <p class="fine">みんなで ${progress}/${goal}回・あなたの貢献 ${number(member?.contribution)}回</p>
      <button class="primary" data-action="${member ? 'claim_event' : 'join_event'}" data-item="${escape(event.id)}" ${locked(enabled && !data.pending)}>${label}</button></section>`;
  }).join('') : '<section class="panel"><p>次のイベントを準備しています。</p></section>');
}

async function load() {
  try {
    data = await send({type:'state'});
    if (data.prize && page === 'home') page = 'play';
    message(data.syncError || '');
  } catch (error) {
    initialError = true;
    message(readableError(error), true);
  }
}

async function task(work) {
  if (busy) return;
  busy = true;
  app.setAttribute('aria-busy', 'true');
  refreshButton.disabled = true;
  for (const control of app.querySelectorAll('button, input')) control.disabled = true;
  try { await work() }
  catch (error) { message(readableError(error), true) }
  finally { busy = false; render() }
}

async function runAction({action, item, day}) {
  const isRetry = data.pending?.action === action && (data.pending.item || '') === (item || '');
  if (action === 'exchange' && !isRetry && !confirm('ポイントを使って交換しますか？')) return;
  try {
    data = await send(action === 'dailyMission' ? {type:'claim-mission', item, day} : {type:'action', action, item});
    if (action === 'gacha') page = 'play';
    message(data.syncError || (action === 'gacha' ? '' : '更新しました。'));
  } catch (error) {
    const result = await send({type:'pending-state'}).catch(() => null);
    if (result) data.pending = result.pending;
    throw error;
  }
}

app.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || button.disabled || busy) return;
  const {page: nextPage, filter: nextFilter, command} = button.dataset;
  if (nextPage && tabs.some(tab => tab[0] === nextPage)) {
    page = nextPage; message(''); render();
    app.querySelector('[aria-current="page"]')?.focus({preventScroll:true});
    return;
  }
  if (nextFilter) {
    filter = nextFilter; render();
    app.querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});
    return;
  }
  if (button.dataset.action) { task(() => runAction(button.dataset)); return }
  if (command === 'reload') { task(load); return }
  if (command === 'password') {
    const field = document.getElementById('password');
    credentials.showingPassword = !credentials.showingPassword;
    field.type = credentials.showingPassword ? 'text' : 'password';
    button.setAttribute('aria-label', 'パスワードを' + (credentials.showingPassword ? '隠す' : '表示'));
    return;
  }
  if (command === 'site-save') {
    const site = data.settings?.site;
    if (!site) return;
    const permission = chrome.permissions.request({origins:[site + '/*']});
    task(async () => {
      if (!await permission) { message('サイトの許可は変更していません。'); return }
      await send({type:'site-save'});
      data.settings = {...data.settings, saved:true, enabled:true};
      message('このサイトで自動的に使えるようになりました。');
    });
    return;
  }
  if (!command) return;
  task(async () => {
    if (command === 'equip') {
      data = await send({type:'equip-companion', item:button.dataset.item});
      message(data.syncError || '相棒を変更しました。');
    } else if (command === 'dismiss-prize') {
      await send({type:'dismiss-prize'});
      data.prize = null;
    } else if (command === 'logout') {
      await send({type:'logout'});
      data = {signedIn:false};
      page = 'home';
      credentials = { email:'', password:'', showingPassword:false };
      message('ログアウトしました。');
    } else if (['enable','disable','site-remove'].includes(command)) {
      await send({type:command});
      data.settings.enabled = command === 'enable';
      if (command === 'site-remove') data.settings.saved = false;
      message(command === 'site-remove' ? 'サイトの許可を解除しました。' :
        command === 'enable' ? 'このページで判定をオンにしました。' : 'このページで判定をオフにしました。');
    }
  });
});

app.addEventListener('change', event => {
  if (event.target.id !== 'typing-sound') return;
  const enabled = event.target.checked;
  task(async () => {
    await send({type:'sound', enabled});
    data.sound = enabled;
    message(enabled ? 'タイプ音をオンにしました。' : 'タイプ音をオフにしました。');
  });
});

app.addEventListener('submit', event => {
  if (event.target.id !== 'auth') return;
  event.preventDefault();
  if (busy) return;
  const fields = new FormData(event.target);
  credentials.email = String(fields.get('email') ?? '');
  credentials.password = String(fields.get('password') ?? '');
  const type = event.submitter?.value === 'signup' ? 'signup' : 'login';
  if (type === 'signup' && credentials.password.length < 8) {
    message('新規登録のパスワードは8文字以上で入力してください。', true);
    return;
  }
  // Keep the form and focus on failed authentication.
  busy = true;
  refreshButton.disabled = true;
  for (const control of event.target.elements) control.disabled = true;
  send({type, email:credentials.email, password:credentials.password}).then(response => {
    credentials.password = '';
    if (response.confirmation) {
      event.target.elements.namedItem('password').value = '';
      message('確認メールを送りました。メール内のリンクを開いてからログインしてください。');
    } else {
      data = response;
      message(data.syncError || 'ログインしました。');
    }
  }).catch(error => message(readableError(error), true)).finally(() => {
    busy = false;
    refreshButton.disabled = false;
    for (const control of event.target.elements) control.disabled = false;
    if (data.signedIn) render();
  });
});

refreshButton.addEventListener('click', () => task(load));
render();
task(load);
