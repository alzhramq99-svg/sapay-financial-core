'use strict';
const $ = (id) => document.getElementById(id);
const state = { token: sessionStorage.getItem('sapay_access_token') || '', user: null, wallets: [], authMode: 'login', session: 0 };
const money = (minor) => { try { return BigInt(minor || '0').toLocaleString('en-US'); } catch { return '0'; } };
const headers = () => ({ 'Content-Type': 'application/json', ...(state.token ? { Authorization: 'Bearer ' + state.token } : {}) });
// Capacitor iOS WebViews commonly use https://localhost, not capacitor://. Detect the native bridge explicitly.
const nativeRuntime = window.location.protocol === 'capacitor:' || window.Capacitor?.isNativePlatform?.() === true;
const configuredApiBase = String(window.SAPAY_CONFIG?.apiBaseUrl || '').trim().replace(/\/+$/, '');
function apiOrigin() {
  const base = configuredApiBase || (nativeRuntime ? '' : window.location.origin);
  if (!base) throw new Error('لم يتم إعداد عنوان خادم SApay لهذا الإصدار التجريبي.');
  let url;
  try { url = new URL(base); } catch { throw new Error('عنوان خادم SApay غير صالح.'); }
  if ((nativeRuntime || url.origin !== window.location.origin) && url.protocol !== 'https:') {
    throw new Error('يجب استخدام اتصال HTTPS آمن مع خادم SApay.');
  }
  return url.origin;
}
async function api(path, options = {}) {
  const origin = apiOrigin();
  // Snapshot the token this specific request is authenticated with, so a
  // response that arrives after the user has signed out (or a different user
  // has signed in) cannot act on the session that is current when it lands.
  const requestToken = state.token;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  let response;
  try {
    response = await fetch(origin + '/api' + path, { ...options, signal: controller.signal, headers: { ...headers(), ...(options.headers || {}) } });
  } catch (error) {
    throw new Error(error.name === 'AbortError' ? 'انتهت مهلة الاتصال بخادم SApay. حاول مرة أخرى.' : 'تعذر الاتصال بخادم SApay. تحقق من الإنترنت وحاول مرة أخرى.');
  } finally { clearTimeout(timer); }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && requestToken && requestToken === state.token) logout(false);
    throw new Error(data.message || 'تعذر إكمال الطلب. حاول مرة أخرى.');
  }
  return data;
}
function message(id, text, ok = false) { const el = $(id); el.textContent = text || ''; el.classList.toggle('success', !!ok); }
// Native Face ID is opt-in and uses iOS Keychain protected by the current biometric set.
const biometricServer='sapay-financial-core';
async function enrollFaceId(email,password){
  if(!window.SApayBiometric?.isNative || state.authMode!=='login')return;
  try{
    if(!(await window.SApayBiometric.isAvailable()))return;
    if(window.confirm('هل تريد تفعيل تسجيل الدخول باستخدام Face ID على هذا الجهاز؟')){
      await window.SApayBiometric.saveCredentials(email,password,biometricServer);
      toast('تم تفعيل Face ID على هذا الجهاز.');
      $('faceIdLogin').hidden=false;
    }
  }catch{toast('تعذر تفعيل Face ID. يمكنك استخدام كلمة المرور.');}
}
async function initializeFaceId(){
  if(!window.SApayBiometric?.isNative)return;
  try{$('faceIdLogin').hidden=!(await window.SApayBiometric.hasCredentials(biometricServer));}
  catch{$('faceIdLogin').hidden=true;}
}
$('faceIdLogin').addEventListener('click',async()=>{
  const button=$('faceIdLogin');button.disabled=true;
  message('biometricMessage','يرجى تأكيد هويتك عبر Face ID…');
  try{
    if(!window.SApayBiometric?.isNative)throw Error('Face ID متاح في تطبيق iOS فقط.');
    const credentials=await window.SApayBiometric.getCredentials(biometricServer);
    const result=await api('/auth/login',{method:'POST',body:JSON.stringify({email:credentials.username,password:credentials.password})});
    state.token=result.accessToken;state.user=result.user;
    sessionStorage.setItem('sapay_access_token',state.token);
    await showDashboard();
  }catch(error){
    if(error?.code==='FACE_ID_REENROLL_REQUIRED')button.hidden=true;
    message('biometricMessage',error.message||'تعذر استخدام Face ID. استخدم كلمة المرور.');
  }
  finally{button.disabled=false;}
});
initializeFaceId();
function toast(text) { const el = $('toast'); el.textContent = text; el.classList.add('show'); setTimeout(() => el.classList.remove('show'), 2600); }
function setAuthMode(mode) {
  state.authMode = mode;
  $('loginTab').classList.toggle('active', mode === 'login');
  $('registerTab').classList.toggle('active', mode === 'register');
  $('authTitle').textContent = mode === 'login' ? 'مرحبًا بعودتك' : 'أنشئ حساب SApay';
  $('authHint').textContent = mode === 'login' ? 'سجّل الدخول للوصول إلى محفظتك التجريبية.' : 'استخدم بريدًا تجريبيًا وكلمة مرور من 12 حرفًا على الأقل.';
  $('authSubmit').textContent = mode === 'login' ? 'دخول آمن' : 'إنشاء الحساب';
  $('password').minLength = mode === 'login' ? 1 : 12;
  $('password').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  message('authMessage', '');
}
$('loginTab').addEventListener('click', () => setAuthMode('login'));
$('registerTab').addEventListener('click', () => setAuthMode('register'));
$('password').minLength = 1;
$('togglePassword').addEventListener('click', () => {
  const field = $('password'); const button = $('togglePassword');
  const visible = field.type === 'password';
  field.type = visible ? 'text' : 'password';
  button.textContent = visible ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور';
  button.setAttribute('aria-pressed', String(visible));
});
$('authForm').addEventListener('invalid', () => message('authMessage', 'تحقق من البريد الإلكتروني وكلمة المرور ومتطلبات الحقول.'), true);
$('authForm').addEventListener('submit', async (event) => {
  event.preventDefault(); const button = $('authSubmit'); button.disabled = true; message('authMessage', 'جارٍ التحقق…');
  try {
    const result = await api('/auth/' + (state.authMode === 'login' ? 'login' : 'register'), { method: 'POST', body: JSON.stringify({ email: $('email').value.trim(), password: $('password').value }) });
    state.token = result.accessToken; state.user = result.user; sessionStorage.setItem('sapay_access_token', state.token);
    await showDashboard();
    if(state.authMode==='login') await enrollFaceId($('email').value.trim(),$('password').value);
  } catch (error) { message('authMessage', error.message); }
  finally { button.disabled = false; }
});
function logout(show = true) {
  // Bump the session generation so any in-flight request started by this (or
  // an earlier) session can detect, once it resolves, that it is stale and
  // must not touch the DOM or state of whichever session is current by then.
  state.session += 1;
  // Only an explicit, user-initiated sign-out removes the on-device Face ID
  // credential; an automatic logout (expired/invalid token) does not imply
  // the user wants Face ID disabled.
  if (show && window.SApayBiometric?.isNative) {
    window.SApayBiometric.clearCredentials().catch(() => {
      toast('تعذر حذف بيانات Face ID من هذا الجهاز بالكامل. يمكنك إزالتها من إعدادات الجهاز.');
    });
  }
  state.token = ''; state.user = null; state.wallets = []; sessionStorage.removeItem('sapay_access_token');
  $('password').value = ''; $('password').type = 'password';
  $('togglePassword').textContent = 'إظهار كلمة المرور'; $('togglePassword').setAttribute('aria-pressed','false');
  $('wallets').replaceChildren(); $('history').replaceChildren(); $('totalBalance').textContent = '—';
  $('homeHistory')?.replaceChildren();
  $('appView').dispatchEvent(new Event('sapay:logout'));
  journalRows = []; journalFilter = 'all'; journalError = ''; receipt = null;
  $('shareReceiptBtn').disabled = false;
  for (const id of ['receiptAmount','receiptDestination','receiptReference','receiptMessage']) $(id).textContent = '';
  if ($('accountEmail')) $('accountEmail').textContent = '—';
  for (const id of ['actionDialog','walletDialog','receiptDialog']) { if ($(id)?.open) $(id).close(); }
  for (const id of ['actionForm','walletForm','inlineTransfer','serviceSimulation']) $(id)?.reset();
  $('simReview')?.replaceChildren(); $('inlineSource')?.replaceChildren();
  $('appView').hidden = true; $('authView').hidden = false; $('logoutBtn').hidden = true;
  if (show) toast('تم تسجيل الخروج.');
}
$('logoutBtn').addEventListener('click', () => logout());
async function showDashboard() {
  $('authView').hidden = true; $('appView').hidden = false; $('logoutBtn').hidden = false;
  $('userEmail').textContent = state.user?.email || 'حسابك التجريبي';
  await refreshData();
}
async function refreshData() {
  // Capture which session started this refresh; if logout (or a new login)
  // happens while these requests are in flight, the generation will have
  // moved on by the time they resolve and the stale results must be dropped.
  const session = state.session;
  $('wallets').innerHTML = '<div class="panel loading">جارٍ تحديث المحافظ…</div>';
  if ($('homeHistory')) $('homeHistory').innerHTML = '<p class="muted">جارٍ تحديث السجل…</p>';
  try {
    const wallets = await api('/demo/wallets');
    if (state.session !== session) return;
    const detailed = await Promise.all(wallets.map(async wallet => {
      try { return await api('/demo/wallets/' + encodeURIComponent(wallet.id)); }
      catch { throw new Error('تعذر تحديث رصيد المحفظة. حاول مرة أخرى.'); }
    }));
    if (state.session !== session) return;
    state.wallets = detailed;
    renderWallets();
    const totals = {};
    detailed.forEach(w => totals[w.currency] = (BigInt(totals[w.currency] || '0') + BigInt(w.balanceMinor || '0')).toString());
    $('totalBalance').innerHTML = Object.keys(totals).length ? Object.entries(totals).map(([currency, value]) => `<span class="total-currency" dir="ltr"><b>${money(value)}</b> <small>${escapeHtml(currency)}</small></span>`).join('<span class="total-separator">·</span>') : 'لا توجد محافظ بعد';
    await loadHistory(session);
  } catch (error) {
    if (state.session !== session) return;
    state.wallets = [];
    $('totalBalance').textContent = 'الرصيد غير متاح حاليًا';
    $('wallets').innerHTML = '<div class="panel empty">' + escapeHtml(error.message) + '</div>';
    if ($('homeHistory')) $('homeHistory').textContent = 'تعذّر تحديث أحدث المعاملات.';
    if (!state.token) logout(false);
  }
}
function renderWallets() {
  const root = $('wallets');
  if (!state.wallets.length) { root.innerHTML = '<div class="panel empty">لا توجد محافظ حتى الآن. أنشئ محفظتك الأولى للبدء.</div>'; return; }
  root.innerHTML = state.wallets.map(w => `<article class="wallet-card">
    <div class="wallet-head"><span class="currency-icon">${escapeHtml(w.currency.slice(0,2))}</span><span class="wallet-currency">${escapeHtml(w.currency)} · محفظة تجريبية</span></div>
    <div class="wallet-balance">${money(w.balanceMinor)} <small>${escapeHtml(w.currency)}</small></div>
    <div class="wallet-id"><span dir="ltr">ID: ${escapeHtml(w.id)}</span> <button type="button" class="outline-btn" data-copy-wallet="${escapeHtml(w.id)}">نسخ المعرّف</button></div>
    <div class="wallet-actions"><button class="outline-btn" data-credit="${escapeHtml(w.id)}">شحن تجريبي</button><button class="outline-btn" data-send="${escapeHtml(w.id)}">تحويل تجريبي</button></div>
  </article>`).join('');
  root.querySelectorAll('[data-copy-wallet]').forEach(btn => btn.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(btn.dataset.copyWallet); toast('تم نسخ معرّف المحفظة.'); }
    catch { window.prompt('انسخ معرّف المحفظة:', btn.dataset.copyWallet); }
  }));
  root.querySelectorAll('[data-credit]').forEach(btn => btn.addEventListener('click', () => openAction('credit', btn.dataset.credit)));
  root.querySelectorAll('[data-send]').forEach(btn => btn.addEventListener('click', () => openAction('transfer', btn.dataset.send)));
}
function escapeHtml(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
const journalLabels = {DEMO_CREDIT:'شحن رصيد تجريبي',TRANSFER:'تحويل بين محافظ',EXTERNAL_TRANSFER:'محاكاة تحويل خارجي'};
let journalRows = [];
let journalFilter = 'all';
let journalError = '';
let receipt = null;
function paintHistory(root, rows, emptyText) {
  if (!root) return;
  if (!rows.length) {
    const p = document.createElement('p'); p.className='empty'; p.textContent=emptyText; root.replaceChildren(p);
    return;
  }
  root.innerHTML = rows.map(row => {
    const credit = row.type === 'DEMO_CREDIT';
    const posting = (row.postings || []).find(p => p.side === 'CREDIT') || (row.postings || [])[0];
    const amount = posting?.amountMinor || '—'; const currency = posting?.currency || '';
    const date = row.createdAt ? new Date(row.createdAt).toLocaleString('ar') : '';
    const label = Object.hasOwn(journalLabels,row.type) ? journalLabels[row.type] : 'عملية تجريبية';
    return `<div class="history-item"><div><div class="history-title">${label}</div><div class="history-meta">${escapeHtml(date)} · ${escapeHtml(row.status || 'مكتمل')}</div></div><div class="history-amount ${credit ? 'credit' : 'debit'}">${money(amount)} ${escapeHtml(currency)}</div></div>`;
  }).join('');
}
function renderHistory() {
  const filterButtons = document.querySelectorAll('[data-history-filter]');
  filterButtons.forEach(button => button.setAttribute('aria-pressed',String(button.dataset.historyFilter===journalFilter)));
  const results = journalFilter==='all' ? journalRows : journalRows.filter(row=>
    journalFilter==='transfer' ? ['TRANSFER','EXTERNAL_TRANSFER'].includes(row.type) : journalFilter==='credit' && row.type==='DEMO_CREDIT'
  );
  paintHistory($('history'),results.slice(0,20),journalError || (journalFilter==='all'?'لا توجد عمليات مسجلة حتى الآن.':'لا توجد عمليات من هذا النوع.'));
}
async function loadHistory(session = state.session) {
  try {
    const rows = await api('/ledger/journals');
    if (state.session !== session) return;
    if (!Array.isArray(rows)) throw new Error('بيانات سجل العمليات غير متاحة.');
    journalRows=rows; journalError='';
    renderHistory();
    paintHistory($('homeHistory'),journalRows.slice(0,3),'لا توجد عمليات مسجلة حتى الآن.');
  } catch (error) {
    if (state.session !== session) return;
    journalRows=[]; journalError=error.message;
    for (const id of ['history','homeHistory']) {
      const root=$(id);
      if (!root) continue;
      const empty=document.createElement('p'); empty.className='empty';
      empty.textContent=error.message; root.replaceChildren(empty);
    }
  }
}
function showReceipt(result,destination) {
  if (result?.status !== 'COMPLETED' || !result.journalEntryId) return;
  receipt = {
    amount: money(result.amountMinor) + ' ' + result.currency,
    destination: '•••• ' + destination.slice(-4),
    reference: String(result.journalEntryId),
  };
  $('receiptAmount').textContent=receipt.amount;
  $('receiptDestination').textContent=receipt.destination;
  $('receiptReference').textContent=receipt.reference;
  $('receiptMessage').textContent='';
  $('receiptDialog').showModal();
}
$('shareReceiptBtn').addEventListener('click', async () => {
  if (!receipt) return;
  const current=receipt;
  const text='SApay | إيصال تحويل تجريبي\nالمبلغ: '+current.amount+'\nمحفظة المستلم: '+current.destination+'\nالمرجع: '+current.reference+'\nلا توجد أموال حقيقية.';
  const button=$('shareReceiptBtn'); button.disabled=true;
  const report = (message)=>{ if (receipt===current && $('receiptDialog').open) $('receiptMessage').textContent=message; };
  try {
    if (navigator.share) await navigator.share({title:'إيصال SApay التجريبي',text});
    else if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); report('تم نسخ الإيصال.'); }
    else report('المشاركة غير متاحة على هذا الجهاز.');
  } catch(error) { if (error.name!=='AbortError') report('تعذّرت مشاركة الإيصال.'); }
  finally { button.disabled=false; }
});
$('createWalletBtn').addEventListener('click', () => { message('walletMessage',''); $('walletDialog').showModal(); });
$('walletForm').addEventListener('submit', async (event) => {
  event.preventDefault(); const button = event.submitter; button.disabled = true;
  try { await api('/demo/wallets', { method:'POST', body:JSON.stringify({ currency:$('currency').value }) }); $('walletDialog').close(); toast('تم إنشاء المحفظة.'); await refreshData(); }
  catch (error) { message('walletMessage', error.message); }
  finally { button.disabled = false; }
});
function openAction(type, walletId) {
  $('actionForm').reset(); message('actionMessage',''); $('actionType').value = type;
  $('actionTitle').textContent = type === 'credit' ? 'شحن رصيد تجريبي' : 'تحويل تجريبي بين المحافظ';
  $('destinationWrap').hidden = type === 'credit'; $('creditWrap').hidden = type !== 'credit';
  $('actionHint').textContent = type === 'credit' ? 'هذا الشحن افتراضي لأغراض الاختبار فقط، ولا يمثل إيداعًا ماليًا.' : 'الصق معرّف محفظة المستلم كما يظهر في البطاقة، ويمكنك لصق السطر كاملًا بما فيه ID:. لا يمكن التحويل إلا إلى محفظة نشطة بنفس العملة.';
  $('sourceWallet').innerHTML = state.wallets.map(w => `<option value="${escapeHtml(w.id)}" ${w.id === walletId ? 'selected' : ''}>${escapeHtml(w.currency)} · ${money(w.balanceMinor)}</option>`).join('');
  $('actionDialog').showModal();
}
$('actionForm').addEventListener('submit', async (event) => {
  event.preventDefault(); const type = $('actionType').value; const walletId = $('sourceWallet').value; const amount = $('actionAmount').value;
  if (!/^[1-9][0-9]*$/.test(amount)) { message('actionMessage','أدخل مبلغًا صحيحًا أكبر من صفر.'); return; }
  const session=state.session; let confirmation; let confirmedDestination;
  const button = $('actionSubmit'); button.disabled = true; message('actionMessage','جارٍ تنفيذ العملية التجريبية…');
  try {
    if (type === 'credit') {
      const reference = $('creditReference').value.trim() || ('demo-' + crypto.randomUUID());
      await api('/demo/wallets/' + encodeURIComponent(walletId) + '/credit', { method:'POST', body:JSON.stringify({ amountMinor:amount, reference }) });
    } else {
      const destination = $('destinationWallet').value.trim().replace(/^ID\s*:\s*/i, '').trim();
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      if (!destination) throw new Error('أدخل معرّف محفظة المستلم.');
      if (!uuidPattern.test(destination)) throw new Error('معرّف المحفظة غير صحيح. الصق المعرّف كاملًا أو السطر الذي يبدأ بـ ID:.');
      const source = state.wallets.find(w => w.id === walletId);
      if (!source) throw new Error('اختر محفظة مصدر صالحة.');
      if (destination.toLowerCase() === walletId.toLowerCase()) throw new Error('اختر محفظة مستلم مختلفة.');
      if (BigInt(amount) > BigInt(source.balanceMinor || '0')) throw new Error('الرصيد التجريبي غير كافٍ.');
      const signature = [walletId, destination.toLowerCase(), amount, source.currency].join('|');
      if (pendingTransferSignature !== signature) { pendingTransferSignature = signature; pendingTransferKey = crypto.randomUUID(); }
      confirmation=await api('/transfers', { method:'POST', headers:{'Idempotency-Key':pendingTransferKey}, body:JSON.stringify({ fromWalletId:walletId, toWalletId:destination, amountMinor:amount, currency:source.currency }) });
      if (state.session!==session) return;
      confirmedDestination=destination;
      pendingTransferSignature = null; pendingTransferKey = null;
    }
    if (state.session!==session) return;
    $('actionDialog').close();
    if (confirmation) showReceipt(confirmation, confirmedDestination);
    if (!$('receiptDialog').open) toast('تم تسجيل العملية في قاعدة البيانات التجريبية.');
    await refreshData();
  } catch (error) { message('actionMessage', error.message); }
  finally { button.disabled = false; }
});
$('refreshBtn').addEventListener('click', refreshData);
// A network failure never tells the client whether the server already
// committed the transfer, so a retry of the *same* transfer must reuse the
// same Idempotency-Key instead of minting a new one (which would let the
// retry create a second, duplicate transfer if the first actually landed).
let pendingTransferSignature = null;
let pendingTransferKey = null;
if (state.token) {
  api('/demo/wallets').then(async () => { state.user = { email: 'حسابك' }; await showDashboard(); }).catch(() => logout(false));
}

/* Handoff matches the iPhone appearance without changing account preferences. */
(function applyAppearance() {
  const preference = window.matchMedia?.('(prefers-color-scheme: dark)');
  const apply = () => {
    const dark = preference?.matches === true;
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    if ($('settingsAppearance')) $('settingsAppearance').textContent=dark?'داكن':'فاتح';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0A1633' : '#FFFFFF');
  };
  apply();
  preference?.addEventListener?.('change', apply);
})();

/* SApay multi-page experience: build page shell around existing live wallet modules */
(function installMultiPageExperience(){
  const root=$('appView');
  if(!root || root.dataset.multiPageReady==='1') return;
  root.dataset.multiPageReady='1';
  const notice=root.querySelector('.notice');
  const balance=root.querySelector('.balance-card');
  const walletHeading=root.querySelector('#createWalletBtn')?.closest('.section-heading');
  const wallets=$('wallets');
  const historyHeading=root.querySelector('#refreshBtn')?.closest('.section-heading');
  const history=$('history');
  const footer=root.querySelector('.footer-note');
  const nav=document.createElement('nav');
  nav.className='app-nav'; nav.setAttribute('aria-label','التنقل الرئيسي');
  const definitions=[['home','⌂','الرئيسية'],['wallets','◈','محافظي'],['cards','▤','البطاقات'],['transfers','⇄','التحويل'],['services','▦','الخدمات'],['government','▧','الخدمات الحكومية'],['history','◷','العمليات'],['account','◎','حسابي'],['support','?','المساعدة'],['settings','⚙','الإعدادات']];
  const navPaths = {
    home: '<path d="m3 10 9-7 9 7v10H3zM9 20v-6h6v6"/>',
    history: '<path d="M6 6h12M6 12h12M6 18h8"/>',
    cards: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18"/>',
    account: '<circle cx="12" cy="8" r="3.5"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/>'
  };
  for (const key of ['home','history','brand','cards','account']) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = key === 'brand' ? 'nav-item sa-nav-brand' : 'nav-item';
    button.dataset.page = key === 'brand' ? 'home' : key;
    if (key === 'brand') {
      button.setAttribute('aria-label', 'SApay، العودة إلى الرئيسية');
      button.innerHTML = '<span class="sa-logo sa-logo--navigation"><img src="/icons/sapay-handoff-circular.jpg" width="48" height="48" alt=""></span>';
    } else {
      button.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">'+navPaths[key]+'</svg>'+definitions.find(([name])=>name===key)[2];
    }
    if (key === 'home') { button.classList.add('active'); button.setAttribute('aria-current','page'); }
    nav.append(button);
  }
  notice?.after(nav);
  const makePage=(key)=>{const section=document.createElement('section');section.className='page-view'+(key==='home'?' active':'');section.dataset.view=key;return section;};
  const pages={}; definitions.forEach(([key])=>pages[key]=makePage(key));
  if(balance) pages.home.append(balance);
  pages.home.querySelector('#toggleBalance')?.addEventListener('click', (event)=>{
    const button=event.currentTarget;
    const hide=button.getAttribute('aria-pressed')!=='true';
    button.setAttribute('aria-pressed',String(hide));
    button.setAttribute('aria-label',hide?'إظهار الرصيد':'إخفاء الرصيد');
    $('totalBalance').hidden=hide;
    $('maskedBalance').hidden=!hide;
  });
  const latest=document.createElement('section');
  latest.className='sa-recent';
  latest.innerHTML='<h2 class="sa-title">أحدث المعاملات</h2><div id="homeHistory" class="panel history-list" aria-live="polite"><p class="muted">جارٍ تحميل السجل…</p></div>';

  const shortcuts=document.createElement('div');shortcuts.className='home-shortcuts';
  shortcuts.innerHTML='<button class="shortcut-card" data-go="wallets" type="button"><span>◈</span><b>إدارة المحافظ</b><small>الأرصدة والمحافظ</small></button><button class="shortcut-card" data-go="transfers" type="button"><span>⇄</span><b>تحويل تجريبي</b><small>بين محافظ SApay</small></button><button class="shortcut-card" data-go="services" type="button"><span>▦</span><b>الخدمات</b><small>الفواتير والخدمات السودانية</small></button>';
  shortcuts.innerHTML += '<button class="shortcut-card" data-go="cards" type="button"><span>▤</span><b>البطاقات الافتراضية</b><small>معاينة تجريبية فقط</small></button>';
  pages.home.append(shortcuts, latest);
  if(footer) pages.home.append(footer);
  if(walletHeading) pages.wallets.append(walletHeading);
  if(wallets) pages.wallets.append(wallets);
  if(historyHeading) pages.history.append(historyHeading);
  const filters=document.createElement('div'); filters.className='sa-history-filters';
  filters.setAttribute('role','group'); filters.setAttribute('aria-label','تصفية سجل العمليات');
  for (const [key,label] of [['all','الكل'],['transfer','تحويل'],['bill','فواتير'],['credit','شحن']]) {
    const button=document.createElement('button'); button.type='button';
    button.dataset.historyFilter=key; button.textContent=label;
    button.setAttribute('aria-pressed',String(key==='all'));
    button.addEventListener('click',()=>{journalFilter=key;renderHistory();});
    filters.append(button);
  }
  pages.history.append(filters);
  if(history) pages.history.append(history);
  const intro=(eyebrow,title,description)=>'<div class="page-intro"><div class="eyebrow">'+eyebrow+'</div><h2>'+title+'</h2><p>'+description+'</p></div>';
  // Card controls are a browser-session-only UI simulation; no card API or financial operations.
  const demoCardKey='sapay_demo_card_ui_v1';
  let demoCardState={visa:false,mastercard:false,events:[]};
  try {
    const saved=JSON.parse(sessionStorage.getItem(demoCardKey)||'null');
    if(saved && typeof saved==='object'){
      demoCardState.visa=saved.visa===true;
      demoCardState.mastercard=saved.mastercard===true;
      demoCardState.events=Array.isArray(saved.events)?saved.events.filter(e=>e&&['visa','mastercard'].includes(e.card)&&['freeze','unfreeze'].includes(e.action)&&typeof e.time==='string').slice(0,12):[];
    }
  } catch { /* Ignore malformed browser-session state. */ }
  const cardNames={visa:'Visa',mastercard:'Mastercard'};
  let selectedDemoCard=null;
  const demoLogo='<span class="sa-logo"><img src="/icons/sapay-handoff-circular.jpg" width="32" height="32" alt=""></span>';
  const renderCardDetails=()=>{
    const target=pages.cards.querySelector('#demoCardDetails');
    const detailsToggle=pages.cards.querySelectorAll('[data-card-details]');
    detailsToggle.forEach(button=>button.setAttribute('aria-expanded',String(button.dataset.cardDetails===selectedDemoCard)));
    target.hidden=!selectedDemoCard;
    if(!selectedDemoCard) return;
    target.querySelector('#demoCardType').textContent=cardNames[selectedDemoCard];
    target.querySelector('#demoCardState').textContent=demoCardState[selectedDemoCard]?'مقفلة في المعاينة':'نموذج غير صادر';
  };
  const persistDemoCards=()=>{try{sessionStorage.setItem(demoCardKey,JSON.stringify(demoCardState));}catch{/* storage optional */}};
  const renderDemoCards=()=>{
    const cards=pages.cards.querySelectorAll('[data-demo-card]');
    cards.forEach(card=>{
      const key=card.dataset.demoCard;
      const frozen=demoCardState[key];
      card.querySelector('[data-card-status]').textContent=frozen?'مقفلة في المعاينة':'نموذج غير صادر';
      card.querySelector('[data-card-toggle]').textContent=frozen?'إلغاء قفل النموذج':'قفل النموذج';
      card.querySelector('[data-card-toggle]').setAttribute('aria-pressed',String(frozen));
      card.classList.toggle('is-frozen',frozen);
    });
    const history=pages.cards.querySelector('#demoCardHistory');
    if(!demoCardState.events.length){
      history.textContent='لا توجد إجراءات تجريبية مسجلة في هذه الجلسة. لا توجد معاملات دفع حقيقية.';
    }else{
      history.replaceChildren();
      demoCardState.events.forEach(e=>{
        const row=document.createElement('div');row.className='demo-card-event';
        const action=e.action==='freeze'?'تجميد':'إلغاء تجميد';
        const label=document.createElement('strong');label.textContent=action+' نموذج '+cardNames[e.card];
        const time=document.createElement('small');time.textContent=e.time;
        row.append(label,time);history.append(row);
      });
    }
  };
  const cardTemplate=(key)=>`<article class="virtual-card-manager" data-demo-card="${key}">
    <div class="virtual-payment-card" dir="rtl">
      <div class="virtual-card-top"><div class="sa-card-brand">${demoLogo}<strong>SApay</strong></div><span dir="ltr">${cardNames[key]}</span></div>
      <div class="virtual-card-number" dir="ltr" aria-label="لا يوجد رقم بطاقة">•••• •••• •••• ••••</div>
      <div class="virtual-card-bottom"><span>معاينة تجريبية</span><span data-card-status>نموذج غير صادر</span></div>
    </div>
    <div class="demo-card-controls">
      <button type="button" class="outline-btn demo-card-button" data-card-details="${key}" aria-controls="demoCardDetails" aria-expanded="false">تفاصيل البطاقة</button>
      <button type="button" class="outline-btn demo-card-button" data-card-toggle="${key}" aria-pressed="false">قفل النموذج</button>
    </div>
  </article>`;
  pages.cards.innerHTML=intro('بطاقات SApay','البطاقات','هذه نماذج للعرض فقط. لا توجد بطاقات صادرة أو وسائل دفع مفعّلة.')+
    '<div class="virtual-card-grid" aria-label="نماذج البطاقات">'+Object.keys(cardNames).map(cardTemplate).join('')+'</div>'+
    '<section class="panel demo-card-details" id="demoCardDetails" tabindex="-1" hidden aria-labelledby="demoCardDetailsTitle">'+
      '<h3 class="sa-title" id="demoCardDetailsTitle">تفاصيل البطاقة</h3>'+
      '<dl class="sa-facts"><div><dt>نوع النموذج</dt><dd id="demoCardType" dir="ltr"></dd></div>'+
      '<div><dt>الحالة</dt><dd id="demoCardState" aria-live="polite"></dd></div>'+
      '<div><dt>رقم البطاقة وتاريخ الانتهاء</dt><dd>غير متاحين؛ لم تصدر بطاقة</dd></div></dl></section>'+
    '<section class="panel demo-card-history"><h3 class="sa-title">سجل إجراءات المعاينة</h3><div id="demoCardHistory" aria-live="polite"></div></section>'+
    '<p class="virtual-card-warning">القفل يخص نموذج العرض في هذه الجلسة فقط، ولا يؤثر على أي بطاقة أو رصيد.</p>';
  pages.cards.addEventListener('click',e=>{
    const details=e.target.closest('[data-card-details]');
    if(details){
      const key=details.dataset.cardDetails;
      if(!Object.hasOwn(cardNames,key))return;
      selectedDemoCard=selectedDemoCard===key?null:key;
      renderCardDetails();
      if(selectedDemoCard) pages.cards.querySelector('#demoCardDetails').focus();
      return;
    }
    const toggle=e.target.closest('[data-card-toggle]');
    if(!toggle)return;
    const key=toggle.dataset.cardToggle;
    if(!Object.prototype.hasOwnProperty.call(cardNames,key))return;
    demoCardState[key]=!demoCardState[key];
    demoCardState.events.unshift({card:key,action:demoCardState[key]?'freeze':'unfreeze',time:new Date().toLocaleString('ar')});
    demoCardState.events=demoCardState.events.slice(0,12);
    persistDemoCards();renderDemoCards();renderCardDetails();
    toast('تم تحديث حالة نموذج '+cardNames[key]+' داخل هذه الجلسة فقط.');
  });
  renderDemoCards();
  root.addEventListener('sapay:logout',()=>{
    try { sessionStorage.removeItem(demoCardKey); } catch { /* storage optional */ }
    demoCardState={visa:false,mastercard:false,events:[]};
    selectedDemoCard=null;
    renderDemoCards();renderCardDetails();
  });
  pages.transfers.innerHTML=intro('حركة الأموال','التحويل بين المحافظ','تحويل تجريبي فقط · لا توجد أموال حقيقية')+
    '<form id="inlineTransfer" class="panel directory-panel"><label for="inlineSource">محفظة المصدر</label><select id="inlineSource" class="directory-search" required></select><label for="inlineDestination">معرّف محفظة المستلم</label><input id="inlineDestination" class="directory-search" dir="ltr" required autocomplete="off"><label for="inlineAmount">المبلغ (بوحدات الرصيد التجريبي)</label><input id="inlineAmount" class="directory-search" inputmode="numeric" pattern="[1-9][0-9]*" required><button class="primary" type="submit">مراجعة التحويل</button><p id="inlineTransferMessage" role="status"></p></form>';
  // pages.transfers is not attached to the document yet at this point in
  // setup (that happens later, in the `root.append(pages[key])` loop below),
  // so document.getElementById('inlineTransfer') etc. would return null here
  // and crash the rest of this installer, exactly like the detached card
  // lookups fixed in PR #26. Query the detached page itself instead.
  const populateTransfer=()=>{const select=pages.transfers.querySelector('#inlineSource');select.innerHTML=state.wallets.map(w=>'<option value="'+escapeHtml(w.id)+'">'+escapeHtml(w.currency)+' · '+money(w.balanceMinor)+'</option>').join('');};
  pages.transfers.querySelector('#inlineTransfer').addEventListener('submit',e=>{
    e.preventDefault();
    if(!state.wallets.length){message('inlineTransferMessage','أنشئ محفظة أولًا.');return;}
    openAction('transfer',pages.transfers.querySelector('#inlineSource').value);
    $('destinationWallet').value=pages.transfers.querySelector('#inlineDestination').value;
    $('actionAmount').value=pages.transfers.querySelector('#inlineAmount').value;
  });
  const serviceIcons = {
    electricity:'<path d="M13 2 5 14h6l-1 8 9-12h-6z"/>',
    water:'<path d="M12 3c4 5 7 8 7 12a7 7 0 1 1-14 0c0-4 3-7 7-12Z"/>',
    telecom:'<path d="M4 20v-4m5 4v-8m5 8V8m5 12V4"/>',
    internet:'<path d="M2 9a15 15 0 0 1 20 0M5 13a10 10 0 0 1 14 0m-11 4a5.5 5.5 0 0 1 8 0m-4 4h.01"/>',
    education:'<path d="m2 9 10-5 10 5-10 5zM6 11v6c4 3 8 3 12 0v-6m3 0v6"/>',
    government:'<path d="m3 9 9-5 9 5M4 20h16M6 10v7m4-7v7m4-7v7m4-7v7"/>'
  };
  const serviceIcon=(name)=>'<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">'+serviceIcons[name]+'</svg>';
  const billTiles=[['electricity','الكهرباء'],['water','المياه'],['telecom','الاتصالات'],['internet','الإنترنت'],['education','الجامعات']];
  const govtTiles=[['customs','الجمارك'],['passports','الجوازات'],['tax','الضرائب'],['civil','الأحوال المدنية'],['insurance','التأمينات'],['education','التعليم'],['traffic','المرور'],['health','الصحة'],['inquiry','الاستعلامات']];
  const serviceTile=(attrs,icon,label)=>'<button type="button" class="service-card sa-service-tile" '+attrs+'>'+serviceIcon(icon)+'<strong>'+label+'</strong></button>';
  pages.services.innerHTML=intro('الخدمات','دفع الفواتير','محاكاة فقط. لا خصم من المحفظة ولا سداد لأي جهة.')+
    '<div class="service-grid sa-service-grid" aria-label="فئات الفواتير">'+
      billTiles.map(([key,label])=>serviceTile('data-bill="'+key+'" aria-pressed="false"',key,label)).join('')+
      serviceTile('data-go="government"','government','خدمات حكومية')+'</div>'+
    '<div id="billSimulationSlot"></div>'+
    '<div class="service-directory">'+
    '<section class="directory-panel" data-directory="telecom"><div class="directory-heading"><span>01</span><div><h3>شركات الاتصالات السودانية</h3><p>الجهات المعروفة في قطاع الاتصالات</p></div></div><div class="directory-list">'+
    '<div class="directory-item"><b>زين السودان</b><small>Zain Sudan · اتصالات وإنترنت</small><em>استعراض فقط</em></div>'+
    '<div class="directory-item"><b>سوداني</b><small>Sudani · مجموعة سوداتل</small><em>استعراض فقط</em></div>'+
    '<div class="directory-item"><b>MTN السودان</b><small>MTN Sudan · اتصالات وإنترنت</small><em>استعراض فقط</em></div>'+
    '<div class="directory-item"><b>كنار</b><small>Canar Telecom · اتصالات وخدمات إنترنت</small><em>استعراض فقط</em></div>'+
    '</div></section>'+
    '<section class="directory-panel" data-directory="government"><div class="directory-heading"><span>02</span><div><h3>الخدمات الحكومية</h3><p>تصنيف المعاملات الحكومية المقترحة</p></div></div><div class="directory-list">'+
    '<div class="directory-item"><b>الإدارة العامة للجوازات والهجرة</b><small>إصدار وتجديد الجوازات، والاستعلام عن المعاملات</small><em>غير متاح للدفع</em></div>'+
    '<div class="directory-item"><b>الإدارة العامة للمرور</b><small>رسوم وتجديد رخص القيادة، وترخيص المركبات والمخالفات</small><em>غير متاح للدفع</em></div>'+
    '<div class="directory-item"><b>السجل المدني والأحوال المدنية</b><small>شهادات الميلاد والوفاة والرقم الوطني</small><em>قيد الدراسة</em></div>'+
    '<div class="directory-item"><b>الخدمات الضريبية والزكوية</b><small>الاستعلام عن الرسوم والسداد الحكومي</small><em>قيد الدراسة</em></div>'+
    '<div class="directory-item"><b>الأراضي والتسجيلات</b><small>رسوم المعاملات والشهادات</small><em>قيد الدراسة</em></div>'+
    '<div class="directory-item"><b>المحليات والولايات</b><small>رسوم الخدمات والتصاديق المحلية</small><em>قيد الدراسة</em></div>'+
    '</div></section>'+
    '<section class="directory-panel" data-directory="education"><div class="directory-heading"><span>03</span><div><h3>رسوم الجامعات والكليات</h3><p>ابحث عن المؤسسة التعليمية لعرضها ضمن دليل رسوم الطلاب</p></div></div>'+
    '<label class="directory-search-label" for="institutionSearch">ابحث باسم الجامعة أو الكلية</label><input id="institutionSearch" class="directory-search" type="search" placeholder="مثال: جامعة الخرطوم، جامعة السودان..." autocomplete="off">'+
    '<div class="institution-group"><h4>جامعات حكومية</h4><div id="publicInstitutions" class="institution-chips"></div></div>'+
    '<div class="institution-group"><h4>جامعات أهلية وخاصة وكليات</h4><div id="privateInstitutions" class="institution-chips"></div></div>'+
    '<p class="directory-footnote">الأسماء دليل أولي للتصنيف فقط. لم يتم ربط أي جامعة بنظام تحصيل الرسوم، ويجب اعتماد المؤسسات والبرامج والرسوم رسميًا قبل إتاحة الدفع.</p></section></div>';
  const bankDirectory=document.createElement('section');
  bankDirectory.className='directory-panel'; bankDirectory.dataset.directory='bank';
  bankDirectory.innerHTML='<h3>دليل البنوك السودانية</h3><p>أمثلة تعريفية غير مرتبطة بنظام دفع. لا تمثل قائمة رسمية محدثة.</p><div class="institution-chips">'+['بنك الخرطوم','بنك فيصل الإسلامي السوداني','بنك أم درمان الوطني','بنك النيل','بنك البركة السودان','بنك التضامن الإسلامي','بنك السودان الفرنسي'].map(name=>'<span class="institution-chip">'+escapeHtml(name)+'</span>').join('')+'</div><p>التحويل المصرفي والدولي غير متاحين من هذه الواجهة حاليًا.</p>';
  pages.services.querySelector('.service-directory').append(bankDirectory);
  pages.government.innerHTML=intro('الخدمات','الخدمات الحكومية','أمثلة للمعاينة فقط؛ لا اتصال بجهة حكومية.')+
    '<div class="service-grid sa-service-grid sa-government-grid" aria-label="فئات الخدمات الحكومية">'+
      govtTiles.map(([key,label])=>serviceTile('data-govt="'+key+'" aria-pressed="false"','government',label)).join('')+'</div>'+
    '<div id="governmentSimulationSlot"></div>'+
    '<section class="panel sa-due"><h3 class="sa-title">فواتير مستحقة</h3><p class="muted">لا توجد فواتير حقيقية مرتبطة بالحساب التجريبي.</p></section>'+
    '<button type="button" class="outline-btn sa-service-back" data-go="services">العودة إلى الفواتير</button>';
  const governmentDirectory=pages.services.querySelector('[data-directory="government"]');
  pages.government.querySelector('.sa-due').after(governmentDirectory);

  const simulation=document.createElement('section');
  simulation.className='directory-panel sa-simulation';
  simulation.innerHTML='<h3 class="sa-title" id="simTitle">محاكاة الخدمة</h3><p class="muted">هذه معاينة محلية فقط.</p>'+
    '<form id="serviceSimulation"><label for="simType">نوع الخدمة</label><select id="simType" class="directory-search">'+
    '<option value="electricity">الكهرباء</option><option value="water">المياه</option><option value="telecom">الاتصالات</option><option value="internet">الإنترنت</option>'+
    '<option value="government">الخدمات الحكومية</option><option value="education">رسوم الجامعات</option>'+
    '<option value="bank">تحويل مصرفي تجريبي</option><option value="international">تحويل دولي تجريبي</option>'+
    '</select><label for="simProvider">الجهة أو الخدمة التجريبية</label><select id="simProvider" class="directory-search" required></select>'+
    '<label for="simAmount">المبلغ الافتراضي</label><input id="simAmount" class="directory-search" inputmode="numeric" pattern="[1-9][0-9]{0,11}" maxlength="12" required>'+
    '<button class="primary" type="submit">مراجعة المحاكاة</button></form><div id="simReview" aria-live="polite"></div>';
  const simType=simulation.querySelector('#simType'), simProvider=simulation.querySelector('#simProvider'),
    simAmount=simulation.querySelector('#simAmount'), simReview=simulation.querySelector('#simReview');
  const simOptions={
    electricity:['فاتورة كهرباء تجريبية'],water:['فاتورة مياه تجريبية'],internet:['زين','سوداني','MTN','كنار'],
    bank:['بنك الخرطوم','بنك فيصل الإسلامي','بنك أم درمان الوطني','بنك النيل'],
    international:['مصر','السعودية','الإمارات'],telecom:['زين','سوداني','MTN','كنار'],
    government:govtTiles.map(([,label])=>label),
    education:['جامعة الخرطوم','جامعة السودان للعلوم والتكنولوجيا','جامعة الجزيرة']
  };
  const billSlot=pages.services.querySelector('#billSimulationSlot');
  const governmentSlot=pages.government.querySelector('#governmentSimulationSlot');
  let billMode='electricity';
  function paintSimulation(key, destination, label) {
    if(!Object.hasOwn(simOptions,key)) return;
    const target=key==='government' ? governmentSlot : billSlot;
    if(simulation.parentElement!==target) target.append(simulation);
    if(key!=='government') billMode=key;
    simType.value=key;
    simulation.querySelector('#simTitle').textContent=label || simType.options[simType.selectedIndex].textContent;
    simProvider.replaceChildren(...simOptions[key].map(name=>new Option(name,name)));
    if(destination && simOptions[key].includes(destination)) simProvider.value=destination;
    simAmount.value='';
    simReview.replaceChildren();
    pages.services.querySelectorAll('[data-bill]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.bill===key)));
    pages.government.querySelectorAll('[data-govt]').forEach(button=>button.setAttribute('aria-pressed',String(key==='government' && govtTiles.find(([id])=>id===button.dataset.govt)?.[1]===simProvider.value)));
    pages.services.querySelectorAll('[data-directory]').forEach(panel=>{
      panel.hidden=panel.dataset.directory!==key && !(panel.dataset.directory==='telecom' && key==='internet');
    });
  }
  pages.services.addEventListener('click',event=>{
    const tile=event.target.closest('[data-bill]');
    if(tile) { paintSimulation(tile.dataset.bill); simulation.querySelector('#simTitle').scrollIntoView?.({block:'nearest'}); }
  });
  pages.government.addEventListener('click',event=>{
    const tile=event.target.closest('[data-govt]');
    if(!tile) return;
    const label=govtTiles.find(([id])=>id===tile.dataset.govt)?.[1];
    if(label) { paintSimulation('government',label); simulation.querySelector('#simTitle').scrollIntoView?.({block:'nearest'}); }
  });
  simType.addEventListener('change',()=>{
    if(simType.value==='government') go('government');
    else if(simulation.parentElement===governmentSlot){const key=simType.value;go('services');paintSimulation(key);}
    else paintSimulation(simType.value);
  });
  simProvider.addEventListener('change',()=>{
    if(simType.value!=='government') return;
    simulation.querySelector('#simTitle').textContent=simProvider.value;
    pages.government.querySelectorAll('[data-govt]').forEach(button=>
      button.setAttribute('aria-pressed',String(govtTiles.find(([id])=>id===button.dataset.govt)?.[1]===simProvider.value)));

  });
  simulation.querySelector('#serviceSimulation').addEventListener('input',()=>simReview.replaceChildren());
  simulation.querySelector('#serviceSimulation').addEventListener('submit',event=>{
    event.preventDefault();
    const amount=simAmount.value;
    simReview.replaceChildren();
    if(!/^[1-9][0-9]{0,11}$/.test(amount) || !Object.hasOwn(simOptions,simType.value) || !simOptions[simType.value].includes(simProvider.value))return;
    const details=document.createElement('p'); details.textContent=simProvider.value+' · '+money(amount)+' وحدة افتراضية · لا خصم أو إرسال.';
    const confirm=document.createElement('button'); confirm.type='button'; confirm.className='primary'; confirm.textContent='تأكيد المعاينة';
    confirm.addEventListener('click',()=>{simReview.textContent='اكتملت المعاينة المحلية. لم تُنفذ معاملة مالية.';},{once:true});
    simReview.append(details,confirm);
  });
  paintSimulation('electricity');
  root.addEventListener('sapay:logout',()=>paintSimulation('electricity'));
  const publicInstitutions=['جامعة الخرطوم','جامعة السودان للعلوم والتكنولوجيا','جامعة النيلين','جامعة بحري','جامعة أم درمان الإسلامية','جامعة الجزيرة','جامعة وادي النيل','جامعة شندي','جامعة كسلا','جامعة القضارف','جامعة البحر الأحمر','جامعة دنقلا','جامعة سنار','جامعة النيل الأزرق','جامعة كردفان','جامعة الفاشر','جامعة زالنجي','جامعة نيالا','جامعة بخت الرضا','جامعة القرآن الكريم والعلوم الإسلامية','جامعة الإمام المهدي','جامعة غرب كردفان','جامعة الدلنج','جامعة شرق كردفان','جامعة الجنينة','جامعة الضعين','جامعة المناقل','جامعة مروي التكنولوجية','جامعة السودان المفتوحة'];
  const privateInstitutions=['جامعة الأحفاد للبنات','جامعة السودان العالمية','جامعة أم درمان الأهلية','جامعة العلوم والتقانة','جامعة العلوم الطبية والتكنولوجيا','جامعة المستقبل','جامعة المغتربين','جامعة ود مدني الأهلية','الجامعة الوطنية','جامعة المشرق','جامعة الرازي','الجامعة العربية المفتوحة','جامعة قاردن سيتي','جامعة ابن سينا','جامعة الشيخ عبدالله البدري','جامعة النيل','جامعة البيان','جامعة النصر','جامعة الشرق للعلوم والتكنولوجيا','جامعة بورتسودان الأهلية','كلية شرق النيل','كلية المدار','كلية السودان الجامعية للبنات','أكاديمية السودان للعلوم المصرفية والمالية','كلية كمبوني للعلوم والتكنولوجيا','كلية الإمام الهادي','كلية غرب النيل','كلية بحري الأهلية','كلية أم درمان للعلوم والتكنولوجيا','كلية اليرموك','كلية الكاملين للعلوم والتقانة','كلية النور للعلوم والتكنولوجيا','كلية ستارز للعلوم الطبية والتقنية','كلية الحكمة للعلوم والتكنولوجيا','كلية النهضة','كلية الصفوة','كلية السلامة للعلوم والتكنولوجيا','كلية الريادة','كلية الأفق للعلوم والتكنولوجيا','كلية مكة التقنية لطب العيون','كلية نبتة','كلية الجزيرة للعلوم الطبية والتكنولوجيا','كلية الفجر للعلوم والتكنولوجيا','كلية فكتوريا للعلوم والتكنولوجيا','كلية القضارف للعلوم والتكنولوجيا','كلية المعرفة للعلوم والتكنولوجيا','كلية رويال للعلوم والتكنولوجيا','كلية شمال كردفان','كلية دار العلوم والتكنولوجيا','كلية المدائن للعلوم الطبية والتكنولوجيا'];
  const renderInstitutions=(items,root)=>{root.innerHTML=items.map(name=>'<button type="button" class="institution-chip" data-institution="'+escapeHtml(name)+'">'+escapeHtml(name)+'</button>').join('');};
  const publicRoot=pages.services.querySelector('#publicInstitutions');
  const privateRoot=pages.services.querySelector('#privateInstitutions');
  const institutionSearch=pages.services.querySelector('#institutionSearch');
  renderInstitutions(publicInstitutions,publicRoot);renderInstitutions(privateInstitutions,privateRoot);
  institutionSearch.addEventListener('input',()=>{const q=institutionSearch.value.trim();renderInstitutions(publicInstitutions.filter(n=>n.includes(q)),publicRoot);renderInstitutions(privateInstitutions.filter(n=>n.includes(q)),privateRoot);});
  pages.services.addEventListener('click',e=>{const item=e.target.closest('[data-institution]');if(item)toast('تم اختيار '+item.dataset.institution+' — عرض الرسوم والدفع غير متاحين في النسخة التجريبية.');});
  const rowIcon='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="m14 5-7 7 7 7"/></svg>';
  const profileIcon='<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="12" cy="8" r="3.5"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/></svg>';
  pages.account.innerHTML=intro('حسابي','الملف الشخصي','معلومات حسابك التجريبي.')+
    '<section class="account-card panel"><span class="account-icon">'+profileIcon+'</span><div>'+
      '<small>البريد الإلكتروني المسجل</small><strong id="accountEmail" dir="ltr">—</strong><small>نسخة SApay التجريبية</small></div></section>'+
    '<nav class="account-links" aria-label="خيارات الملف الشخصي">'+
      '<button data-go="wallets" type="button">المحافظ '+rowIcon+'</button>'+
      '<button data-go="cards" type="button">البطاقات '+rowIcon+'</button>'+
      '<button data-go="settings" type="button">الإعدادات '+rowIcon+'</button>'+
      '<a href="/privacy.html">سياسة الخصوصية '+rowIcon+'</a>'+
      '<button data-go="support" type="button">الدعم والمساعدة '+rowIcon+'</button>'+
    '</nav><button id="accountLogout" type="button" class="outline-btn sa-signout">تسجيل الخروج</button>'+
    '<div class="notice">لا تشارك كلمة المرور أو رموز الدخول. لا تستخدم بيانات مصرفية حقيقية داخل النسخة التجريبية.</div>';
  pages.support.innerHTML=intro('مركز المساعدة','كيف نساعدك؟','إرشادات استخدام النسخة التجريبية ومعلومات الدعم.')+
    '<div class="faq-list">'+
    '<details class="faq-item"><summary>هل يمكنني إرسال أموال حقيقية؟</summary><p>لا. SApay في هذه المرحلة نموذج تجريبي فقط، وجميع الأرصدة والتحويلات افتراضية.</p></details>'+
    '<details class="faq-item"><summary>كيف أنشئ محفظة؟</summary><p>افتح صفحة محافظي، ثم اضغط إنشاء محفظة واختر العملة المتاحة.</p></details>'+
    '<details class="faq-item"><summary>كيف أحوّل إلى مستخدم آخر؟</summary><p>من صفحة التحويل التجريبي، اختر محفظة المصدر وأدخل معرّف محفظة المستلم الصحيح والمبلغ. يجب أن تتطابق العملة.</p></details>'+
    '<details class="faq-item"><summary>هل التحويل إلى البنوك أو شركات الاتصالات متاح؟</summary><p>لا. تظهر هذه الخدمات ضمن خارطة الطريق فقط، ولا توجد تكاملات مصرفية أو حكومية فعالة.</p></details>'+
    '<div class="support-contact panel"><h3>تحتاج إلى مساعدة إضافية؟</h3><p>راجع صفحة الدعم لمعرفة حالة قنوات التواصل الرسمية.</p><a class="primary support-link" href="/support.html">فتح صفحة الدعم</a></div></div>';
  pages.settings.innerHTML=intro('تفضيلات الحساب','الإعدادات','إعدادات النسخة التجريبية والخصوصية.')+
    '<div class="settings-list" aria-label="تفضيلات العرض">'+
    '<div class="setting-row"><div><b>اللغة</b><small>لغة واجهة التطبيق الحالية</small></div><strong>العربية</strong></div>'+
    '<div class="setting-row"><div><b>اتجاه العرض</b><small>واجهة من اليمين إلى اليسار</small></div><strong dir="ltr">RTL</strong></div>'+
    '<div class="setting-row"><div><b>مظهر الواجهة</b><small>يتبع إعدادات جهازك</small></div><strong id="settingsAppearance">—</strong></div></div>'+
    '<div class="settings-list" aria-label="الحساب والمساعدة">'+
    '<button class="setting-row" type="button" data-go="account"><div><b>الملف الشخصي</b></div>'+rowIcon+'</button>'+
    '<a class="setting-row" href="/privacy.html"><div><b>سياسة الخصوصية</b></div>'+rowIcon+'</a>'+
    '<button class="setting-row" type="button" data-go="support"><div><b>الدعم والمساعدة</b></div>'+rowIcon+'</button>'+
    '</div><button id="settingsLogout" type="button" class="outline-btn sa-signout">تسجيل الخروج</button>'+
    '<div class="notice">لا توجد أموال حقيقية أو ربط مصرفي. لا تدخل معلومات مالية أو شخصية حساسة.</div>';
  definitions.forEach(([key])=>root.append(pages[key]));
  const go=(key)=>{
    if (!pages[key]) return;
    definitions.forEach(([name])=>pages[name].classList.toggle('active',name===key));
    nav.querySelectorAll('[data-page]:not(.sa-nav-brand)').forEach(button=>{
      const active=button.dataset.page===key;
      button.classList.toggle('active',active);
      if(active) button.setAttribute('aria-current','page');
      else button.removeAttribute('aria-current');
    });
    if(key==='transfers') populateTransfer();
    if(key==='history') loadHistory();
    if(key==='services' && simulation.parentElement!==billSlot) paintSimulation(billMode);
    if(key==='government' && simulation.parentElement!==governmentSlot) paintSimulation('government','الجوازات');
    if(key==='account') $('accountEmail').textContent=state.user?.email||'حسابك التجريبي';
    if(key==='settings') $('settingsAppearance').textContent=document.documentElement.dataset.theme==='dark'?'داكن':'فاتح';
    window.scrollTo({top:0,behavior:'smooth'});
  };
  nav.addEventListener('click',e=>{const button=e.target.closest('[data-page]');if(button)go(button.dataset.page);});
  root.addEventListener('click', e=>{
    const button=e.target.closest('[data-go]');
    if(button) go(button.dataset.go);
  });
  $('receiptNewTransfer').addEventListener('click',()=>{
    $('receiptDialog').close(); $('inlineTransfer').reset(); go('transfers');
  });
  $('receiptHome').addEventListener('click',()=>{ $('receiptDialog').close(); go('home'); });
  $('receiptDialog').addEventListener('close',()=>{ if (!$('receiptDialog').open) receipt=null; });
  $('accountLogout').addEventListener('click',()=>logout());
  $('settingsLogout').addEventListener('click',()=>logout());
})();
