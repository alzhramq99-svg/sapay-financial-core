'use strict';
const $ = (id) => document.getElementById(id);
const localized = (text)=>window.SApayLocale?.text(text)??text;
const sourceText = (el)=>window.SApayLocale?.sourceText(el)??el.textContent;
const language = ()=>window.SApayLocale?.language==='en'?'en':'ar';
function localDate(input,style='full') {
  // All transaction times use the same Sudan UTC+02 clock as the receipt.
  if(style==='merchant-receipt'||style==='receipt'||style==='full')return posReceiptTime(input);
  const stamp = sudanTimestamp(input);
  if (!stamp) return '';
  const date = new Date(stamp);
  if (style==='short') return date.toLocaleDateString(language(),{day:'numeric',month:'short',timeZone:'UTC'});
  if (style==='long') return date.toLocaleDateString(language(),{day:'numeric',month:'long',timeZone:'UTC'});
  return posReceiptTime(input);
}
function dateMarkup(date,style) {
  if(!date || Number.isNaN(date.getTime()))return '';
  return '<time'+(['full','receipt','merchant-receipt'].includes(style)?' dir="ltr"':'')+' data-i18n-raw data-sa-date-style="'+style+'" datetime="'+date.toISOString()+'">'+escapeHtml(localDate(date,style))+'</time>';
}
document.addEventListener('sapay:language',()=>{
  for(const time of document.querySelectorAll('[data-sa-date-style][datetime]'))
    time.textContent=localDate(time.getAttribute('datetime'),time.dataset.saDateStyle);
});
const state = { token: sessionStorage.getItem('sapay_access_token') || '', user: null, wallets: [], authMode: 'login', session: 0 };
// Display-only numbers are scoped to the authenticated wallet list. Full UUIDs
// remain the only routing identifiers. Never accept a display number as a
// cross-user transfer address. Reserve collisions locally, independent of list
// order on first load, and retain assignments for the lifetime of the session.
const walletDisplayNumbers=new Map(),walletDisplayNames=new Map();
function displayNumberFor(key){
  let h=2166136261;
  for(const ch of String(key).toLowerCase()){h=Math.imul(h^ch.charCodeAt(0),16777619)>>>0;}
  return 10000000+(h%90000000);
}
function syncWalletDisplay(){
  const used=new Set(walletDisplayNumbers.values());
  const wallets=state.wallets.slice().sort((a,b)=>String(a.id).localeCompare(String(b.id)));
  for(const w of wallets){
    if(!walletDisplayNumbers.has(w.id)){
      let n=displayNumberFor('wallet:'+w.id);while(used.has(String(n)))n=n===99999999?10000000:n+1;
      const code=String(n);used.add(code);walletDisplayNumbers.set(w.id,code);
    }
    if(!walletDisplayNames.has(w.id)){
      let ordinal=1;const reserved=new Set([...walletDisplayNames.values()].filter(v=>v.currency===w.currency).map(v=>v.ordinal));
      while(reserved.has(ordinal))ordinal++;
      walletDisplayNames.set(w.id,{currency:w.currency,ordinal});
    }
  }
}
function ownedWallet(id){return state.wallets.find(w=>typeof id==='string'&&w.id.toLowerCase()===id.toLowerCase());}
function walletNumber(id){const w=ownedWallet(id);if(!w)return '—';syncWalletDisplay();return walletDisplayNumbers.get(w.id)||'—';}
function walletName(w){
  syncWalletDisplay();
  const entry=walletDisplayNames.get(w.id);
  const label=w.currency==='SDG'?'محفظة الجنيه السوداني':w.currency==='USD'?'محفظة الدولار':'محفظة';
  return (language()==='en'?localized(label):label)+(w.currency==='SDG'||w.currency==='USD'?'':' '+w.currency)+' '+(entry?.ordinal||1);
}
const walletDisplayText=w=>walletName(w)+' · '+walletNumber(w.id);
function walletReceiptLabel(id){const w=ownedWallet(id);return w?walletDisplayText(w):(typeof id==='string'&&id?'•••• '+id.slice(-4):'—');}

// Minimal display-only metadata is scoped to the existing authenticated tab.
// It is never used for authorization and is restored only after API validation.
const profileSessionKey='sapay_profile_session_v1';
function cacheSessionProfile(){
  try{sessionStorage.setItem(profileSessionKey,JSON.stringify({token:state.token,email:state.user?.email,id:state.user?.id}));}catch{}
}
function readSessionProfile(token){
  try{const p=JSON.parse(sessionStorage.getItem(profileSessionKey)||'null');if(p?.token===token&&token&&typeof p.email==='string')return {email:p.email,id:typeof p.id==='string'?p.id:undefined};}catch{}
  return null;
}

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
    response = await fetch(origin + '/api' + path, { cache:'no-store', ...options, signal: controller.signal, headers: { ...headers(), ...(options.headers || {}) } });
  } catch (error) {
    throw new Error(error.name === 'AbortError' ? 'انتهت مهلة الاتصال بخادم SApay. حاول مرة أخرى.' : 'تعذر الاتصال بخادم SApay. تحقق من الإنترنت وحاول مرة أخرى.');
  } finally { clearTimeout(timer); }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && requestToken && requestToken === state.token) logout(false);
    throw Object.assign(new Error(data.message || 'تعذر إكمال الطلب. حاول مرة أخرى.'), { status: response.status });
  }
  return data;
}
function message(id, text, ok = false) { const el = $(id); el.textContent = text || ''; el.classList.toggle('success', !!ok); }
// Native Face ID is opt-in and uses iOS Keychain protected by the current biometric set.
const biometricServer='sapay-financial-core';
let faceIdWrite = Promise.resolve();
let authAttempt = null;
function setAuthBusy(busy) {
  for (const id of ['authSubmit','faceIdLogin','loginTab','registerTab']) $(id).disabled=busy;
}
function beginAuth() {
  if(authAttempt||state.token)return null;
  const attempt={session:state.session};
  authAttempt=attempt;setAuthBusy(true);return attempt;
}
function authCurrent(attempt){return authAttempt===attempt&&state.session===attempt.session;}
function endAuth(attempt){if(authAttempt===attempt){authAttempt=null;setAuthBusy(false);}}

function queueFaceIdWrite(action) {
  const result = faceIdWrite.then(action);
  faceIdWrite = result.catch(() => {});
  return result;
}
async function enrollFaceId(email,password,session){
  if(!window.SApayBiometric?.isNative || state.authMode!=='login')return;
  try{
    if(!(await window.SApayBiometric.isAvailable()) || session !== state.session)return;
    if(window.confirm(localized('هل تريد تفعيل تسجيل الدخول باستخدام Face ID على هذا الجهاز؟'))){
      await queueFaceIdWrite(async () => {
        if (session !== state.session) return;
        await window.SApayBiometric.saveCredentials(email,password,biometricServer);
      });
      if (session !== state.session) return;
      toast('تم تفعيل Face ID على هذا الجهاز.');
      $('faceIdLogin').hidden=false;
    }
  }catch{
    if (session === state.session) toast('تعذر تفعيل Face ID. يمكنك استخدام كلمة المرور.');
  }
}
async function initializeFaceId(){
  const session = state.session;
  if(!window.SApayBiometric?.isNative)return;
  try {
    const saved = await window.SApayBiometric.hasCredentials(biometricServer);
    if (session === state.session) $('faceIdLogin').hidden = !saved;
  } catch {
    if (session === state.session) $('faceIdLogin').hidden = true;
  }
}
$('faceIdLogin').addEventListener('click',async()=>{
  const attempt=beginAuth();if(!attempt)return;
  const button=$('faceIdLogin');
  message('biometricMessage','يرجى تأكيد هويتك عبر Face ID…');
  try{
    if(!window.SApayBiometric?.isNative)throw Error('Face ID متاح في تطبيق iOS فقط.');
    const credentials=await window.SApayBiometric.getCredentials(biometricServer);
    if(!authCurrent(attempt))return;
    const result=await api('/auth/login',{method:'POST',body:JSON.stringify({email:credentials.username,password:credentials.password})});
    if(!authCurrent(attempt))return;
    state.token=result.accessToken;state.user=result.user;
    sessionStorage.setItem('sapay_access_token',state.token);cacheSessionProfile();
    await showDashboard();
  }catch(error){
    if(!authCurrent(attempt))return;
    if(error?.code==='FACE_ID_REENROLL_REQUIRED')button.hidden=true;
    message('biometricMessage',error.message||'تعذر استخدام Face ID. استخدم كلمة المرور.');
  }
  finally{endAuth(attempt);}
});
initializeFaceId();
let toastTimer;
function toast(text,tone='info') {
  const el=$('toast');clearTimeout(toastTimer);el.textContent=text;el.dataset.tone=tone;
  el.classList.add('show');toastTimer=setTimeout(()=>el.classList.remove('show'),3200);
}
function setAuthMode(mode) {
  state.authMode = mode;
  $('loginTab').classList.toggle('active', mode === 'login');
  $('registerTab').classList.toggle('active', mode === 'register');
  $('authTitle').textContent = mode === 'login' ? 'مرحبًا بعودتك' : 'أنشئ حساب SApay';
  $('authHint').textContent = mode === 'login' ? 'سجّل الدخول للوصول إلى محفظتك التجريبية.' : 'استخدم بريدًا تجريبيًا وكلمة مرور من 12 حرفًا على الأقل.';
  $('authSubmit').textContent = mode === 'login' ? 'دخول آمن' : 'إنشاء الحساب';
  $('password').minLength = mode === 'login' ? 1 : 12;
  $('password').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  $('forgotPasswordButton').hidden=mode!=='login';
  message('authMessage', '');
}
$('loginTab').addEventListener('click', () => setAuthMode('login'));
$('registerTab').addEventListener('click', () => setAuthMode('register'));
$('password').minLength = 1;
function setWelcomeEntry(entry, focus = true) {
  const formOpen = entry === 'form';
  $('authView').dataset.entry = formOpen ? 'form' : 'welcome';
  $('loginStart').hidden = formOpen;
  $('authPanel').hidden = !formOpen;
  $('startAuth').setAttribute('aria-expanded', String(formOpen));
  if (focus) $(formOpen ? 'email' : 'startAuth').focus();
}
$('startAuth').addEventListener('click', () => setWelcomeEntry('form'));
$('backToWelcome').addEventListener('click', () => {
  if ($('authSubmit').disabled || $('faceIdLogin').disabled) return;
  $('password').value = '';
  setAuthMode('login');
  showRecoveryScreen('login', false);
  setWelcomeEntry('welcome');
});
$('togglePassword').addEventListener('click', () => {
  const field = $('password'); const button = $('togglePassword');
  const visible = field.type === 'password';
  field.type = visible ? 'text' : 'password';
  button.textContent = visible ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور';
  button.setAttribute('aria-pressed', String(visible));
});
$('authForm').addEventListener('invalid', () => message('authMessage', 'تحقق من البريد الإلكتروني وكلمة المرور ومتطلبات الحقول.'), true);
$('authForm').addEventListener('submit', async (event) => {
  event.preventDefault(); const attempt=beginAuth();if(!attempt)return;
  const mode=state.authMode,email=$('email').value.trim(),password=$('password').value;
  message('authMessage', 'جارٍ التحقق…');
  try {
    const result = await api('/auth/' + (mode === 'login' ? 'login' : 'register'), { method: 'POST', body: JSON.stringify({ email, password }) });
    if(!authCurrent(attempt))return;
    state.token = result.accessToken; state.user = result.user; sessionStorage.setItem('sapay_access_token', state.token);cacheSessionProfile();
    $('password').value='';
    await showDashboard();
    if(mode==='login' && authCurrent(attempt)) await enrollFaceId(email,password,attempt.session);
  } catch (error) { if(authCurrent(attempt))message('authMessage', error.message); }
  finally { endAuth(attempt); }
});
let recoveryScreen='login',recoveryRevision=0;
const recoveryCooldown={forgot:0,reset:0};
function showRecoveryScreen(screen,focus=true){
  recoveryScreen=screen;
  recoveryRevision+=1;
  $('authTabs').hidden=screen!=='login';
  $('authForm').hidden=screen!=='login';
  $('forgotPasswordForm').hidden=screen!=='forgot';
  $('resetPasswordForm').hidden=screen!=='reset';
  if(screen!=='forgot') $('recoveryEmail').value='';
  if(screen!=='reset') for(const id of ['recoveryCode','newRecoveryPassword','confirmRecoveryPassword'])$(id).value='';
  message('forgotPasswordStatus','');
  message('resetPasswordStatus','');
  if(focus)$({login:'email',forgot:'recoveryEmail',reset:'recoveryCode'}[screen]).focus();
}
$('forgotPasswordButton').addEventListener('click',()=>{
  if(state.token || state.authMode!=='login' || $('authSubmit').disabled || $('faceIdLogin').disabled)return;
  $('password').value='';
  $('recoveryEmail').value=$('email').value.trim();
  showRecoveryScreen('forgot');
});
$('recoveryHasCode').addEventListener('click',()=>showRecoveryScreen('reset'));
for(const id of ['forgotPasswordBack','resetPasswordBack'])$(id).addEventListener('click',()=>{
  setAuthMode('login');showRecoveryScreen('login');
});
function recoveryFailure(screen,error) {
  if(error.status===429){
    recoveryCooldown[screen]=Date.now()+60000;
    return 'محاولات كثيرة. انتظر دقيقة قبل إعادة المحاولة.';
  }
  if(screen==='reset' && error.status===400)return 'رمز الاستعادة غير صالح أو انتهت صلاحيته. تحقق من الرمز أو اطلب رمزًا جديدًا.';
  return 'تعذّر إكمال الاستعادة الآن. حاول مرة أخرى لاحقًا.';
}
async function requestRecovery(screen,body) {
  const isReset=screen==='reset';
  const id=isReset?'resetPasswordStatus':'forgotPasswordStatus';
  const button=$(isReset?'resetPasswordSubmit':'forgotPasswordSubmit');
  if(button.disabled || state.token || recoveryScreen!==screen)return;
  if(Date.now()<recoveryCooldown[screen]){
    message(id,'محاولات كثيرة. انتظر دقيقة قبل إعادة المحاولة.');
    return;
  }
  const revision=recoveryRevision,session=state.session;
  const current=()=>revision===recoveryRevision && session===state.session && !state.token;
  button.disabled=true;
  message(id,'جارٍ التحقق…');
  try {
    const result=await api('/auth/password-reset/'+(isReset?'confirm':'request'),{method:'POST',body:JSON.stringify(body)});
    if(!current())return;
    if(!isReset && result?.accepted===true){
      message(id,'تم استلام الطلب. هذا لا يؤكد وصول البريد. راجع بريدك إذا كان الحساب مسجلًا.',true);
      return;
    }
    if(isReset && result?.reset===true){
      $('password').value='';
      $('faceIdLogin').hidden=true;
      setAuthMode('login');
      showRecoveryScreen('login');
      message('authMessage','تم تعيين كلمة المرور الجديدة. سجّل الدخول باستخدامها.',true);
      return;
    }
    throw new Error('Unexpected recovery response');
  } catch(error) {
    const text=recoveryFailure(screen,error);
    if(current())message(id,text);
  } finally {
    button.disabled=false;
  }
}
$('forgotPasswordForm').addEventListener('submit',event=>{
  event.preventDefault();
  if(!$('recoveryEmail').checkValidity())return;
  void requestRecovery('forgot',{email:$('recoveryEmail').value.trim()});
});
$('resetPasswordForm').addEventListener('submit',event=>{
  event.preventDefault();
  if(recoveryScreen!=='reset' || state.token || $('resetPasswordSubmit').disabled)return;
  const token=$('recoveryCode').value.trim(),password=$('newRecoveryPassword').value;
  if(!/^[A-Za-z0-9_-]{43}$/.test(token)){message('resetPasswordStatus','تحقق من رمز الاستعادة.');return;}
  if(password.length<12 || password.length>128){message('resetPasswordStatus','أدخل كلمة مرور من 12 إلى 128 حرفًا.');return;}
  if(password!==$('confirmRecoveryPassword').value){message('resetPasswordStatus','كلمتا المرور غير متطابقتين.');return;}
  void requestRecovery('reset',{token,password});
});
function logout(show = true) {
  // Bump the session generation so any in-flight request started by this (or
  // an earlier) session can detect, once it resolves, that it is stale and
  // must not touch the DOM or state of whichever session is current by then.
  state.session += 1;
  authAttempt=null;setAuthBusy(false);
  // Only an explicit, user-initiated sign-out removes the on-device Face ID
  // credential; an automatic logout (expired/invalid token) does not imply
  // the user wants Face ID disabled.
  const nativeSignOut = show && window.SApayBiometric?.isNative;
  if (show) {
    $('faceIdLogin').hidden = true;
    message('biometricMessage', '');
  }
  if (nativeSignOut) {
    const session = state.session;
    // A save already in flight must finish before deleting. Any later
    // enrollment also waits for the deletion and belongs to a new session.
    queueFaceIdWrite(() => window.SApayBiometric.clearCredentials()).then(() => {
      if (session === state.session && !state.token) toast('تم تسجيل الخروج.');
    }, () => {
      if (session === state.session && !state.token) {
        toast('تعذر حذف بيانات Face ID من هذا الجهاز بالكامل. يمكنك إزالتها من إعدادات الجهاز.');
      }
    });
  }
  state.token = ''; state.user = null; state.wallets = []; walletDisplayNumbers.clear();walletDisplayNames.clear(); walletRefreshPending=false; sessionStorage.removeItem('sapay_access_token');sessionStorage.removeItem(profileSessionKey);
  showRecoveryScreen('login',false);
  setAuthMode('login');
  $('password').value = ''; $('password').type = 'password';
  $('togglePassword').textContent = 'إظهار كلمة المرور'; $('togglePassword').setAttribute('aria-pressed','false');
  $('wallets').replaceChildren(); $('history').replaceChildren(); $('totalBalance').textContent = '—';
  $('totalBalance').classList.remove('sa-balance-empty');
  $('homeWalletStart').hidden=true;
  $('homeHistory')?.replaceChildren(); $('userEmail').textContent='';
  $('appView').dispatchEvent(new Event('sapay:logout'));
  sessionRecipients.clear();
  senderSnapshots.clear();
  try { sessionStorage.removeItem(senderSnapshotKey); } catch { /* optional storage */ } sessionTransferReferences.clear();
  journalRows = []; journalFilter = 'all'; journalQuery=''; journalWallet=''; journalLimit=20; journalError = ''; journalPending = true; receipt = null;
  if($('historySearch'))$('historySearch').value='';
  if($('historyWallet'))$('historyWallet').replaceChildren();
  if($('journalReceiptDialog')?.open)$('journalReceiptDialog').close();
  if($('journalReceiptDetails'))$('journalReceiptDetails').replaceChildren();
  if($('journalReceiptPaper'))$('journalReceiptPaper').replaceChildren();
  $('shareReceiptBtn').disabled = false;
  clearReceiptShareFallback();
  $('transferPaper').open=false;
  clearPosWebA4();
  for (const id of ['receiptAmount','receiptSource','receiptSender','receiptDestination','receiptReference','receiptDate','receiptMessage','transferPaperAmount','transferPaperSource','transferPaperSender','transferPaperDestination','transferPaperReference','transferPaperDate','transferPrintStatus']) $(id).textContent = '';
  if ($('accountEmail')) $('accountEmail').textContent = '—';
  for (const id of ['actionDialog','walletDialog','receiptDialog']) { if ($(id)?.open) $(id).close(); }
  for (const id of ['actionForm','walletForm','inlineTransfer','serviceSimulation']) $(id)?.reset();
  $('simReview')?.replaceChildren(); $('inlineSource')?.replaceChildren();
  $('transferReviewSummary').hidden=true;
  $('transferReviewRecipient').textContent=''; $('transferReviewAmount').textContent='';
  $('appView').hidden = true; $('authView').hidden = false; $('logoutBtn').hidden = true;
  document.documentElement.removeAttribute('data-sapay-dashboard');
  setWelcomeEntry('welcome', false);
  if (show && !nativeSignOut) toast('تم تسجيل الخروج.');
}
$('logoutBtn').addEventListener('click', () => logout());
async function showDashboard() {
  $('authView').hidden = true; $('appView').hidden = false; $('logoutBtn').hidden = false;
  document.documentElement.dataset.sapayDashboard = $('appView').dataset.currentPage || 'home';
  $('userEmail').textContent = state.user?.email || 'حسابك التجريبي';
  await refreshData();
}
let latestWalletRefresh=0;
let walletRefreshPending=false;
async function refreshData(expectedRef) {
  if(!state.token)return false;
  // Capture which session started this refresh; if logout (or a new login)
  // happens while these requests are in flight, the generation will have
  // moved on by the time they resolve and the stale results must be dropped.
  const session = state.session, request=++latestWalletRefresh;
  const current=()=>state.session===session&&request===latestWalletRefresh;
  walletRefreshPending=true;
  journalPending=true; journalError='';
  $('homeWalletStart').hidden = true;
  $('totalBalance').classList.add('sa-balance-empty');
  $('totalBalance').innerHTML=escapeHtml(localized('جارٍ تحديث المحافظ…'));
  renderHistory();
  $('wallets').innerHTML = '<div class="panel loading">جارٍ تحديث المحافظ…</div>';
  if ($('homeHistory')) $('homeHistory').innerHTML = '<p class="muted">جارٍ تحديث السجل…</p>';
  $('appView').dispatchEvent(new Event('sapay:data'));
  try {
    const wallets = await api('/demo/wallets');
    if (!current()) return;
    if(!Array.isArray(wallets)||wallets.some(w=>typeof w?.id!=='string'||!w.id)||
       new Set(wallets.map(w=>w.id)).size!==wallets.length)
      throw new Error('تعذر تحديث رصيد المحفظة. حاول مرة أخرى.');
    const detailed = await Promise.all(wallets.map(async wallet => {
      try {
        const detail=await api('/demo/wallets/' + encodeURIComponent(wallet.id));
        if(detail?.id!==wallet.id||typeof detail.balanceMinor!=='string'||!/^\d+$/.test(detail.balanceMinor)||
          typeof detail.currency!=='string'||!/^[A-Z]{3}$/.test(detail.currency))throw Error('Invalid wallet response');
        return detail;
      } catch { throw new Error('تعذر تحديث رصيد المحفظة. حاول مرة أخرى.'); }
    }));
    if (!current()) return;
    // Publish both views from a single completed refresh. Navigating to the
    // journal must not refresh only the journal while retaining an older total.
    // API data is authenticated and never inferred from the displayed amounts.
    const rows=await api('/ledger/journals');
    if(!current())return;
    if(!Array.isArray(rows))throw new Error('بيانات سجل العمليات غير متاحة.');
    if(typeof expectedRef==='string'&&!rows.some(row=>row?.id===expectedRef&&row.status==='POSTED'))
      throw new Error('تم تسجيل العملية؛ تعذرت مطابقة السجل. حدّث سجل المعاملات قبل بدء عملية أخرى.');
    const seen=new Set();
    journalRows=rows.filter(row=>row && typeof row.id==='string' && row.id && !seen.has(row.id) && seen.add(row.id));
    journalError=''; journalPending=false;
    state.wallets = detailed;
    syncWalletDisplay();renderWallets();
    const totals = {};
    detailed.forEach(w => totals[w.currency] = (BigInt(totals[w.currency] || '0') + BigInt(w.balanceMinor)).toString());
    $('totalBalance').classList.toggle('sa-balance-empty', !detailed.length);
    $('homeWalletStart').hidden = detailed.length > 0;
    $('totalBalance').innerHTML = Object.keys(totals).length ? Object.entries(totals).map(([currency, value]) => `<span class="total-currency" dir="ltr"><b>${money(value)}</b> <small>${escapeHtml(currency)}</small></span>`).join('<span class="total-separator">·</span>') : 'لا توجد محافظ بعد';
    if(receipt&&$('receiptDialog').open)paintTransferReceiptTime();
    paintHistory($('homeHistory'),journalRows.slice(0,3),'لا توجد عمليات مسجلة حتى الآن.');
    renderHistory();
    $('appView').dispatchEvent(new Event('sapay:data'));
    return true;
  } catch (error) {
    if (!current()) return;
    state.wallets = [];
    $('totalBalance').classList.add('sa-balance-empty');
    $('homeWalletStart').hidden = true;
    $('totalBalance').textContent = 'الرصيد غير متاح حاليًا';
    $('wallets').innerHTML = '<div class="panel empty">' + escapeHtml(error.message) + '</div>';
    if ($('homeHistory')) $('homeHistory').textContent = 'تعذّر تحديث أحدث المعاملات.';
    journalRows=[]; journalPending=false; journalError='تعذّر تحديث سجل العمليات.'; renderHistory();
    $('appView').dispatchEvent(new Event('sapay:data'));
    if (!state.token) logout(false);
    return false;
  } finally { if(current())walletRefreshPending=false; }
}
function renderWallets() {
  const root = $('wallets');
  if (!state.wallets.length) { root.innerHTML = '<div class="panel empty">لا توجد محافظ حتى الآن. أنشئ محفظتك الأولى للبدء.</div>'; return; }
  root.innerHTML = state.wallets.map(w => `<article class="wallet-card">
    <div class="wallet-head"><span class="currency-icon">${escapeHtml(w.currency.slice(0,2))}</span><span class="wallet-currency">${escapeHtml(walletName(w))}</span></div>
    <div class="wallet-balance"><bdi dir="ltr">${money(w.balanceMinor)} <small>${escapeHtml(w.currency)}</small></bdi></div>
    <div class="wallet-id"><div class="wallet-number-block"><span>رقم المحفظة (للعرض)</span><bdi dir="ltr" class="wallet-id-value" data-i18n-raw>${escapeHtml(walletNumber(w.id))}</bdi></div><button type="button" class="outline-btn" data-copy-wallet="${escapeHtml(w.id)}">نسخ معرّف التحويل</button></div>
    <details class="sa-wallet-full-id"><summary>معرّف التحويل الكامل</summary><p class="sa-detail">يُستخدم المعرّف الكامل للتحويل إلى مستخدم آخر.</p><input type="text" dir="ltr" readonly data-i18n-raw aria-label="معرّف المحفظة" value="${escapeHtml(w.id)}"></details><p class="sa-detail wallet-copy-status" role="status" hidden></p>
    <div class="wallet-actions"><button class="outline-btn" data-credit="${escapeHtml(w.id)}">شحن تجريبي</button><button class="outline-btn" data-send="${escapeHtml(w.id)}">تحويل تجريبي</button></div>
  </article>`).join('');
  root.querySelectorAll('[data-copy-wallet]').forEach(btn => btn.addEventListener('click', async () => {
    const card=btn.closest('.wallet-card'),session=state.session;
    if(!state.token||!card)return;
    const status=card.querySelector('.wallet-copy-status'),details=card.querySelector('.sa-wallet-full-id'),field=details.querySelector('input');
    const current=()=>state.token&&state.session===session&&btn.isConnected;
    try {
      if(!navigator.clipboard?.writeText)throw Error('Clipboard unavailable');
      await navigator.clipboard.writeText(btn.dataset.copyWallet);
      if(current()){status.hidden=false;status.textContent=localized('تم نسخ معرّف المحفظة.');}
    } catch {
      if(!current())return;
      // Embedded iPhone browsers can deny both clipboard and window.prompt.
      // Reveal a real, selectable input instead of relying on a blocked popup.
      details.open=true;status.hidden=false;
      status.textContent=localized('تعذّر النسخ. يمكنك تحديد المعرّف ونسخه.');
      field.focus();field.select();
    }
  }));
  root.querySelectorAll('[data-credit]').forEach(btn => btn.addEventListener('click', () => openAction('credit', btn.dataset.credit)));
  root.querySelectorAll('[data-send]').forEach(btn => btn.addEventListener('click', () => openAction('transfer', btn.dataset.send)));
}
function escapeHtml(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
const journalLabels = {DEMO_POS:'بيع تجريبي',DEMO_BILL:'فاتورة تجريبية',DEMO_CREDIT:'شحن رصيد تجريبي',TRANSFER:'تحويل بين محافظ',EXTERNAL_TRANSFER:'محاكاة تحويل خارجي'};
let journalRows = [];
let journalFilter = 'all';
let journalQuery='';
let journalWallet='';
let journalLimit=20;
let journalError = '';
let journalPending = true;
function journalSkeleton(label='جارٍ تحميل السجل…') {
  return '<div class="sa-journal-loading" role="status"><span>'+label+'</span>'+
    '<div aria-hidden="true">'+ '<i></i>'.repeat(3) +'</div></div>';
}
function journalEmpty(title) {
  return '<div class="sa-reference-empty sa-journal-empty"><span class="sa-empty-icon" aria-hidden="true">'+
    '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 8h17m-4-4 4 4-4 4m5 4H4m4-4-4 4 4 4"/></svg></span>'+
    '<p>'+title+'</p><button type="button" class="outline-btn" data-go="transfers">بدء تحويل</button></div>';
}
let receipt = null;
const sessionRecipients = new Map();
const sessionTransferReferences = new Set();
const senderSnapshotKey = 'sapay_demo_transfer_senders_v1';
const senderSnapshots = new Map();
const snapshotLimit = 100;
const validDemoName = (name)=>typeof name==='string' && name.length>0 && name.length<=64 &&
  !/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(name);
try {
  const saved = state.token && JSON.parse(sessionStorage.getItem(senderSnapshotKey) || '[]');
  if (Array.isArray(saved)) for (const entry of saved.slice(-snapshotLimit)) {
    if (!Array.isArray(entry)) continue;
    const [reference,snapshot] = entry;
    if (typeof reference==='string' && typeof snapshot?.from==='string' &&
        typeof snapshot?.to==='string' && validDemoName(snapshot.name)) senderSnapshots.set(reference,snapshot);
  }
} catch { /* keep the current session usable when storage is unavailable */ }
function rememberTransferSender(result, from, to, name) {
  const id = result?.journalEntryId;
  if (!state.token || result?.status!=='COMPLETED' || typeof id!=='string' || !id ||
      !state.wallets.some(wallet=>wallet.id===from) || !validDemoName(name) || senderSnapshots.has(id)) return;
  if (senderSnapshots.size>=snapshotLimit) senderSnapshots.delete(senderSnapshots.keys().next().value);
  senderSnapshots.set(id,{from,to,name});
  try { sessionStorage.setItem(senderSnapshotKey,JSON.stringify([...senderSnapshots])); } catch { /* optional storage */ }
}
function receiptSenderName(model) {
  const snapshot=senderSnapshots.get(model.reference);
  if (!state.token || !snapshot || snapshot.from!==model.from ||
      snapshot.to.toLowerCase()!==model.to.toLowerCase() ||
      !state.wallets.some(wallet=>wallet.id===snapshot.from)) return '';
  return snapshot.name;
}
function rememberRecipient(result, destination) {
  if(result?.status!=='COMPLETED' || typeof result.journalEntryId!=='string' ||
     !result.journalEntryId || sessionTransferReferences.has(result.journalEntryId))return;
  if(sessionTransferReferences.size>=100)return;
  sessionTransferReferences.add(result.journalEntryId);
  const id=destination.toLowerCase();
  const count=sessionRecipients.get(id)||0;
  sessionRecipients.delete(id);
  sessionRecipients.set(id,count+1);
}
const demoBillKinds=Object.freeze({
  electricity:'الكهرباء',water:'المياه',telecom:'الاتصالات',internet:'الإنترنت',government:'الخدمات الحكومية',education:'رسوم الجامعات'
});
const demoPaymentStorage='sapay_pending_demo_retries_v2';
const demoPendingPayments=new Map();
const demoRetryWindowMs=7*24*60*60*1000;
function demoPaymentWallets(){
  return state.wallets.filter(w=>w.currency==='SDG'&&w.status==='ACTIVE'&&/^\d+$/.test(w.balanceMinor))
    .sort((a,b)=>String(a.createdAt??'').localeCompare(String(b.createdAt??''))||a.id.localeCompare(b.id));
}
function demoPaymentWallet(id){
  const eligible=demoPaymentWallets();
  return typeof id==='string'?eligible.find(w=>w.id===id):eligible[0];
}
// Keep the chosen owned wallet through refresh, but do not show old balances
// as current or offer a debit while the account snapshot is unavailable.
function syncPaymentWallet(select,active=true){
  if(!select)return;
  const previous=select.value||select.dataset.selectedWallet;
  if(!state.token||journalPending||journalError||!active){
    if(!state.token)delete select.dataset.selectedWallet;
    else if(previous)select.dataset.selectedWallet=previous;
    select.replaceChildren();select.disabled=true;return;
  }
  const wallets=demoPaymentWallets();
  select.innerHTML=wallets.map(w=>'<option value="'+escapeHtml(w.id)+'" dir="auto">'+escapeHtml(walletDisplayText(w))+' · '+money(w.balanceMinor)+' SDG</option>').join('');
  select.disabled=!wallets.length;
  select.value=wallets.some(w=>w.id===previous)?previous:(wallets[0]?.id||'');
  select.dataset.selectedWallet=select.value;
}
function saveDemoPending(){
  try{localStorage.setItem(demoPaymentStorage,JSON.stringify([...demoPendingPayments]));}catch{/* session memory remains usable */}
}
function discardExpiredDemoRetries(){
  for(const [fingerprint,entry] of demoPendingPayments)
    if(entry.until<=Date.now())demoPendingPayments.delete(fingerprint);
}
try {
  // The storage record contains a digest of the wallet-specific request, never its fields.
  for(const [fingerprint,entry] of JSON.parse(localStorage.getItem(demoPaymentStorage)||'[]').slice(0,40))
    if(typeof fingerprint==='string'&&/^[0-9a-f]{64}$/.test(fingerprint)&&typeof entry?.key==='string'&&
      /^[0-9a-f-]{36}$/i.test(entry.key)&&Number.isSafeInteger(entry.until))demoPendingPayments.set(fingerprint,entry);
  discardExpiredDemoRetries();
} catch{/* optional or invalid storage */}
async function demoPaymentFingerprint(body){
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body));
  return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
}
async function hasPendingDemoPayment(input){
  const fingerprint=await demoPaymentFingerprint(JSON.stringify(input));
  discardExpiredDemoRetries();
  return demoPendingPayments.has(fingerprint);
}
async function payDemoWallet(input) {
  const session=state.session;
  const body=JSON.stringify(input);
  const fingerprint=await demoPaymentFingerprint(body);
  if(!state.token||session!==state.session)return null;
  discardExpiredDemoRetries();
  let key=demoPendingPayments.get(fingerprint)?.key;
  if(!key){
    if(demoPendingPayments.size>=40)throw new Error('راجع العمليات المعلّقة قبل بدء عملية جديدة.');
    key=crypto.randomUUID();demoPendingPayments.set(fingerprint,{key,until:Date.now()+demoRetryWindowMs});saveDemoPending();
  }
  try{
    const result=await api('/demo/payments',{method:'POST',headers:{'Idempotency-Key':key},body});
    if(!state.token||session!==state.session)return null;
    if(result?.status!=='COMPLETED'||typeof result.journalEntryId!=='string'||!result.journalEntryId||
      result.amountMinor!==input.amountMinor||typeof result.remainingMinor!=='string'||!/^\d+$/.test(result.remainingMinor)||
      typeof result.createdAt!=='string'||!Number.isFinite(Date.parse(result.createdAt)))
      throw Object.assign(new Error('تعذّر تأكيد الخصم. أعد تأكيد العملية نفسها دون تغيير البيانات.'),{uncertain:true});
    demoPendingPayments.delete(fingerprint);saveDemoPending();
    return result;
  }catch(error){
    if(!state.token||session!==state.session)return null;
    if(error.uncertain||error.transport||!error.status||error.status>=500||[408,409,429].includes(error.status))
      throw new Error('تعذّر تأكيد الخصم. أعد تأكيد العملية نفسها دون تغيير البيانات.');
    demoPendingPayments.delete(fingerprint);saveDemoPending();
    if(error.status===404)throw new Error('الدفع التجريبي غير متاح لهذا الحساب أو الخادم.');
    throw error;
  }
}
function demoPaymentRows(type){
  return journalRows.filter(row=>row?.type===type&&row.status==='POSTED'&&
    state.wallets.some(w=>w.id===row.metadata?.walletId));
}
const posMethods=Object.freeze({qr:'عرض QR',nfc:'محاكاة NFC',number:'رقم العميل'});
const posFixture=Object.freeze({merchant:'متجر SApay التجريبي',merchantNo:'700001',customerNo:'0900000000'});
// Wallet, POS and reports use the same Sudan UTC+02 demo clock, independent of the device timezone.
function sudanTimestamp(value) {
  const shifted=new Date(new Date(value).getTime()+7_200_000);
  return Number.isFinite(shifted.getTime())?shifted.toISOString():'';
}
function posDay(value) { return sudanTimestamp(value).slice(0,10); }
function posReceiptTime(value) {
  const stamp=sudanTimestamp(value);
  return stamp?stamp.slice(0,10).split('-').reverse().join('/')+' '+stamp.slice(11,16)+' (UTC+02)':'';
}
function normalizeArabicDigits(value) {
  return value.replace(/[٠-٩۰-۹]/g,digit=>String(digit.charCodeAt(0)-(digit<='٩'?0x660:0x6f0)));
}
function normalizePosDigits(value) {return normalizeArabicDigits(value).trim();}
// Normalize only explicitly marked numeric controls before native form validation
// and before any parent input handlers update the preview. Retain all other text.
function normalizeNumericControl(input) {
  if(input?.tagName!=='INPUT'||!input.dataset?.sapayNumeric)return;
  const digits=normalizeArabicDigits(input.value);
  const value=input.dataset.sapayNumeric==='decimal'?digits.replace(/٫/g,'.'):digits;
  if(value===input.value)return;
  const start=input.selectionStart,end=input.selectionEnd;
  input.value=value;
  if(Number.isInteger(start)&&Number.isInteger(end))input.setSelectionRange?.(start,end);
}
for(const type of ['input','change'])document.addEventListener(type,event=>normalizeNumericControl(event.target),true);
document.addEventListener('submit',event=>{
  if(event.target?.tagName==='FORM')event.target.querySelectorAll('input[data-sapay-numeric]').forEach(normalizeNumericControl);
},true);
const settledPosRows=()=>demoPaymentRows('DEMO_POS').flatMap(row=>{
  const m=row.metadata;const amount=row.postings?.find(p=>p.side==='CREDIT')?.amountMinor;
  return Object.hasOwn(posMethods,m.method)&&/^\d+$/.test(amount)?[{
    ref:row.id,method:m.method,total:BigInt(amount),merchant:posFixture.merchant,merchantNo:posFixture.merchantNo,recordedAt:row.createdAt,
  }]:[];
});
function posStatement(from='',to=''){
  const all=settledPosRows();
  const sum=rows=>rows.reduce((total,row)=>total+row.total,0n);
  const rows=all.filter(row=>{const day=posDay(row.recordedAt);return day&&(!from||day>=from)&&(!to||day<=to);});
  return {rows,sales:sum(rows),balance:sum(all)};
}
function getNativeA4Printer() {
  const bridge=window.Capacitor;
  if(!nativeRuntime||bridge?.getPlatform?.()!=='ios')return null;
  const plugin=bridge.Plugins?.SapayPrint;
  return typeof plugin?.printA4==='function'?plugin:null;
}
async function requestNativeA4(paper, button, feedback, current) {
  const printer=getNativeA4Printer();
  if(!printer||button.disabled||!current())return;
  button.disabled=true;
  feedback.textContent='';
  try {
    // Cancellation is not an error or a mutation of the underlying receipt.
    await printer.printA4({document:JSON.stringify(paper)});
  } catch {
    if(current())feedback.textContent='تعذّر فتح طباعة A4 على هذا الجهاز.';
  } finally {
    button.disabled=false;
  }
}
let posWebSheet=null;
function clearPosWebA4() {
  if(!posWebSheet)return;
  document.body.classList.remove('sa-pos-printing');
  posWebSheet.replaceChildren();
}
function printPosWebA4(paper) {
  const content=paper.querySelector('.sa-pos-paper');
  if(!content||!content.innerHTML)return;
  if(!posWebSheet){
    posWebSheet=document.createElement('section');
    posWebSheet.id='sapayPosPrintPage';
    document.body.append(posWebSheet);
    window.addEventListener('afterprint',clearPosWebA4);
  }
  posWebSheet.dir=language()==='ar'?'rtl':'ltr';
  posWebSheet.innerHTML=content.innerHTML;
  document.body.classList.add('sa-pos-printing');
  try {window.print();} catch(error) {clearPosWebA4();throw error;}
}
const printField=(label,value,ltr=false)=>({label:localized(label),value:String(value||localized('غير متوفر')),ltr});

function demoMoney(amount) {
  return '<bdi dir="ltr">'+money(amount)+' SDG</bdi>';
}
function billReceiptMarkup(receipt) {
  return '<dl class="sa-facts sa-receipt-ledger">'+
    (receipt.provider?'<div><dt>الجهة أو الخدمة التجريبية</dt><dd>'+escapeHtml(receipt.provider)+'</dd></div>':'')+
    '<div><dt>المبلغ المخصوم من رصيد المحاكاة</dt><dd>'+demoMoney(receipt.amountMinor)+'</dd></div>'+
    (receipt.phoneSuffix?'<div><dt>رقم الهاتف التجريبي</dt><dd><bdi dir="ltr">•••• '+escapeHtml(receipt.phoneSuffix)+'</bdi></dd></div>':'')+
    '<div><dt>رصيد المحفظة بعد العملية</dt><dd>'+demoMoney(receipt.remainingMinor)+'</dd></div>'+
    '<div><dt>وقت تسجيل العملية</dt><dd>'+dateMarkup(new Date(receipt.createdAt),'receipt')+'</dd></div>'+
    '<div><dt>مرجع العملية</dt><dd><bdi dir="ltr">'+escapeHtml(receipt.journalEntryId)+'</bdi></dd></div></dl>';
}

function paintHistory(root, rows, emptyText) {
  if (!root) return;
  if (!rows.length) {
    const p = document.createElement('p'); p.className='empty'; p.textContent=emptyText; root.replaceChildren(p);
    return;
  }
  root.innerHTML = rows.map(row => {
    // History is for all wallets owned by this session, not just the source wallet.
    const owned=new Set(state.wallets.map(w=>String(w.id).toLowerCase()));
    const owns=id=>typeof id==='string'&&owned.has(id.toLowerCase());
    const from=owns(row.metadata?.fromWalletId),to=owns(row.metadata?.toWalletId);
    const transfer=row.type==='TRANSFER'||row.type==='EXTERNAL_TRANSFER';
    const tone=row.type==='DEMO_CREDIT'?'credit':row.type==='DEMO_BILL'||row.type==='DEMO_POS'?'debit':
      transfer&&from&&!to?'debit':transfer&&!from&&to?'credit':'neutral';
    const credit=tone==='credit';
    const posting = (row.postings || []).find(p => p.side === (tone==='debit'?'DEBIT':'CREDIT')) || (row.postings || [])[0];
    const amount = posting?.amountMinor || '—'; const currency = posting?.currency || '';
    const home = root.id === 'homeHistory';
    const stamp = row.createdAt ? new Date(row.createdAt) : null;
    const date = dateMarkup(stamp,home?'short':'full');
    const label = row.type==='TRANSFER'?(from&&to?'تحويل بين محافظك':credit?'تحويل وارد':tone==='debit'?'تحويل صادر':'تحويل بين محافظ'):
      Object.hasOwn(journalLabels,row.type)?journalLabels[row.type]:'عملية تجريبية';
    const sign=row.status==='POSTED'&&tone!=='neutral'?(credit?'+':'−'):'';
    const icon='<span class="sa-home-history-icon"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">'+
      (tone==='neutral'?'<path d="M4 8h16m-4-4 4 4-4 4M20 16H4m4-4-4 4 4 4"/>':credit ? '<path d="M12 4v14m-5-5 5 5 5-5"/>' : '<path d="m6 18 12-12M8 6h10v10"/>')+'</svg></span>';
    const billProvider=!home&&row.type==='DEMO_BILL'&&typeof row.metadata?.provider==='string' ? row.metadata.provider : '';
    const abbreviateWallet=id=>'<bdi dir="ltr">'+escapeHtml(walletNumber(id))+'</bdi>';
    const m=row.metadata||{};
    const walletDetail=transfer
      ? [from&&abbreviateWallet(m.fromWalletId),to&&abbreviateWallet(m.toWalletId)].filter(Boolean).join(' · ')
      : owns(m.walletId)?abbreviateWallet(m.walletId):'';
    const detail = home ? date : [date,'<span>'+escapeHtml(row.status==='POSTED'?'مكتمل':row.status||'غير متوفر')+'</span>',
      billProvider&&'<span>'+escapeHtml(billProvider)+'</span>',
      walletDetail&&'<span>'+localized('المحفظة')+' '+walletDetail+'</span>',
      ['DEMO_BILL','DEMO_POS'].includes(row.type)&&'<bdi dir="ltr" title="'+escapeHtml(row.id)+'">…'+escapeHtml(String(row.id).slice(-6))+'</bdi>'
    ].filter(Boolean).join(' · ');
    const reopen=!home&&transferReceiptFromRow(row)
      ? '<button class="text-btn" type="button" data-transfer-receipt="'+escapeHtml(row.id)+'">عرض الإيصال</button>'
      : !home&&journalReceiptModel(row)?'<button class="text-btn" type="button" data-journal-receipt="'+escapeHtml(row.id)+'">عرض الإيصال</button>':'';
    return `<div class="history-item"><div class="sa-history-description">${icon}<div><div class="history-title">${label}</div>${detail ? `<div class="history-meta">${detail}</div>` : ''}${reopen}</div></div><div class="history-amount ${tone}"><bdi dir="ltr">${sign}${money(amount)} ${escapeHtml(currency)}</bdi></div></div>`;
  }).join('');
}
function historyWalletIds(row){
  const m=row?.metadata||{};
  return [m.walletId,m.fromWalletId,m.toWalletId].filter(id=>typeof id==='string').map(id=>id.toLowerCase());
}
const normalizeHistorySearch=value=>String(value??'').normalize('NFKC').toLowerCase().replace(/[\u064b-\u065f\u0670]/g,'').replace(/[أإآ]/g,'ا').trim();
function renderHistory() {
  const filterButtons = document.querySelectorAll('[data-history-filter]');
  filterButtons.forEach(button => button.setAttribute('aria-pressed',String(button.dataset.historyFilter===journalFilter)));
  const root=$('history'),more=$('historyMore'),count=$('historyCount'),walletSelect=$('historyWallet');
  if(more)more.hidden=true;
  if(count)count.textContent='';
  if(walletSelect){
    if(journalWallet&&!state.wallets.some(w=>w.id===journalWallet))journalWallet='';
    walletSelect.innerHTML='<option value="">جميع المحافظ</option>'+state.wallets.map(w=>'<option value="'+escapeHtml(w.id)+'" dir="auto">'+escapeHtml(walletDisplayText(w))+'</option>').join('');
    walletSelect.value=journalWallet;
  }
  if(journalPending){root.innerHTML=journalSkeleton();return;}
  if(journalError){paintHistory(root,[],journalError);return;}
  if(!journalRows.length&&journalFilter==='all'&&!journalQuery&&!journalWallet){root.innerHTML=journalEmpty('لا توجد عمليات مسجلة حتى الآن.');return;}
  const allowed={transfer:['TRANSFER','EXTERNAL_TRANSFER'],bill:['DEMO_BILL'],credit:['DEMO_CREDIT'],pos:['DEMO_POS']};
  const query=normalizeHistorySearch(journalQuery);
  const results=journalRows.filter(row=>{
    if(journalFilter!=='all'&&!allowed[journalFilter]?.includes(row.type))return false;
    if(journalWallet&&!historyWalletIds(row).includes(journalWallet.toLowerCase()))return false;
    if(!query)return true;
    const m=row.metadata||{},label=journalLabels[row.type]||'';
    return normalizeHistorySearch([row.id,row.reference,m.provider,typeof m.provider==='string'?localized(m.provider):'',label,localized(label),...historyWalletIds(row),...historyWalletIds(row).flatMap(id=>{const w=ownedWallet(id);return w?[walletNumber(w.id),walletName(w)]:[];})].filter(Boolean).join(' ')).includes(query);
  });
  paintHistory(root,results.slice(0,journalLimit),'لا توجد عمليات مطابقة.');
  if(more)more.hidden=results.length<=journalLimit;
  if(count)count.textContent=localized('النتائج')+': '+Math.min(journalLimit,results.length)+' / '+results.length;
}
// Build receipts only from the authenticated, posted journal. Never invent
// missing balance/metadata or cause another financial request when reopened.
function journalReceiptModel(row){
  if(!state.token||journalPending||journalError||!row||row.status!=='POSTED'||
    !['DEMO_POS','DEMO_BILL','DEMO_CREDIT'].includes(row.type)||typeof row.id!=='string'||!row.id)return null;
  const m=row.metadata||{},wallet=state.wallets.find(w=>w.id===m.walletId);
  if(!wallet||!Array.isArray(row.postings))return null;
  const posting=row.postings.find(p=>p.currency===wallet.currency&&/^[1-9][0-9]*$/.test(p.amountMinor));
  if(!posting)return null;
  const fields=[printField('نوع العملية',localized(journalLabels[row.type])),printField('الحالة',localized('مكتمل')),
    printField('المبلغ',money(posting.amountMinor)+' '+wallet.currency,true),
    printField('المحفظة',walletDisplayText(wallet))];
  if(row.type==='DEMO_BILL'&&typeof m.provider==='string'&&m.provider)fields.push(printField('الجهة أو الخدمة التجريبية',localized(m.provider)));
  if(row.type==='DEMO_POS'){
    fields.push(printField('اسم المحل',localized(posFixture.merchant)));
    if(Object.hasOwn(posMethods,m.method))fields.push(printField('وسيلة التحصيل',localized(posMethods[m.method])));
  }
  if(typeof m.phoneSuffix==='string'&&/^\d{4}$/.test(m.phoneSuffix))fields.push(printField('رقم الهاتف التجريبي','•••• '+m.phoneSuffix,true));
  fields.push(printField('رصيد المحفظة بعد العملية',typeof m.remainingMinor==='string'&&/^\d+$/.test(m.remainingMinor)?money(m.remainingMinor)+' '+wallet.currency:'',true));
  fields.push(printField('وقت تسجيل العملية',posReceiptTime(row.createdAt),true),printField('مرجع العملية',row.id,true));
  return {reference:row.id,fields};
}
let journalReceipt=null;
function showJournalReceipt(model){
  const dialog=$('journalReceiptDialog');if(!model||!dialog||!state.token)return;
  journalReceipt=model;
  const markup='<dl class="sa-facts sa-receipt-ledger">'+model.fields.map(f=>'<div><dt>'+escapeHtml(f.label)+'</dt><dd'+(f.ltr?' dir="ltr"':'')+'>'+escapeHtml(f.value)+'</dd></div>').join('')+'</dl>';
  $('journalReceiptDetails').innerHTML=markup;
  $('journalReceiptPaper').innerHTML='<div class="sa-pos-paper"><img src="/icons/sapay-compact.png" alt="SApay" width="48" height="48"><h3>'+escapeHtml(localized('إيصال عملية تجريبية'))+'</h3>'+markup+'<p>'+escapeHtml(localized('إيصال تجريبي فقط؛ لم تُرسل أموال حقيقية.'))+'</p></div>';
  $('journalReceiptFeedback').textContent='';
  $('journalReceiptPrint').hidden=nativeRuntime?!getNativeA4Printer():typeof window.print!=='function';
  if(!dialog.open)dialog.showModal();
}
function transferReceiptFromRow(row) {
  if(!state.token||row?.type!=='TRANSFER'||row.status!=='POSTED'||typeof row.id!=='string'||!row.id)return null;
  const {fromWalletId:from,toWalletId:to}=row.metadata||{};
  if(typeof from!=='string'||typeof to!=='string'||from===to||!from||!to)return null;
  const wallet=state.wallets.find(w=>w.id===from||w.id===to);
  if(!wallet||!Array.isArray(row.postings))return null;
  const posting=row.postings.find(p=>p?.currency===wallet.currency&&
    (p.side==='DEBIT'||p.side==='CREDIT')&&typeof p.amountMinor==='string'&&/^[1-9][0-9]*$/.test(p.amountMinor));
  if(!posting)return null;
  return {amountMinor:posting.amountMinor,currency:wallet.currency,from,to,reference:row.id};
}
function paintTransferReceiptTime() {
  const posted=receipt&&journalRows.find(row=>row.id===receipt.reference&&transferReceiptFromRow(row));
  const value=typeof posted?.createdAt==='string'?new Date(posted.createdAt):null;
  $('receiptDate').innerHTML=dateMarkup(value,'merchant-receipt')||localized('غير متوفر');
  $('transferPaperDate').textContent=value?posReceiptTime(value)||localized('غير متوفر'):localized('غير متوفر');
}
function openTransferReceipt(model) {
  if(!state.token||!model||typeof model.to!=='string')return;
  receipt={amount:money(model.amountMinor)+' '+model.currency,source:model.from?walletReceiptLabel(model.from):'',
    destination:walletReceiptLabel(model.to),reference:model.reference,sender:receiptSenderName(model)};
  for(const [suffix,field] of [['Amount','amount'],['Source','source'],['Sender','sender'],['Destination','destination'],['Reference','reference']]){
    $('receipt'+suffix).textContent=receipt[field]||localized('غير متوفر');
    $('transferPaper'+suffix).textContent=receipt[field]||localized('غير متوفر');
  }
  $('transferPaper').open=false;
  $('transferPrint').hidden=nativeRuntime?!getNativeA4Printer():typeof window.print!=='function';
  $('transferPrintStatus').textContent='';
  paintTransferReceiptTime();
  $('receiptMessage').textContent='';
  clearReceiptShareFallback();
  if(!$('receiptDialog').open)$('receiptDialog').showModal();
}
function showReceipt(result,destination,source) {
  if(result?.status!=='COMPLETED'||typeof result.journalEntryId!=='string'||!result.journalEntryId)return;
  openTransferReceipt({amountMinor:result.amountMinor,currency:result.currency,from:source,to:destination,reference:result.journalEntryId});
}
$('history').addEventListener('click',event=>{
  if(!state.token)return;
  const generic=event.target.closest?.('[data-journal-receipt]');
  if(generic){showJournalReceipt(journalReceiptModel(journalRows.find(row=>row.id===generic.dataset.journalReceipt)));return;}
  const button=event.target.closest?.('[data-transfer-receipt]');
  if(!button)return;
  const posted=journalRows.find(row=>row.id===button.dataset.transferReceipt);
  openTransferReceipt(transferReceiptFromRow(posted));
});
$('transferPrint').addEventListener('click',()=>{
  const shown=receipt,paper=$('transferPaper'),button=$('transferPrint'),status=$('transferPrintStatus');
  const current=()=>Boolean(state.token&&shown&&receipt===shown&&paper.open&&$('receiptDialog').open);
  if(!current())return;
  if(!nativeRuntime){
    try{printPosWebA4(paper);}catch{status.textContent=localized('تعذّر فتح طباعة A4 على هذا الجهاز.');}
    return;
  }
  void requestNativeA4({title:localized('إيصال تحويل تجريبي'),notice:localized('إيصال تجريبي فقط؛ لم تُرسل أموال حقيقية.'),rtl:language()==='ar',rows:[
    printField('المبلغ',shown.amount,true),printField('من حساب',shown.source,true),printField('محفظة المستلم',shown.destination,true),
    printField('اسم صاحب الحساب المُرسِل',shown.sender),printField('مرجع العملية',shown.reference,true),printField('وقت تسجيل العملية',$('transferPaperDate').textContent)
  ]},button,status,current);
});
document.addEventListener('sapay:language',()=>{if(receipt&&$('receiptDialog').open)paintTransferReceiptTime();});
function clearReceiptShareFallback(){
  $('receiptShareFallback').hidden=true;
  $('receiptShareText').value='';
}
// These close controls are explicit buttons, not form submissions (embedded
// preview restrictions should never prevent a user from closing a dialog).
for(const id of ['walletDialog','actionDialog','receiptDialog']){
  const dialog=$(id),close=dialog.querySelector('.dialog-head .close-btn');
  close.type='button';
  close.addEventListener('click',()=>{if(dialog.open)dialog.close();});
}
$('receiptDialog').addEventListener('close',clearReceiptShareFallback);
$('shareReceiptBtn').addEventListener('click', async () => {
  if (!receipt || !state.token) return;
  const current=receipt,session=state.session;
  const text=['SApay | '+localized('إيصال SApay التجريبي'),localized('المبلغ:')+' '+current.amount,localized('محفظة المستلم:')+' '+current.destination,localized('المرجع:')+' '+current.reference,localized('لا توجد أموال حقيقية.')].join('\n');
  const button=$('shareReceiptBtn'); button.disabled=true;
  clearReceiptShareFallback();
  const active=()=>state.token&&state.session===session&&receipt===current&&$('receiptDialog').open;
  const report=(message)=>{if(active())$('receiptMessage').textContent=localized(message);};
  try {
    if (navigator.share) {
      try{await navigator.share({title:localized('إيصال SApay التجريبي'),text});return;}
      catch(error){if(error.name==='AbortError')return;}
    }
    if(!active())return;
    if(navigator.clipboard?.writeText){
      try{await navigator.clipboard.writeText(text);report('تم نسخ الإيصال.');return;}catch{}
    }
    if(active()){
      $('receiptShareText').value=text;
      $('receiptShareFallback').hidden=false;
      report('المشاركة غير متاحة على هذا الجهاز.');
      $('receiptShareText').focus();$('receiptShareText').select();
    }
  }finally{button.disabled=false;}
});
// Wallet creation currently has no server idempotency contract. Serialize
// the request and reconcile the owned wallet list after an uncertain response;
// do not automatically repeat a POST that might already have created a wallet.
let walletCreateAttempt=null,walletCreateReviewRequired=false;
const walletCreateSubmit=$('walletCreateSubmit');
$('createWalletBtn').addEventListener('click',()=>{
  if(!state.token||walletCreateAttempt)return;
  if(journalPending||journalError){toast('حدّث سجل المعاملات قبل بدء عملية أخرى.','error');return;}
  if($('walletDialog').open)return;
  walletCreateReviewRequired=false;walletCreateSubmit.disabled=false;
  message('walletMessage','');$('walletDialog').showModal();
});
$('walletForm').addEventListener('submit',async event=>{
  event.preventDefault();
  if(!state.token||walletCreateAttempt||walletCreateReviewRequired||journalPending||journalError||!$('walletDialog').open)return;
  const currency=$('currency').value;
  if(!['SDG','USD'].includes(currency)){message('walletMessage','اختر عملة صالحة.');return;}
  const attempt={session:state.session};walletCreateAttempt=attempt;walletCreateSubmit.disabled=true;
  const current=()=>state.token&&state.session===attempt.session&&walletCreateAttempt===attempt;
  message('walletMessage','جارٍ إنشاء محفظة تجريبية…');
  try{
    const created=await api('/demo/wallets',{method:'POST',body:JSON.stringify({currency})});
    if(!current())return;
    if(typeof created?.id!=='string'||!created.id||created.currency!==currency)throw Error('unconfirmed wallet creation');
    const synced=await refreshData();
    if(!current())return;
    if(!synced||!state.wallets.some(w=>w.id===created.id&&w.currency===currency)){
      walletCreateReviewRequired=true;
      message('walletMessage','تعذّر مطابقة المحفظة الجديدة. راجع قائمة المحافظ قبل إنشاء أخرى.');
      return;
    }
    if($('walletDialog').open)$('walletDialog').close();
    toast('تم إنشاء المحفظة.','success');
  }catch(error){
    if(!current())return;
    if(error.status>=400&&error.status<500&&![408,409,429].includes(error.status)){message('walletMessage',error.message);return;}
    walletCreateReviewRequired=true;
    message('walletMessage','لم يتأكد إنشاء المحفظة. جارٍ تحديث القائمة…');
    await refreshData();
    if(current())message('walletMessage','تعذّر تأكيد الطلب. راجع قائمة المحافظ قبل إنشاء أخرى.');
  }finally{
    if(walletCreateAttempt===attempt){walletCreateAttempt=null;walletCreateSubmit.disabled=walletCreateReviewRequired;}
  }
});
$('appView').addEventListener('sapay:logout',()=>{walletCreateAttempt=null;walletCreateReviewRequired=false;walletCreateSubmit.disabled=false;message('walletMessage','');});
const walletChoiceText=w=>walletDisplayText(w)+' · '+money(w.balanceMinor)+' '+w.currency;
function openAction(type, walletId) {
  $('actionForm').reset(); message('actionMessage',''); $('actionType').value = type;
  $('actionDialog').dataset.actionMode=type;
  $('actionTitle').textContent = type === 'credit' ? 'شحن رصيد تجريبي' : 'تحويل إلى';
  $('transferSenderWrap').hidden = type === 'credit';
  $('transferSenderName').disabled = type === 'credit';
  $('destinationWrap').hidden = type === 'credit'; $('creditWrap').hidden = type !== 'credit';
  $('actionHint').textContent = type === 'credit' ? 'هذا الشحن افتراضي لأغراض الاختبار فقط، ولا يمثل إيداعًا ماليًا.' : 'الصق معرّف التحويل الكامل للمستلم. يجب أن تتطابق العملة.';
  $('sourceWallet').innerHTML = state.wallets.map(w => `<option dir="auto" value="${escapeHtml(w.id)}" ${w.id === walletId ? 'selected' : ''}>${escapeHtml(walletChoiceText(w))}</option>`).join('');
  paintTransferReview();
  $('actionDialog').showModal();
}
// Updating the review does not execute a transfer. Its displayed recipient is masked.
function paintTransferReview() {
  const box=$('transferReviewSummary');
  const type=$('actionType').value;
  box.hidden=type!=='transfer';
  if(type!=='transfer')return;
  const source=state.wallets.find(w=>w.id===$('sourceWallet').value);
  const recipient=$('destinationWallet').value.trim().replace(/^ID\s*:\s*/i,'');
  $('transferReviewRecipient').textContent=/^[0-9a-f-]{36}$/i.test(recipient)?walletReceiptLabel(recipient):'—';
  const value=$('actionAmount').value;
  $('transferReviewAmount').textContent=/^[1-9][0-9]*$/.test(value)&&source?money(value)+' '+source.currency:'—';
}
$('actionForm').addEventListener('input',paintTransferReview);
$('actionForm').addEventListener('change',paintTransferReview);
const pendingCredits=new Map();
const pendingTransfers=new Map();
let actionAttempt=null;
$('actionForm').addEventListener('submit', async (event) => {
  event.preventDefault(); if(actionAttempt||$('actionSubmit').disabled||!state.token)return;
  if(journalPending||journalError){message('actionMessage','حدّث سجل المعاملات قبل بدء عملية أخرى.');return;}
  const type = $('actionType').value; const walletId = $('sourceWallet').value; const amount = $('actionAmount').value;
  if (!/^[1-9][0-9]*$/.test(amount)) { message('actionMessage','أدخل مبلغًا صحيحًا أكبر من صفر.'); return; }
  const session=state.session; const attempt={session};actionAttempt=attempt;let confirmation; let confirmedDestination;
  if(!state.wallets.some(w=>w.id===walletId)){actionAttempt=null;message('actionMessage','اختر محفظة مصدر صالحة.');return;}
  const button = $('actionSubmit'); button.disabled = true; message('actionMessage','جارٍ تنفيذ العملية التجريبية…');
  try {
    if (type === 'credit') {
      const signature=walletId+'|'+amount;
      const entered=$('creditReference').value.trim();
      let reference=entered||pendingCredits.get(signature);
      if(!reference){
        if(pendingCredits.size>=40)throw new Error('راجع العمليات المعلّقة قبل بدء عملية جديدة.');
        reference='demo-'+crypto.randomUUID();pendingCredits.set(signature,reference);
      }
      try{
        const result=await api('/demo/wallets/' + encodeURIComponent(walletId) + '/credit', { method:'POST', body:JSON.stringify({ amountMinor:amount, reference }) });
        if(typeof result?.journalEntryId!=='string'||!result.journalEntryId||result.amountMinor!==amount||result.walletId!==walletId)
          throw new Error('تعذّر تأكيد الشحن. أعد المحاولة بنفس البيانات.');
        if(state.session!==session)return;
        if(pendingCredits.get(signature)===reference)pendingCredits.delete(signature);
      }catch(error){
        if(state.session===session&&error.status>=400&&error.status<500&&![408,409,429].includes(error.status)&&pendingCredits.get(signature)===reference)pendingCredits.delete(signature);
        throw error;
      }
    } else {
      const destination = $('destinationWallet').value.trim().replace(/^ID\s*:\s*/i, '').trim();
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      if (!destination) throw new Error('أدخل معرّف محفظة المستلم.');
      if (!uuidPattern.test(destination)) throw new Error('معرّف المحفظة غير صحيح. الصق المعرّف كاملًا أو السطر الذي يبدأ بـ ID:.');
      const sender=$('transferSenderName').value.trim();
      if(sender&&!validDemoName(sender))throw new Error('أدخل اسمًا تجريبيًا صالحًا من ٦٤ حرفًا أو أقل.');
      const source = state.wallets.find(w => w.id === walletId);
      if (!source) throw new Error('اختر محفظة مصدر صالحة.');
      if (destination.toLowerCase() === walletId.toLowerCase()) throw new Error('اختر محفظة مستلم مختلفة.');
      const signature = [walletId, destination.toLowerCase(), amount, source.currency].join('|');
      let key=pendingTransfers.get(signature);
      if(!key){
        if(BigInt(amount)>BigInt(source.balanceMinor||'0'))throw new Error('الرصيد التجريبي غير كافٍ.');
        if(pendingTransfers.size>=40)throw new Error('راجع العمليات المعلّقة قبل بدء عملية جديدة.');
        key=crypto.randomUUID();pendingTransfers.set(signature,key);
      }
      confirmation=await api('/transfers', { method:'POST', headers:{'Idempotency-Key':key}, body:JSON.stringify({ fromWalletId:walletId, toWalletId:destination, amountMinor:amount, currency:source.currency }) });
      if(state.session!==session)return;
      if(confirmation?.status!=='COMPLETED'||typeof confirmation.journalEntryId!=='string'||!confirmation.journalEntryId||
        confirmation.amountMinor!==amount||confirmation.currency!==source.currency||
        confirmation.fromWalletId!==walletId||String(confirmation.toWalletId).toLowerCase()!==destination.toLowerCase())
        throw new Error('تعذّر تأكيد التحويل. أعد المحاولة بنفس البيانات.');
      pendingTransfers.delete(signature);
      confirmedDestination=destination;
      rememberTransferSender(confirmation,walletId,destination,sender);
      $('transferSenderName').value='';
      rememberRecipient(confirmation, destination);
    }
    if (state.session!==session) return;
    $('actionDialog').close();
    if (confirmation) showReceipt(confirmation, confirmedDestination,walletId);
    const synced=await refreshData(confirmation?.journalEntryId);
    if(state.session===session&&state.token)toast(synced?(type==='credit'?'تم شحن الرصيد التجريبي.':'تم التحويل التجريبي.'):'تم تسجيل العملية؛ تعذرت مطابقة السجل. حدّث سجل المعاملات قبل بدء عملية أخرى.',synced?'success':'error');
  } catch (error) { if(state.session===session&&state.token){message('actionMessage', error.message);toast(error.message,'error');} }
  finally { if(actionAttempt===attempt){actionAttempt=null;button.disabled=false;} }
});
$('refreshBtn').addEventListener('click', refreshData);
// Retain each uncertain request key for this authenticated session, even
// when another amount is attempted before the original is retried.
$('appView').addEventListener('sapay:logout',()=>{pendingTransfers.clear();pendingCredits.clear();actionAttempt=null;$('actionSubmit').disabled=false;});
if (state.token) {
  const resumedToken=state.token,resumedSession=state.session;
  api('/demo/wallets').then(async () => { if(state.token!==resumedToken||state.session!==resumedSession)return;state.user=readSessionProfile(resumedToken)||{email:'حسابك'};await showDashboard(); }).catch(() => {if(state.token===resumedToken&&state.session===resumedSession)logout(false);});
}

/* Handoff matches the iPhone appearance without changing account preferences. */
(function applyAppearance() {
  const preference = window.matchMedia?.('(prefers-color-scheme: dark)');
  const apply = () => {
    const dark = true; // owner-approved dark cyan reference
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    if ($('settingsAppearance')) $('settingsAppearance').textContent=dark?'داكن':'فاتح';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#04101F' : '#FFFFFF');
  };
  apply();
  preference?.addEventListener?.('change', apply);
})();

/* SApay multi-page experience: build page shell around existing live wallet modules */
(function installMultiPageExperience(){
  const root=$('appView');
  if(!root || root.dataset.multiPageReady==='1') return;
  root.dataset.multiPageReady='1';
  root.dataset.currentPage='home';
  const notice=root.querySelector('.notice');
  const balance=root.querySelector('.balance-card');
  const walletHeading=root.querySelector('#createWalletBtn')?.closest('.section-heading');
  const wallets=$('wallets');
  const historyHeading=root.querySelector('#refreshBtn')?.closest('.section-heading');
  const history=$('history');
  const footer=root.querySelector('.footer-note');
  const nav=document.createElement('nav');
  nav.className='app-nav'; nav.setAttribute('aria-label','التنقل الرئيسي');
  const orderedScreens=[
    ['home','الرئيسية'],['cards','البطاقات'],['history','العمليات'],
    ['notifications','الإشعارات'],['services','دفع الفواتير'],['account','حسابي'],
    ['transfers','التحويل'],['receipt','تم التحويل'],['government','الخدمات الحكومية'],
    ['profile-stats','الملف والإحصاءات'],['transfer-review','التحويل إلى'],['market','ملخص السوق'],
    ['settings','الإعدادات'],['offers','العروض المميزة'],['support','الدعم والمساعدة'],
    ['monthly-stats','الإحصاءات الشهرية'],['customer-card','بطاقة العميل'],['auth','تسجيل الدخول'],
    ['digital-id','الهوية الرقمية'],['statistics','الإحصاءات']
  ];
  const modalScreens={receipt:'receiptDialog','transfer-review':'actionDialog',auth:'authView'};
  const numbers=Object.fromEntries(orderedScreens.map(([key],index)=>[key,String(index+1).padStart(2,'0')]));
  Object.entries(modalScreens).forEach(([key,id])=>{$(id).dataset.handoffScreen=numbers[key];});
  const definitions=[...orderedScreens.filter(([key])=>!Object.hasOwn(modalScreens,key)),['wallets','محافظي'],['wallet-statement','كشف حساب المحفظة'],['receive','استقبال تجريبي'],['bill-detail','محاكاة الفاتورة'],['government-detail','محاكاة الخدمة'],['merchant-sale','نقطة البيع التجريبية'],['merchant-statement','كشف حساب التاجر'],['merchant-profile','ملف التاجر التجريبي'],['edit-profile','تعديل الملف الشخصي'],['bank-accounts','إدارة الحسابات المصرفية'],['beneficiaries','إدارة المستفيدين'],['bank-request','طلب حساب بنكي'],['electric-meters','عدادات الكهرباء'],['locations','محدد المواقع'],['exchange-rates','أسعار صرف العملات'],['demo-terms','الشروط والأحكام'],['about','نبذة عن SApay'],['advanced-services','خدمات متقدمة'],['payment-request','طلب الأموال'],['cash-preview','السحب بدون بطاقة'],['saved-billers','الفواتير المفضلة'],['scheduled-payments','جدولة المدفوعات'],['spending-analysis','تحليل الإنفاق والميزانية'],['card-controls','التحكم بالبطاقات'],['service-requests','الاعتراضات والطلبات']];
  const navPaths = {
    home: '<path d="m3 10 9-7 9 7v10H3zM9 20v-6h6v6"/>',
    history: '<path d="M6 6h12M6 12h12M6 18h8"/>',
    cards: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18"/>',
    account: '<circle cx="12" cy="8" r="3.5"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/>'
  };
  const fillNav=(target,selectHome=false)=>{
  for (const key of ['home','cards','history','account']) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = key === 'brand' ? 'nav-item sa-nav-brand' : 'nav-item';
    button.dataset.page = key === 'brand' ? 'home' : key;
    if (key === 'brand') {
      button.setAttribute('aria-label', 'SApay، العودة إلى الرئيسية');
      button.innerHTML = '<span class="sa-logo sa-logo--navigation"><img src="/icons/sapay-compact.png" width="48" height="48" alt=""></span>';
    } else {
      button.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">'+navPaths[key]+'</svg>'+definitions.find(([name])=>name===key)[1];
    }
    if (key === 'home' && selectHome) { button.classList.add('active'); button.setAttribute('aria-current','page'); }
    target.append(button);
  }
  };
  fillNav(nav,true);
  notice?.after(nav);
  const makePage=(key)=>{const section=document.createElement('section');section.className='page-view'+(key==='home'?' active':'');section.dataset.view=key;if(numbers[key]) section.dataset.handoffScreen=numbers[key];return section;};
  const pages={}; definitions.forEach(([key])=>pages[key]=makePage(key));
  for (const node of [root.querySelector('.welcome-row'), balance]) if(node) pages.home.append(node);
  const screenTitle=(title,back)=>'<header class="sa-ref-head">'+
    '<button type="button" data-go="'+back+'" aria-label="رجوع"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg></button>'+
    '<span class="sa-ref-heading"><span class="sa-logo"><img src="/icons/sapay-compact.png" width="32" height="32" alt=""></span><h2 tabindex="-1">'+title+'</h2></span><span></span></header>';
  const toggleBalanceVisibility=()=>{
    const button=$('toggleBalance');
    const hide=button.getAttribute('aria-pressed')!=='true';
    button.setAttribute('aria-pressed',String(hide));
    button.setAttribute('aria-label',hide?'إظهار الرصيد':'إخفاء الرصيد');
    $('totalBalance').hidden=hide;
    $('maskedBalance').hidden=!hide;
    root.dispatchEvent(new Event('sapay:data'));
  };
  pages.home.querySelector('#toggleBalance')?.addEventListener('click',toggleBalanceVisibility);
  // Deliberately invalid, non-issued preview credentials; never sourced from a customer or card API.
  const demoCardFields={
    visa:{holder:'AHMED MOHAMED',last4:'4587',number:'0000 0000 0000 4587',security:'000',expiry:'12/29'},
    mastercard:{holder:'AHMED MOHAMED',last4:'7788',number:'0000 0000 0000 7788',security:'000',expiry:'09/29'}
  };
  const demoMaskedNumber=key=>'•••• •••• •••• '+demoCardFields[key].last4;
  const cardArt=document.createElement('div');
  cardArt.className='cyan-card-art';
  cardArt.innerHTML='<span class="cyan-card-chip" aria-hidden="true"><svg viewBox="0 0 44 32" fill="none" stroke="currentColor" stroke-width="1"><rect x="1" y="1" width="42" height="30" rx="5"/><path d="M13 1v9l4 5-4 7v9M31 1v9l-4 5 4 7v9M1 10h12M31 10h12M1 22h12M31 22h12M17 15h10"/></svg></span><span class="cyan-card-identity"><bdi class="cyan-card-holder" dir="ltr">'+demoCardFields.visa.holder+'</bdi><span class="cyan-masked" dir="ltr">'+demoMaskedNumber('visa')+'</span></span><span class="cyan-card-demo">VISA</span>';
  balance.append(cardArt);
  const contactless=document.createElement('span');contactless.className='cyan-contactless';contactless.setAttribute('aria-hidden','true');contactless.innerHTML='<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="2.2"><path d="M10 11a7 7 0 0 1 0 10M16 7a13 13 0 0 1 0 18M22 3a19 19 0 0 1 0 26"/></svg>';
  balance.append(contactless);
  const cyanChart=document.createElement('section');
  cyanChart.className='cyan-chart';
  cyanChart.innerHTML='<header><h2>نظرة على الرصيد</h2><select id="cyanPeriod" class="cyan-live" aria-label="فترة المخطط"><option value="8">آخر 8 عمليات</option><option value="4">آخر 4 عمليات</option></select></header><div id="cyanPlot" role="img" aria-label="مخطط رصيد المحاكاة"></div><div id="cyanChartCaption" class="cyan-chart-caption" aria-live="polite"></div>';
  const quick=document.createElement('section');
  quick.className='sa-home-quick';
  const quickItems=[
    ['transfers','إرسال','M4 12h15m-6-6 6 6-6 6'],
    ['receive','استقبال','M20 12H5m6-6-6 6 6 6'],
    ['transfers','البنك','M3 9h18L12 3 3 9ZM5 11v7m7-7v7m7-7v7M3 21h18'],
    ['account','المزيد','M5 12h1m6 0h1m6 0h1']
  ];
  quick.innerHTML='<h2 class="sa-title">تحويل سريع</h2><div class="cyan-quick-grid">'+quickItems.map(([route,label,path],i)=>'<button type="button" data-go="'+route+'" '+(i===2?'data-cyan-bank':'')+'><span class="cyan-quick-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+path+'"/></svg></span><span>'+label+'</span></button>').join('')+'</div>';
  const recipients=document.createElement('div');
  recipients.className='sa-home-recipients';
  recipients.hidden=true;
  quick.append(recipients);
  const latest=document.createElement('section');
  latest.className='sa-recent';
  latest.innerHTML='<div class="sa-home-section-title"><h2 class="sa-title">أحدث المعاملات</h2><button class="text-btn" type="button" data-go="history">عرض الكل</button></div>'+
    '<div id="homeHistory" class="panel history-list" aria-live="polite"><p class="muted">جارٍ تحميل السجل…</p></div>';
  const walletStart=document.createElement('button');
  walletStart.id='homeWalletStart';walletStart.type='button';walletStart.className='text-btn sa-home-wallet-start';
  walletStart.dataset.go='wallets';walletStart.hidden=true;walletStart.textContent='＋ إنشاء محفظة';
  balance.append(walletStart);
  pages.home.append(cyanChart,quick,latest);
  if(notice) pages.home.append(notice);
  if(footer) pages.home.append(footer);
  pages.wallets.innerHTML=screenTitle('محافظك','home');
  if(walletHeading) {
    walletHeading.classList.add('cyan-wallet-tools');
    walletHeading.querySelector('div')?.remove?.();
    pages.wallets.append(walletHeading);
  }
  if(wallets) pages.wallets.append(wallets);
  pages.wallets.insertAdjacentHTML('beforeend','<button type="button" class="outline-btn full" data-go="wallet-statement">كشف حساب المحفظة</button>');
  // Account statement shows movements per selected wallet. An internal
  // transfer is negative for its sender and positive for its recipient.
  pages['wallet-statement'].innerHTML=screenTitle('كشف حساب المحفظة','wallets')+
    '<section class="panel sa-pos-section"><form id="walletStatementForm" class="sa-statement-form">'+
    '<label for="statementWallet">اختر المحفظة</label><select id="statementWallet" required></select>'+
    '<div class="sa-statement-dates"><div><label for="walletStatementFrom">من تاريخ</label><input id="walletStatementFrom" type="date"></div><div><label for="walletStatementTo">إلى تاريخ</label><input id="walletStatementTo" type="date"></div></div>'+
    '<button type="submit" class="primary full">عرض الكشف</button><p id="walletStatementError" class="sa-detail" role="alert"></p></form>'+
    '<p class="sa-detail">كشف تجريبي. الرصيد الحالي من الخادم، وصافي الحركة للفترة المحددة فقط.</p>'+
    '<dl class="sa-statement-totals"><div><dt>الرصيد الحالي</dt><dd id="walletStatementCurrent">—</dd></div><div><dt>إجمالي الوارد للفترة</dt><dd id="walletStatementCredit">—</dd></div><div><dt>إجمالي الصادر للفترة</dt><dd id="walletStatementDebit">—</dd></div><div><dt>صافي الحركة للفترة</dt><dd id="walletStatementNet">—</dd></div></dl>'+
    '<p id="walletStatementCount" class="sa-detail" role="status"></p><div id="walletStatementRows" aria-live="polite"></div>'+
    '<div id="walletStatementPaper" hidden></div><button type="button" id="walletStatementPrint" class="outline-btn full" disabled>طباعة ملخص الكشف A4</button><p id="walletStatementPrintFeedback" class="sa-detail" role="status"></p></section>';
  const wsGet=id=>pages['wallet-statement'].querySelector('#'+id);
  const wsWallet=wsGet('statementWallet'),wsFrom=wsGet('walletStatementFrom'),wsTo=wsGet('walletStatementTo');
  const wsPrint=wsGet('walletStatementPrint');
  let wsPeriod={from:'',to:''},wsModel=null;
  function walletMovement(row,wallet){
    if(row?.status!=='POSTED'||!Array.isArray(row.postings)||!Number.isFinite(Date.parse(row.createdAt)))return null;
    const m=row.metadata||{},id=wallet.id;
    let sign;
    if(row.type==='DEMO_CREDIT'&&m.walletId===id)sign=1n;
    else if(['DEMO_BILL','DEMO_POS'].includes(row.type)&&m.walletId===id)sign=-1n;
    else if(['TRANSFER','EXTERNAL_TRANSFER'].includes(row.type)){
      const from=m.fromWalletId===id,to=m.toWalletId===id;
      if(from===to)return null;
      sign=from?-1n:1n;
    }else return null;
    const posting=row.postings?.find(p=>p.currency===wallet.currency&&/^[1-9][0-9]*$/.test(p.amountMinor));
    if(!posting)return null;
    return sign*BigInt(posting.amountMinor);
  }
  function clearWalletStatement(){
    wsModel=null;wsPrint.disabled=true;
    for(const id of ['walletStatementCurrent','walletStatementCredit','walletStatementDebit','walletStatementNet'])wsGet(id).textContent='—';
    for(const id of ['walletStatementCount','walletStatementRows','walletStatementPaper','walletStatementPrintFeedback'])wsGet(id).replaceChildren();
  }
  function renderWalletStatement(){
    const previous=wsWallet.value||wsWallet.dataset.selectedWallet;clearWalletStatement();
    if(!state.token||journalPending||journalError){
      if(state.token&&previous)wsWallet.dataset.selectedWallet=previous;
      else if(!state.token)delete wsWallet.dataset.selectedWallet;
      wsWallet.replaceChildren();wsWallet.disabled=true;return;
    }
    wsWallet.innerHTML=state.wallets.map(w=>'<option value="'+escapeHtml(w.id)+'" dir="auto">'+escapeHtml(walletDisplayText(w))+'</option>').join('');
    wsWallet.disabled=!state.wallets.length;
    wsWallet.value=state.wallets.some(w=>w.id===previous)?previous:(state.wallets[0]?.id||'');
    wsWallet.dataset.selectedWallet=wsWallet.value;
    const wallet=state.wallets.find(w=>w.id===wsWallet.value);
    if(!wallet){wsGet('walletStatementCount').textContent='لا توجد محافظ حتى الآن.';return;}
    const {from,to}=wsPeriod,raw=journalRows.filter(r=>historyWalletIds(r).includes(wallet.id.toLowerCase())&&r.status==='POSTED'&&
      (!from||posDay(r.createdAt)>=from)&&(!to||posDay(r.createdAt)<=to));
    const movements=raw.flatMap(r=>{const delta=walletMovement(r,wallet);return delta===null?[]:[{row:r,delta}];});
    const credited=movements.reduce((sum,x)=>sum+(x.delta>0n?x.delta:0n),0n),
      debited=movements.reduce((sum,x)=>sum+(x.delta<0n?-x.delta:0n),0n);
    const net=credited-debited,fmt=v=>(v<0n?'−'+money(-v):money(v))+' '+wallet.currency;
    wsGet('walletStatementCurrent').innerHTML='<bdi dir="ltr">'+fmt(BigInt(wallet.balanceMinor))+'</bdi>';
    wsGet('walletStatementCredit').innerHTML='<bdi dir="ltr">'+fmt(credited)+'</bdi>';
    wsGet('walletStatementDebit').innerHTML='<bdi dir="ltr">'+fmt(debited)+'</bdi>';
    wsGet('walletStatementNet').innerHTML='<bdi dir="ltr">'+fmt(net)+'</bdi>';
    const partial=raw.length!==movements.length;
    wsGet('walletStatementCount').textContent=localized('العمليات المصنّفة')+': '+movements.length+(partial?' · '+localized('توجد عمليات غير مكتملة التفاصيل، والمجاميع جزئية.'): '');
    wsGet('walletStatementRows').innerHTML=movements.length?movements.map(({row,delta})=>'<article class="sa-card sa-wallet-statement-row"><strong>'+escapeHtml(localized(journalLabels[row.type]||'عملية تجريبية'))+'</strong><bdi dir="ltr" class="history-amount '+(delta<0n?'debit':'credit')+'">'+(delta>0n?'+':'')+escapeHtml(fmt(delta))+'</bdi><time dir="ltr">'+escapeHtml(posReceiptTime(row.createdAt))+'</time><bdi dir="ltr" class="sa-statement-ref">'+escapeHtml(row.id)+'</bdi></article>').join(''):'<p class="empty">لا توجد عمليات في الفترة المحددة.</p>';
    if(partial)return;
    const period=(from||'—')+' / '+(to||'—');
    const fields=[printField('المحفظة',walletDisplayText(wallet)),printField('الفترة',period,true),printField('العمليات المصنّفة',movements.length.toString(),true),printField('الرصيد الحالي',fmt(BigInt(wallet.balanceMinor)),true),printField('إجمالي الوارد للفترة',fmt(credited),true),printField('إجمالي الصادر للفترة',fmt(debited),true),printField('صافي الحركة للفترة',fmt(net),true)];
    wsModel={fields,session:state.session,walletId:wallet.id};
    wsGet('walletStatementPaper').innerHTML='<div class="sa-pos-paper"><img src="/icons/sapay-compact.png" alt="SApay" width="48" height="48"><h3>'+escapeHtml(localized('كشف ملخص المحفظة التجريبي'))+'</h3><dl class="sa-facts">'+fields.map(f=>'<div><dt>'+escapeHtml(f.label)+'</dt><dd dir="ltr">'+escapeHtml(f.value)+'</dd></div>').join('')+'</dl><p>'+escapeHtml(localized('كشف محاكاة فقط، وليس كشف حساب مصرفيًا رسميًا.'))+'</p></div>';
    wsPrint.disabled=false;
  }
  wsWallet.addEventListener('change',()=>{wsWallet.dataset.selectedWallet=wsWallet.value;renderWalletStatement();});
  wsGet('walletStatementForm').addEventListener('submit',e=>{e.preventDefault();
    const from=wsFrom.value,to=wsTo.value;
    if(from&&to&&from>to){wsGet('walletStatementError').textContent=localized('تاريخ البداية يجب ألا يتجاوز تاريخ النهاية.');return;}
    wsGet('walletStatementError').textContent='';wsPeriod={from,to};renderWalletStatement();
  });
  wsPrint.addEventListener('click',()=>{const model=wsModel,current=()=>Boolean(model&&wsModel===model&&state.token&&state.session===model.session&&root.dataset.currentPage==='wallet-statement');if(!current())return;
    if(nativeRuntime)void requestNativeA4({title:localized('كشف ملخص المحفظة التجريبي'),notice:localized('كشف محاكاة فقط، وليس كشف حساب مصرفيًا رسميًا.'),rtl:language()==='ar',rows:model.fields},wsPrint,wsGet('walletStatementPrintFeedback'),current);
    else try{printPosWebA4(wsGet('walletStatementPaper'));}catch{wsGet('walletStatementPrintFeedback').textContent=localized('تعذّر فتح طباعة A4 على هذا الجهاز.');}
  });
  root.addEventListener('sapay:data',()=>{if(root.dataset.currentPage==='wallet-statement')renderWalletStatement();});
  root.addEventListener('sapay:logout',()=>{clearWalletStatement();wsWallet.replaceChildren();delete wsWallet.dataset.selectedWallet;wsWallet.disabled=true;wsFrom.value='';wsTo.value='';wsGet('walletStatementError').textContent='';wsPeriod={from:'',to:''};});
  // Receive uses the actual own-wallet address, never an invented account
  // number or a real payment request. This QR only identifies the demo wallet.
  pages.receive.innerHTML=screenTitle('استقبال تجريبي','home')+
    '<section class="sa-card sa-receive-card"><h3 class="sa-title">استقبال إلى محفظتك</h3><p class="sa-detail">شارك رمز QR أو معرّف التحويل.</p>'+
    '<label for="receiveWallet">اختر محفظة الاستقبال</label><select id="receiveWallet"></select>'+
    '<div id="receiveQr" class="sa-pos-qr" role="img" aria-label="رمز تعريف المحفظة التجريبي" hidden></div>'+
    '<div class="sa-receive-address"><span id="receiveWalletName">المحفظة</span><span>رقم المحفظة (للعرض)</span><bdi id="receiveWalletId" dir="ltr">—</bdi><details id="receiveFullDetails" hidden><summary>معرّف التحويل الكامل</summary><bdi id="receiveFullId" dir="ltr" data-i18n-raw></bdi></details></div>'+
    '<button type="button" id="receiveCopy" class="primary full" disabled>نسخ معرّف التحويل</button><p id="receiveMessage" class="sa-detail" role="status"></p>'+
    '<button type="button" id="receiveCreate" class="outline-btn full" data-go="wallets" hidden>إدارة المحافظ</button></section>';
  const receiveGet=id=>pages.receive.querySelector('#'+id);
  const receiveWallet=receiveGet('receiveWallet'),receiveId=receiveGet('receiveWalletId'),receiveQr=receiveGet('receiveQr'),receiveCopy=receiveGet('receiveCopy'),receiveMessage=receiveGet('receiveMessage'),receiveCreate=receiveGet('receiveCreate');
  const ownReceiveWallets=()=>state.wallets.filter(w=>w.status==='ACTIVE'&&typeof w.id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(w.id));
  const clearReceive=()=>{receiveQr.replaceChildren();receiveQr.hidden=true;receiveId.textContent='—';receiveGet('receiveWalletName').textContent=localized('المحفظة');receiveGet('receiveFullDetails').open=false;receiveGet('receiveFullDetails').hidden=true;receiveGet('receiveFullId').textContent='';receiveCopy.disabled=true;receiveMessage.textContent='';};
  function paintReceiveSelection(){
    clearReceive();
    if(!state.token||journalPending||journalError)return;
    const wallet=ownReceiveWallets().find(w=>w.id===receiveWallet.value);
    if(!wallet){receiveMessage.textContent='اختر محفظة استقبال صالحة.';return;}
    receiveId.textContent=walletNumber(wallet.id);receiveGet('receiveWalletName').textContent=walletName(wallet);receiveGet('receiveFullId').textContent=wallet.id;receiveGet('receiveFullDetails').hidden=false;receiveCopy.disabled=false;
    if(typeof window.qrcode==='function'){
      try{
        const code=window.qrcode(0,'M');
        code.addData('SAPAY-DEMO-WALLET:'+wallet.id+':'+wallet.currency);
        code.make();
        receiveQr.innerHTML=code.createSvgTag({cellSize:1,margin:4,scalable:true,title:'رمز تعريف المحفظة التجريبي'});
        receiveQr.hidden=false;
      }catch{receiveMessage.textContent='رمز QR غير متاح. يمكنك نسخ المعرّف.';}
    }
  }
  function renderReceive(){
    const previous=receiveWallet.value;clearReceive();
    if(!state.token||journalPending||journalError){receiveWallet.replaceChildren();receiveWallet.disabled=true;receiveCreate.hidden=true;return;}
    const wallets=ownReceiveWallets();
    receiveWallet.innerHTML=wallets.map(w=>'<option value="'+escapeHtml(w.id)+'" dir="auto">'+escapeHtml(walletDisplayText(w))+'</option>').join('');
    receiveWallet.disabled=!wallets.length;receiveCreate.hidden=wallets.length>0;
    if(!wallets.length){receiveMessage.textContent='أنشئ محفظة نشطة للاستقبال التجريبي.';return;}
    receiveWallet.value=wallets.some(w=>w.id===previous)?previous:wallets[0].id;
    paintReceiveSelection();
  }
  receiveWallet.addEventListener('change',paintReceiveSelection);
  receiveCopy.addEventListener('click',async()=>{const wallet=ownReceiveWallets().find(w=>w.id===receiveWallet.value);if(!state.token||journalPending||journalError||!wallet||receiveCopy.disabled)return;const session=state.session;
    try{await navigator.clipboard.writeText(wallet.id);if(state.session===session)receiveMessage.textContent=localized('تم نسخ معرّف المحفظة.');}
    catch{if(state.session===session){receiveGet('receiveFullDetails').open=true;receiveMessage.textContent=localized('تعذّر النسخ. يمكنك تحديد المعرّف ونسخه.');}}
  });
  root.addEventListener('sapay:data',()=>{if(root.dataset.currentPage==='receive')renderReceive();});
  root.addEventListener('sapay:logout',()=>{clearReceive();receiveWallet.replaceChildren();receiveWallet.disabled=true;receiveCreate.hidden=true;});
  pages.history.innerHTML=screenTitle('سجل المعاملات','home');
  const refresh=historyHeading?.querySelector('#refreshBtn');
  const filters=document.createElement('div'); filters.className='sa-history-filters';
  filters.setAttribute('role','group'); filters.setAttribute('aria-label','تصفية سجل العمليات');
  for (const [key,label] of [['all','الكل'],['transfer','تحويل'],['bill','فواتير'],['credit','شحن'],['pos','بيع']]) {
    const button=document.createElement('button'); button.type='button';
    button.dataset.historyFilter=key; button.textContent=label;
    button.setAttribute('aria-pressed',String(key==='all'));
    button.addEventListener('click',()=>{journalFilter=key;journalLimit=20;renderHistory();});
    filters.append(button);
  }
  if(refresh){
    refresh.className='outline-btn cyan-history-refresh';refresh.setAttribute('aria-label','تحديث سجل المعاملات');refresh.title='تحديث سجل المعاملات';
    refresh.innerHTML='<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2 6m2-6V4m0 7h-7"/></svg>';
    filters.append(refresh);
  }
  if(historyHeading)historyHeading.remove?.();
  const tools=document.createElement('div');tools.className='sa-history-tools';
  tools.innerHTML='<label for="historySearch">البحث في المعاملات</label><input id="historySearch" type="search" placeholder="الجهة أو مرجع العملية" autocomplete="off"><label for="historyWallet">تصفية حسب المحفظة</label><select id="historyWallet"><option value="">جميع المحافظ</option></select><p id="historyCount" class="sa-detail" role="status"></p>';
  tools.querySelector('#historySearch').addEventListener('input',e=>{journalQuery=e.target.value;journalLimit=20;renderHistory();});
  tools.querySelector('#historyWallet').addEventListener('change',e=>{journalWallet=e.target.value;journalLimit=20;renderHistory();});
  pages.history.append(tools,filters);
  if(history) pages.history.append(history);
  const more=document.createElement('button');more.id='historyMore';more.type='button';more.className='outline-btn full';more.hidden=true;more.textContent='عرض المزيد من العمليات';
  more.addEventListener('click',()=>{journalLimit+=20;renderHistory()});pages.history.append(more);
  const journalDialog=document.createElement('dialog');journalDialog.id='journalReceiptDialog';journalDialog.className='dialog sa-receipt';journalDialog.setAttribute('aria-labelledby','journalReceiptTitle');
  journalDialog.innerHTML='<header class="dialog-head sa-dialog-header"><span class="sa-logo"><img src="/icons/sapay-compact.png" width="32" height="32" alt="SApay"></span><h3 id="journalReceiptTitle">إيصال عملية تجريبية</h3><button id="journalReceiptClose" type="button" class="close-btn" aria-label="إغلاق">×</button></header><p class="sa-detail">إيصال تجريبي فقط؛ لم تُرسل أموال حقيقية.</p><div id="journalReceiptDetails"></div><div id="journalReceiptPaper" hidden></div><button id="journalReceiptCopy" type="button" class="outline-btn full">نسخ مرجع العملية</button><button id="journalReceiptPrint" type="button" class="outline-btn full">طباعة A4</button><p id="journalReceiptFeedback" role="status"></p>';
  document.body.append(journalDialog);
  const jget=id=>journalDialog.querySelector('#'+id);
  jget('journalReceiptClose').addEventListener('click',()=>journalDialog.close());
  journalDialog.addEventListener('close',()=>{journalReceipt=null;clearPosWebA4();jget('journalReceiptDetails').replaceChildren();jget('journalReceiptPaper').replaceChildren();jget('journalReceiptFeedback').textContent='';});
  jget('journalReceiptCopy').addEventListener('click',async()=>{const shown=journalReceipt;if(!shown||!state.token||!journalDialog.open)return;try{await navigator.clipboard.writeText(shown.reference);if(journalReceipt===shown)jget('journalReceiptFeedback').textContent=localized('تم نسخ مرجع العملية.');}catch{if(journalReceipt===shown)jget('journalReceiptFeedback').textContent=localized('تعذّر النسخ. يمكنك تحديد المرجع الكامل ونسخه.');}});
  jget('journalReceiptPrint').addEventListener('click',()=>{const shown=journalReceipt,current=()=>Boolean(shown&&journalReceipt===shown&&state.token&&journalDialog.open);if(!current())return;
    if(nativeRuntime)void requestNativeA4({title:localized('إيصال عملية تجريبية'),notice:localized('إيصال تجريبي فقط؛ لم تُرسل أموال حقيقية.'),rtl:language()==='ar',rows:shown.fields},jget('journalReceiptPrint'),jget('journalReceiptFeedback'),current);
    else try{printPosWebA4(jget('journalReceiptPaper'));}catch{jget('journalReceiptFeedback').textContent=localized('تعذّر فتح طباعة A4 على هذا الجهاز.');}
  });
  const intro=(eyebrow,title,description)=>'<div class="page-intro"><div class="eyebrow">'+eyebrow+'</div><h2>'+title+'</h2><p>'+description+'</p></div>';
  // Card controls are a browser-session-only UI simulation; no card API or financial operations.
  const demoCardKey='sapay_demo_card_ui_v1';
  const demoCardDesigns={cyan:'أزرق سماوي',onyx:'أسود ذهبي',emerald:'أخضر زمردي',violet:'بنفسجي',silver:'فضي بلاتيني'};
  const defaultCardDesigns=()=>({visa:'cyan',mastercard:'onyx'});
  let demoCardState={visa:false,mastercard:false,events:[],designs:defaultCardDesigns()};
  try {
    const saved=JSON.parse(sessionStorage.getItem(demoCardKey)||'null');
    if(saved && typeof saved==='object'){
      demoCardState.visa=saved.visa===true;
      demoCardState.mastercard=saved.mastercard===true;
      for(const key of ['visa','mastercard']){
        if(Object.hasOwn(demoCardDesigns,saved.designs?.[key]))demoCardState.designs[key]=saved.designs[key];
      }
      demoCardState.events=Array.isArray(saved.events)?saved.events.filter(e=>e&&['visa','mastercard'].includes(e.card)&&['freeze','unfreeze'].includes(e.action)&&typeof e.time==='string').slice(0,12):[];
    }
  } catch { /* Ignore malformed browser-session state. */ }
  const cardNames={visa:'Visa',mastercard:'Mastercard'};
  let selectedDemoCard=null;
  let visibleDemoCard='visa';
  let demoCardReveal={number:false,security:false};
  const resetDemoCardReveal=()=>{demoCardReveal={number:false,security:false};};
  const revealEye='<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/></svg>';
  const renderCardDetails=()=>{
    const target=pages.cards.querySelector('#demoCardDetails');
    const detailsToggle=pages.cards.querySelectorAll('[data-card-details]');
    detailsToggle.forEach(button=>button.setAttribute('aria-expanded',String(button.dataset.cardDetails===selectedDemoCard)));
    target.hidden=!selectedDemoCard;
    for(const key of Object.keys(cardNames)){
      const card=pages.cards.querySelector('[data-demo-card="'+key+'"]');
      const reveal=selectedDemoCard===key&&demoCardReveal.number;
      card.querySelector('.sa-card-design-mask').textContent=reveal?demoCardFields[key].number:demoMaskedNumber(key);
    }
    if(!selectedDemoCard) return;
    const fields=demoCardFields[selectedDemoCard];
    target.querySelector('#demoCardType').textContent=cardNames[selectedDemoCard];
    target.querySelector('#demoCardState').textContent=demoCardState[selectedDemoCard]?'مقفلة في المعاينة':'نموذج غير صادر';
    target.querySelector('#demoCardHolder').textContent=fields.holder;
    target.querySelector('#demoCardExpiry').textContent=fields.expiry;
    for(const field of ['number','security']){
      const value=target.querySelector('[data-demo-card-value="'+field+'"]');
      const button=target.querySelector('[data-demo-card-reveal="'+field+'"]');
      const visible=demoCardReveal[field];
      value.textContent=visible?fields[field]:field==='number'?demoMaskedNumber(selectedDemoCard):'•••';
      button.setAttribute('aria-pressed',String(visible));
      button.setAttribute('aria-label',field==='number'?(visible?'إخفاء رقم البطاقة التجريبي':'إظهار رقم البطاقة التجريبي'):(visible?'إخفاء رمز الأمان التجريبي':'إظهار رمز الأمان التجريبي'));
    }
  };
  const persistDemoCards=()=>{try{sessionStorage.setItem(demoCardKey,JSON.stringify(demoCardState));}catch{/* storage optional */}};
  const renderDemoCards=()=>{
    const cards=pages.cards.querySelectorAll('[data-demo-card]');
    cards.forEach(card=>{
      const key=card.dataset.demoCard;
      const frozen=demoCardState[key];
      card.hidden=key!==visibleDemoCard;
      card.querySelector('[data-card-status]').textContent=frozen?'مقفلة في المعاينة':'نموذج غير صادر';
      card.querySelector('[data-card-toggle]').textContent=frozen?'إلغاء قفل النموذج':'قفل النموذج';
      card.querySelector('[data-card-toggle]').setAttribute('aria-pressed',String(frozen));
      card.classList.toggle('is-frozen',frozen);
      card.querySelector('.sa-card-design').dataset.cardDesign=demoCardState.designs[key];
    });
    for(const button of pages.cards.querySelectorAll('[data-demo-card-design]')){
      button.setAttribute('aria-pressed',String(demoCardState.designs[visibleDemoCard]===button.dataset.demoCardDesign));
    }
    const history=pages.cards.querySelector('#demoCardHistory');
    if(!demoCardState.events.length){
      history.textContent='لا توجد إجراءات قفل أو إلغاء قفل مسجلة.';
    }else{
      history.replaceChildren();
      demoCardState.events.forEach(e=>{
        const row=document.createElement('div');row.className='demo-card-event';
        const action=e.action==='freeze'?'تجميد':'إلغاء تجميد';
        const label=document.createElement('strong');label.textContent=action+' نموذج '+cardNames[e.card];
        const time=document.createElement('small');
        if(/^\d{4}-\d{2}-\d{2}T/.test(e.time)) time.innerHTML=dateMarkup(new Date(e.time),'full');
        else time.textContent=e.time;
        row.append(label,time);history.append(row);
      });
    }
  };
  const cardFace=key=>`<div class="sa-payment-face" role="img" aria-label="بطاقة SApay الافتراضية، نموذج ${cardNames[key]} تجريبي">
    <div class="sa-card-design-top" aria-hidden="true">
      <span class="sa-card-design-brand"><span class="sa-logo"><img src="/icons/sapay-compact.png" width="36" height="36" alt=""></span><b>SApay</b></span>
      <span class="sa-card-design-flag"></span>
    </div>
    <div class="sa-card-design-middle" aria-hidden="true">
      <span class="sa-card-design-chip"><svg viewBox="0 0 40 30" fill="none" aria-hidden="true"><path d="M0 9h12l5 5v16M0 21h12l5-5m23-7H28l-5 5v16m17-9H28l-5-5M17 0v8m6-8v8" stroke="currentColor" stroke-width="1.15"/></svg></span>
    </div>
    <div class="sa-card-design-meta" aria-hidden="true">
      <span><small>حامل البطاقة</small><bdi class="sa-card-design-holder" dir="ltr">${demoCardFields[key].holder}</bdi></span>
      <span><small>تاريخ الانتهاء</small><bdi dir="ltr">${demoCardFields[key].expiry}</bdi></span>
    </div>
    <div class="sa-card-design-bottom" aria-hidden="true">
      <span class="sa-card-design-mask" dir="ltr">•••• <wbr>•••• <wbr>•••• <wbr>${demoCardFields[key].last4}</span>
      ${key==='visa'?'<span dir="ltr" class="sa-card-design-visa">VISA</span>':
        '<span class="sa-card-design-master"><span class="sa-card-design-circles"></span><span>Mastercard</span></span>'}
    </div>
  </div>`;
  const cardTemplate=(key)=>`<article class="virtual-card-manager" data-demo-card="${key}">
    <div class="sa-card-lock">
      <span data-card-status>نموذج غير صادر</span>
      <button type="button" class="outline-btn demo-card-button" data-card-toggle="${key}" aria-pressed="false">قفل النموذج</button>
    </div>
    <div class="virtual-payment-card sa-centered-card sa-card-design" data-card-network="${key}">
      ${cardFace(key)}
    </div>
    <div class="demo-card-controls">
      <button type="button" class="outline-btn demo-card-button" data-card-details="${key}" aria-controls="demoCardDetails" aria-expanded="false">تفاصيل البطاقة</button>
    </div>
  </article>`;
  pages.cards.innerHTML=screenTitle('تفاصيل البطاقة','home')+'<p class="sa-detail">نماذج للعرض فقط. لا توجد بطاقات صادرة أو وسائل دفع مفعّلة.</p>'+
    '<label for="previewCardModel">نوع النموذج</label><select id="previewCardModel"><option value="visa">Visa</option><option value="mastercard">Mastercard</option></select>'+
    '<div class="virtual-card-grid" aria-label="نماذج البطاقات">'+Object.keys(cardNames).map(cardTemplate).join('')+'</div>'+
    '<section class="panel demo-card-customization" aria-labelledby="cardDesignTitle"><h3 id="cardDesignTitle" class="sa-title">اختر تصميم البطاقة</h3><div class="sa-card-design-picker" role="group" aria-label="اختر تصميم البطاقة">'+
      Object.entries(demoCardDesigns).map(([id,label])=>'<button type="button" data-demo-card-design="'+id+'" aria-pressed="false"><span class="sa-card-miniature" data-card-design="'+id+'" aria-hidden="true"><span>SApay</span><i></i></span><span>'+label+'</span></button>').join('')+'</div></section>'+
    '<section class="panel demo-card-details" id="demoCardDetails" tabindex="-1" hidden aria-labelledby="demoCardDetailsTitle">'+
      '<h3 class="sa-title" id="demoCardDetailsTitle">تفاصيل البطاقة</h3>'+
      '<p id="demoCardUnavailable" class="sa-detail">اسم وأرقام افتراضية غير صالحة للدفع؛ لم تُصدر أي بطاقة حقيقية.</p>'+
      '<dl class="sa-facts"><div><dt>نوع النموذج</dt><dd id="demoCardType" dir="ltr"></dd></div>'+
      '<div><dt>الحالة</dt><dd id="demoCardState" aria-live="polite"></dd></div>'+
      '<div><dt>حامل البطاقة</dt><dd id="demoCardHolder" dir="ltr"></dd></div>'+
      '<div><dt>رقم البطاقة</dt><dd class="sa-card-masked"><bdi dir="ltr" data-demo-card-value="number" aria-live="polite"></bdi>'+
      '<button type="button" class="sa-card-reveal" data-demo-card-reveal="number" aria-pressed="false" aria-label="إظهار رقم البطاقة التجريبي" aria-describedby="demoCardUnavailable">'+revealEye+'</button></dd></div>'+
      '<div><dt>رمز الأمان</dt><dd class="sa-card-masked"><bdi dir="ltr" data-demo-card-value="security" aria-live="polite">•••</bdi>'+
      '<button type="button" class="sa-card-reveal" data-demo-card-reveal="security" aria-pressed="false" aria-label="إظهار رمز الأمان التجريبي" aria-describedby="demoCardUnavailable">'+revealEye+'</button></dd></div>'+
      '<div><dt>تاريخ الانتهاء</dt><dd id="demoCardExpiry" dir="ltr"></dd></div><div><dt>حد البطاقة</dt><dd>غير محدد في المعاينة</dd></div></dl></section>'+
    '<section class="panel demo-card-history"><h3 class="sa-title">سجل إجراءات المعاينة</h3><div id="demoCardHistory" aria-live="polite"></div><p class="sa-detail">القفل للنموذج فقط ولا يؤثر على الرصيد أو بطاقة حقيقية.</p></section>';
  pages.cards.querySelector('#previewCardModel').addEventListener('change',e=>{
    const key=e.currentTarget.value;
    if(!Object.hasOwn(cardNames,key))return;
    visibleDemoCard=key; selectedDemoCard=key; resetDemoCardReveal();
    renderDemoCards(); renderCardDetails();
  });
  pages.cards.addEventListener('click',e=>{
    const target=e.target instanceof Element?e.target:e.target?.parentElement;
    if(!target)return;
    const design=target.closest('[data-demo-card-design]');
    if(design){
      const choice=design.dataset.demoCardDesign;
      if(state.token&&Object.hasOwn(demoCardDesigns,choice)){
        demoCardState.designs[visibleDemoCard]=choice;
        persistDemoCards();renderDemoCards();
      }
      return;
    }
    const reveal=target.closest('[data-demo-card-reveal]');
    if(reveal&&selectedDemoCard){
      const field=reveal.dataset.demoCardReveal;
      if(field==='number'||field==='security'){
        demoCardReveal[field]=!demoCardReveal[field];
        renderCardDetails();
      }
      return;
    }
    const details=target.closest('[data-card-details]');
    if(details){
      const key=details.dataset.cardDetails;
      if(!Object.hasOwn(cardNames,key))return;
      selectedDemoCard=selectedDemoCard===key?null:key;resetDemoCardReveal();
      renderCardDetails();
      if(selectedDemoCard) pages.cards.querySelector('#demoCardDetails').focus();
      return;
    }
    const toggle=target.closest('[data-card-toggle]');
    if(!toggle)return;
    const key=toggle.dataset.cardToggle;
    if(!Object.prototype.hasOwnProperty.call(cardNames,key))return;
    demoCardState[key]=!demoCardState[key];
    demoCardState.events.unshift({card:key,action:demoCardState[key]?'freeze':'unfreeze',time:new Date().toISOString()});
    demoCardState.events=demoCardState.events.slice(0,12);
    persistDemoCards();renderDemoCards();renderCardDetails();
    toast('تم تحديث حالة نموذج '+cardNames[key]+' داخل هذه الجلسة فقط.');
  });
  renderDemoCards();
  root.addEventListener('sapay:logout',()=>{
    try { sessionStorage.removeItem(demoCardKey); } catch { /* storage optional */ }
    demoCardState={visa:false,mastercard:false,events:[],designs:defaultCardDesigns()};
    visibleDemoCard='visa'; selectedDemoCard=null;resetDemoCardReveal();
    pages.cards.querySelector('#previewCardModel').value='visa';
    renderDemoCards();renderCardDetails();
  });
  pages.transfers.innerHTML=screenTitle('تحويل الأموال','home')+
    '<div class="sa-transfer-tabs" role="group" aria-label="نوع التحويل"><button type="button" data-transfer-mode="internal" aria-pressed="true">إلى حساب داخلي</button><button type="button" data-transfer-mode="external" aria-pressed="false">تحويل مصرفي</button><button type="button" data-transfer-mode="international" aria-pressed="false">تحويل دولي</button></div>'+
    '<form id="inlineTransfer" class="sa-transfer-form"><label for="inlineSource">محفظة المصدر</label><select id="inlineSource" required></select>'+
    '<label for="inlineOwnDestination">إلى محفظة من محافظي (اختياري)</label><select id="inlineOwnDestination"><option value="">أدخل معرّف مستلم آخر</option></select><div id="inlineDestinationWrap"><label for="inlineDestination">معرّف التحويل الكامل للمستلم</label><input id="inlineDestination" dir="ltr" required autocomplete="off" spellcheck="false"></div>'+
    '<label for="inlineAmount">المبلغ</label><input id="inlineAmount" dir="ltr" inputmode="numeric" data-sapay-numeric="whole" pattern="[1-9١-٩۱-۹][0-9٠-٩۰-۹]*" required>'+
    '<div class="sa-quick-amounts" role="group" aria-label="مبالغ سريعة">'+[1000,2000,5000,10000].map(amount=>'<button type="button" data-quick-amount="'+amount+'">'+money(amount)+'</button>').join('')+'</div>'+
    '<button class="primary" type="submit">متابعة</button><p class="sa-detail sa-test-caption">تحويل تجريبي فقط. لا توجد أموال حقيقية.</p><p id="inlineTransferMessage" role="status" hidden></p></form>'+
    '<div id="externalTransferSlot" hidden></div><div id="internationalTransferSlot" hidden></div>';
  // pages.transfers is not attached to the document yet at this point in
  // setup (that happens later, in the `root.append(pages[key])` loop below),
  // so document.getElementById('inlineTransfer') etc. would return null here
  // and crash the rest of this installer, exactly like the detached card
  // lookups fixed in PR #26. Query the detached page itself instead.
  const inlineSource=pages.transfers.querySelector('#inlineSource'),inlineOwn=pages.transfers.querySelector('#inlineOwnDestination'),inlineDestination=pages.transfers.querySelector('#inlineDestination');
  const inlineDestinationWrap=pages.transfers.querySelector('#inlineDestinationWrap');
  const syncInlineDestination=()=>{inlineDestinationWrap.hidden=Boolean(inlineOwn.value&&inlineDestination.value===inlineOwn.value);};
  const ownedRecipients=()=>{const source=state.wallets.find(w=>w.id===inlineSource.value);return source?state.wallets.filter(w=>w.id!==source.id&&w.currency===source.currency&&w.status==='ACTIVE'):[];};
  const populateOwn=()=>{
    const prior=inlineOwn.value||inlineOwn.dataset.selectedWallet||'';
    const wallets=state.token&&!journalPending&&!journalError?ownedRecipients():[];
    inlineOwn.innerHTML='<option value="">أدخل معرّف مستلم آخر</option>'+wallets.map(w=>'<option value="'+escapeHtml(w.id)+'" dir="auto">'+escapeHtml(walletChoiceText(w))+'</option>').join('');
    inlineOwn.disabled=!wallets.length;
    if(wallets.some(w=>w.id===prior)){inlineOwn.value=prior;inlineOwn.dataset.selectedWallet=prior;}
    else if(!journalPending){
      if(prior&&inlineDestination.value===prior)inlineDestination.value='';
      delete inlineOwn.dataset.selectedWallet;
    }
    syncInlineDestination();
  };
  const populateTransfer=()=>{
    const prior=inlineSource.value||inlineSource.dataset.selectedWallet;
    if(!state.token||journalPending||journalError){
      if(prior&&state.token)inlineSource.dataset.selectedWallet=prior;
      inlineSource.replaceChildren();inlineSource.disabled=true;populateOwn();return;
    }
    inlineSource.innerHTML=state.wallets.map(w=>'<option dir="auto" value="'+escapeHtml(w.id)+'">'+escapeHtml(walletChoiceText(w))+'</option>').join('');
    inlineSource.disabled=!state.wallets.length;
    inlineSource.value=state.wallets.some(w=>w.id===prior)?prior:(state.wallets[0]?.id||'');
    inlineSource.dataset.selectedWallet=inlineSource.value;
    populateOwn();
  };
  inlineSource.addEventListener('change',()=>{inlineSource.dataset.selectedWallet=inlineSource.value;populateOwn();});
  inlineOwn.addEventListener('change',()=>{
    const old=inlineOwn.dataset.selectedWallet,chosen=ownedRecipients().find(w=>w.id===inlineOwn.value);
    if(chosen&&state.token&&!journalPending&&!journalError){inlineOwn.dataset.selectedWallet=chosen.id;inlineDestination.value=chosen.id;}
    else{if(old&&inlineDestination.value===old)inlineDestination.value='';delete inlineOwn.dataset.selectedWallet;inlineOwn.value='';}
    syncInlineDestination();
  });
  inlineDestination.addEventListener('input',()=>{if(inlineDestination.value!==inlineOwn.value){inlineOwn.value='';delete inlineOwn.dataset.selectedWallet;}syncInlineDestination();});
  root.addEventListener('sapay:data',()=>{if(root.dataset.currentPage==='transfers')populateTransfer();});
  root.addEventListener('sapay:logout',()=>{inlineSource.replaceChildren();inlineOwn.replaceChildren();inlineSource.disabled=inlineOwn.disabled=true;delete inlineSource.dataset.selectedWallet;delete inlineOwn.dataset.selectedWallet;inlineDestination.value='';syncInlineDestination();});
  pages.transfers.querySelector('#inlineTransfer').addEventListener('submit',e=>{
    e.preventDefault();
    if(!state.token||journalPending||journalError)return;
    if(!state.wallets.length){$('inlineTransferMessage').hidden=false;message('inlineTransferMessage','أنشئ محفظة أولًا.');return;}
    $('inlineTransferMessage').hidden=true;
    openAction('transfer',pages.transfers.querySelector('#inlineSource').value);
    $('destinationWallet').value=pages.transfers.querySelector('#inlineDestination').value;
    if(inlineOwn.value&&inlineOwn.value===$('destinationWallet').value)$('destinationWrap').hidden=true;
    $('actionAmount').value=pages.transfers.querySelector('#inlineAmount').value;
    paintTransferReview();
  });
  const serviceIcons = {
    bank:'<path d="m3 9 9-6 9 6M4 20h16M6 10v7m4-7v7m4-7v7m4-7v7"/>',
    all:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    electricity:'<path d="M13 2 5 14h6l-1 8 9-12h-6z"/>',
    water:'<path d="M12 3c4 5 7 8 7 12a7 7 0 1 1-14 0c0-4 3-7 7-12Z"/>',
    telecom:'<path d="M4 20v-4m5 4v-8m5 8V8m5 12V4"/>',
    internet:'<path d="M2 9a15 15 0 0 1 20 0M5 13a10 10 0 0 1 14 0m-11 4a5.5 5.5 0 0 1 8 0m-4 4h.01"/>',
    education:'<path d="m2 9 10-5 10 5-10 5zM6 11v6c4 3 8 3 12 0v-6m3 0v6"/>',
    government:'<path d="m3 9 9-5 9 5M4 20h16M6 10v7m4-7v7m4-7v7m4-7v7"/>',
    customs:'<path d="m3 7 9-4 9 4v10l-9 4-9-4ZM3 7l9 4 9-4m-9 4v10"/>',
    passports:'<rect x="5" y="3" width="14" height="18" rx="2"/><circle cx="12" cy="11" r="4"/><path d="M8 11h8m-4-4v8m-3 3h6"/>',
    tax:'<rect x="5" y="3" width="14" height="18" rx="2"/><path d="m9 15 6-6m-5 0h.01m4 6h.01"/>',
    civil:'<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8" cy="10" r="2"/><path d="M5 16c0-4 6-4 6 0m3-5h4m-4 4h4"/>',
    insurance:'<path d="M12 3 4 6v5c0 4 3 8 8 10 5-2 8-6 8-10V6Zm-3 9 2 2 4-4"/>',
    traffic:'<path d="M5 12 7 7h10l2 5m1 6v2m-16-2v2m0-8h16v6H4Zm3 3h.01m9 0h.01"/>',
    health:'<path d="M3 6h18v14H3Zm5 0V3h8v3m-4 4v6m-3-3h6"/>',
    inquiry:'<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 1 1 3 3v2m0 3h.01"/>'
  };
  const serviceIcon=(name)=>'<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">'+serviceIcons[name]+'</svg>';
  const billTiles=[['water','المياه'],['electricity','الكهرباء'],['internet','الإنترنت'],['telecom','الاتصالات'],['government','خدمات حكومية'],['education','الجامعات']];
  const govtTiles=[['customs','الجمارك'],['passports','الجوازات'],['tax','الضرائب'],['civil','الأحوال المدنية'],['insurance','التأمينات'],['education','التعليم'],['traffic','المرور'],['health','الصحة'],['inquiry','الاستعلامات']];
  const govtDirectoryRows=[
    ['الجوازات','الإدارة العامة للجوازات والهجرة','إصدار وتجديد الجوازات، والاستعلام عن المعاملات'],
    ['المرور','الإدارة العامة للمرور','رسوم وتجديد رخص القيادة، وترخيص المركبات والمخالفات'],
    ['الأحوال المدنية','السجل المدني والأحوال المدنية','شهادات الميلاد والوفاة والرقم الوطني'],
    ['الضرائب','الخدمات الضريبية والزكوية','الاستعلام عن الرسوم والسداد الحكومي'],
    ['الأراضي والتسجيلات','الأراضي والتسجيلات','رسوم المعاملات والشهادات'],
    ['المحليات والولايات','المحليات والولايات','رسوم الخدمات والتصاديق المحلية']
  ];
  const localGovernmentProviders=govtDirectoryRows.map(([value])=>value).filter(value=>!govtTiles.some(([,label])=>label===value));
  const telecomDirectoryRows=[
    ['زين','زين السودان','Zain Sudan · اتصالات وإنترنت'],
    ['سوداني','سوداني','Sudani · مجموعة سوداتل'],
    ['MTN','MTN السودان','MTN Sudan · اتصالات وإنترنت'],
    ['كنار','كنار','Canar Telecom · اتصالات وخدمات إنترنت']
  ];
  const directoryButton=(kind,[value,label,detail])=>'<button type="button" class="directory-item directory-action" data-directory-provider="'+escapeHtml(value)+'" data-directory-kind="'+kind+'" aria-pressed="false"><b>'+escapeHtml(label)+'</b><small>'+escapeHtml(detail)+'</small><span aria-hidden="true" class="directory-action-arrow">‹</span></button>';

  // Only marks identified on the exact institution's official site are listed.
  const providerMarks=new Map([
    ['جامعة الخرطوم','khartoum.ico'],['جامعة الجزيرة','gezira.png'],
    ['جامعة السودان للعلوم والتكنولوجيا','sust.png'],['جامعة أم درمان الإسلامية','omdurman-islamic.png'],
    ['جامعة الأحفاد للبنات','ahfad.png'],['جامعة أم درمان الأهلية','omdurman-ahlia.png'],
    ['الجمارك','customs.png'],['الضرائب','taxation.jpg'],
    ['الجوازات','passports.jpg'],['المرور','traffic.png']
  ]);
  const markHtml=(file)=>file?'<img class="sa-provider-mark" src="/icons/providers/'+file+'" alt="" width="32" height="32">':'';
  const serviceTile=(attrs,icon,label)=>'<button type="button" class="service-card sa-service-tile" '+attrs+'>'+markHtml(providerMarks.get(label))+serviceIcon(icon)+'<strong>'+label+'</strong></button>';
  const homeServices=document.createElement('section');
  homeServices.className='sa-home-services';
  homeServices.innerHTML='<h2 class="sa-title">الخدمات والمدفوعات</h2><div class="service-grid sa-service-grid" aria-label="الخدمات والمدفوعات">'+
    serviceTile('data-home-service="education"','education','رسوم الجامعات')+
    serviceTile('data-go="government"','government','الرسوم الحكومية')+
    serviceTile('data-go="transfers" data-cyan-bank','bank','البنوك')+
    serviceTile('data-go="services"','all','جميع الخدمات')+'</div>';
  quick.after(homeServices);
  homeServices.addEventListener('click',event=>{
    if(event.target.closest('[data-home-service="education"]')){paintSimulation('education');go('bill-detail');}
  });
  pages.services.innerHTML=screenTitle('دفع الفواتير','home')+
    '<div class="service-grid sa-service-grid" aria-label="فئات الفواتير">'+
      billTiles.map(([key,label])=>serviceTile(key==='government'?'data-go="government"':'data-bill="'+key+'"',key,label)).join('')+serviceTile('data-go="transfers" data-cyan-bank','bank','البنوك')+serviceTile('data-go="advanced-services"','all','خدمات متقدمة')+'</div>'+
    '';
  pages['bill-detail'].innerHTML=screenTitle('دفع الفواتير','services')+
    '<div id="billSimulationSlot"></div><details class="sa-ref-directory"><summary>دليل الجهات</summary><div class="service-directory">'+
    '<section class="directory-panel" data-directory="telecom"><div class="directory-heading"><span>01</span><div><h3>شركات الاتصالات السودانية</h3><p>الجهات المعروفة في قطاع الاتصالات</p></div></div><div class="directory-list">'+
    telecomDirectoryRows.map(row=>directoryButton('telecom',row)).join('')+
    '</div></section>'+
    '<section class="directory-panel" data-directory="government"><div class="directory-heading"><span>02</span><div><h3>الخدمات الحكومية</h3><p>تصنيف المعاملات الحكومية المقترحة</p></div></div><div class="directory-list">'+
    govtDirectoryRows.map(row=>directoryButton('government',row)).join('')+
    '</div></section>'+
    '<section class="directory-panel" data-directory="education"><div class="directory-heading"><span>03</span><div><h3>رسوم الجامعات والكليات</h3><p>ابحث عن المؤسسة التعليمية لعرضها ضمن دليل رسوم الطلاب</p></div></div>'+
    '<label class="directory-search-label" for="institutionSearch">ابحث باسم الجامعة أو الكلية</label><input id="institutionSearch" class="directory-search" type="search" placeholder="مثال: جامعة الخرطوم، جامعة السودان..." autocomplete="off">'+
    '<div class="institution-group"><h4>جامعات حكومية</h4><div id="publicInstitutions" class="institution-chips"></div></div>'+
    '<div class="institution-group"><h4>جامعات أهلية وخاصة وكليات</h4><div id="privateInstitutions" class="institution-chips"></div></div>'+
    '<p class="directory-footnote">لا يوجد ربط مباشر بالجامعات.</p></section></div></details>';
  const bankNames=['بنك الخرطوم','بنك فيصل الإسلامي','بنك أم درمان الوطني','بنك النيل','بنك البركة السودان','بنك التضامن الإسلامي','بنك السودان الفرنسي'];
  const bankDirectory=document.createElement('section');
  bankDirectory.className='directory-panel'; bankDirectory.dataset.directory='bank';
  bankDirectory.innerHTML='<h3>دليل البنوك السودانية</h3><p>دليل تجريبي.</p><div class="institution-chips">'+bankNames.map(name=>'<button type="button" class="institution-chip" data-bank-provider="'+escapeHtml(name)+'">'+escapeHtml(name)+'</button>').join('')+'</div>';
  pages.government.innerHTML=screenTitle('الخدمات الحكومية','services')+
    '<div class="service-grid sa-service-grid sa-government-grid" aria-label="فئات الخدمات الحكومية">'+
      govtTiles.map(([key,label])=>serviceTile('data-govt="'+key+'"',key,label)).join('')+'</div>'+
    '<section class="sa-due"><h3 class="sa-title">فواتير مستحقة</h3><p class="sa-detail">لا توجد فواتير مرتبطة بالحساب التجريبي.</p></section>';
  pages['government-detail'].innerHTML=screenTitle('الخدمات الحكومية','government')+
    '<div id="governmentSimulationSlot"></div><details class="sa-ref-directory"><summary>دليل الجهات الحكومية</summary></details>';
  const governmentDirectory=pages['bill-detail'].querySelector('[data-directory="government"]');
  pages['government-detail'].querySelector('details').append(governmentDirectory);
  const bankDetails=document.createElement('details');
  bankDetails.className='sa-ref-directory';
  bankDetails.innerHTML='<summary>دليل البنوك السودانية</summary>';
  bankDetails.append(bankDirectory);
  bankDetails.hidden=true;
  pages.transfers.querySelector('#externalTransferSlot').after(bankDetails);

  const simulation=document.createElement('section');
  simulation.className='directory-panel sa-simulation';
  simulation.innerHTML='<h3 class="sa-title" id="simTitle">محاكاة الخدمة</h3><p class="muted" id="simNotice">هذه معاينة محلية فقط.</p>'+
    '<p id="simSelectionStatus" class="sa-detail" role="status" hidden></p><form id="serviceSimulation"><div id="simulationKind"><label for="simType">نوع الخدمة</label><select id="simType" class="directory-search">'+
    '<option value="electricity">الكهرباء</option><option value="water">المياه</option><option value="telecom">الاتصالات</option><option value="internet">الإنترنت</option>'+
    '<option value="government">الخدمات الحكومية</option><option value="education">رسوم الجامعات</option>'+
    '<option value="bank">تحويل مصرفي تجريبي</option><option value="international">تحويل دولي تجريبي</option>'+
    '</select></div><label for="simProvider">الجهة أو الخدمة التجريبية</label><select id="simProvider" class="directory-search" required></select>'+
    '<div id="simPhoneWrap" hidden><label for="simPhone">رقم الهاتف التجريبي</label><input id="simPhone" class="directory-search" inputmode="numeric" data-sapay-numeric="digits" autocomplete="off" maxlength="10" placeholder="0900000000" dir="ltr" disabled></div>'+
    '<div id="simWalletWrap"><label for="simWallet">محفظة الخصم</label><select id="simWallet" class="directory-search" required></select></div>'+
    '<label for="simAmount">المبلغ الافتراضي</label><input id="simAmount" class="directory-search" inputmode="numeric" data-sapay-numeric="whole" pattern="[1-9١-٩۱-۹][0-9٠-٩۰-۹]{0,11}" maxlength="12" required>'+
    '<button class="primary" type="submit">مراجعة المحاكاة</button></form><div id="simReview" aria-live="polite"></div>';
  const simType=simulation.querySelector('#simType'), simProvider=simulation.querySelector('#simProvider'),
    simAmount=simulation.querySelector('#simAmount'), simReview=simulation.querySelector('#simReview'), simWallet=simulation.querySelector('#simWallet');
  const simOptions={
    electricity:['فاتورة كهرباء تجريبية'],water:['فاتورة مياه تجريبية'],internet:['زين','سوداني','MTN','كنار'],
    bank:bankNames,
    international:['مصر','السعودية','الإمارات'],telecom:['زين','سوداني','MTN','كنار'],
    government:govtTiles.map(([,label])=>label),
    education:['جامعة الخرطوم','جامعة السودان للعلوم والتكنولوجيا','جامعة الجزيرة']
  };
  const normalizeInstitution=(name)=>String(name).normalize('NFKC')
    .replace(/\p{M}|ـ/gu,'').replace(/[أإآٱ]/g,'ا').replace(/ى/g,'ي').trim().replace(/\s+/g,' ').toLowerCase();
  const institutionCollators={
    ar:new Intl.Collator('ar',{sensitivity:'base',numeric:true}),
    en:new Intl.Collator('en',{sensitivity:'base',numeric:true})
  };
  const sortedInstitutions=(names)=>{
    const lang=document.documentElement.lang==='en'?'en':'ar';
    const key=(name)=>{
      const display=localized(name);
      if(lang==='en')return normalizeInstitution(display)
        .replace(/^(?:the\s+)?(?:(?:university|college|academy)\s+of\s+(?:the\s+)?)?/,'')
        .replace(/^al[ -]+/,'');
      return normalizeInstitution(display).replace(/^(?:ال)?(?:جامعة|كلية|اكاديمية)\s+/,'').replace(/^ال(?=[^\s])/,'');
    };
    const cmp=institutionCollators[lang].compare;
    return names.slice().sort((a,b)=>cmp(key(a),key(b))||cmp(localized(a),localized(b)));
  };
  const populateInstitutionsForSimulation=(selected)=>{
    // Keep the three ledger-backed demo institutions separate from local-only directory previews.
    const options=[...simOptions.education];
    if(selected&&!options.includes(selected)&&isDirectoryUniversity(selected)) options.push(selected);
    simProvider.replaceChildren(...sortedInstitutions(options).map(name=>new Option(name,name)));
    if(options.includes(selected))simProvider.value=selected;
  };
  const billDetail=pages['bill-detail'];
  const governmentDetail=pages['government-detail'];
  const billSlot=billDetail.querySelector('#billSimulationSlot');
  const governmentSlot=governmentDetail.querySelector('#governmentSimulationSlot');
  const externalSlot=pages.transfers.querySelector('#externalTransferSlot');
  const transferModeButtons=pages.transfers.querySelectorAll('[data-transfer-mode]');
  const externalTypes=['bank','international'];
  const isDemoBill=kind=>Object.hasOwn(demoBillKinds,kind);
  const isDirectoryUniversity=name=>publicInstitutions.includes(name)||privateInstitutions.includes(name);
  const isLocalGovernment=()=>simType.value==='government'&&localGovernmentProviders.includes(simProvider.value);
  const isLocalEducation=()=>simType.value==='education'&&!simOptions.education.includes(simProvider.value)&&isDirectoryUniversity(simProvider.value);
  const syncSimulationSelection=()=>{
    const localOnly=isLocalEducation()||isLocalGovernment(),ledger=isDemoBill(simType.value)&&!localOnly;
    simulation.querySelector('#simWalletWrap').hidden=!ledger;
    syncPaymentWallet(simWallet,ledger);
    const status=simulation.querySelector('#simSelectionStatus');
    status.hidden=ledger;
    status.textContent=ledger?'':localized('دون خصم');
    const notice=simulation.querySelector('#simNotice');notice.hidden=true;notice.textContent='';
    for(const item of root.querySelectorAll('[data-directory-provider]')){
      const kind=item.dataset.directoryKind;
      item.setAttribute('aria-pressed',String((kind===simType.value||(kind==='telecom'&&simType.value==='internet'))&&item.dataset.directoryProvider===simProvider.value));
    }
    for(const item of pages['bill-detail'].querySelectorAll('[data-institution]')){
      item.setAttribute('aria-pressed',String(simType.value==='education'&&item.dataset.institution===simProvider.value));
    }
  };

  const simPhone=simulation.querySelector('#simPhone');
  const simPhoneWrap=simulation.querySelector('#simPhoneWrap');
  let billDraftGeneration=0;
  const clearBillDraft=()=>{billDraftGeneration+=1;simReview.replaceChildren();};
  function paintSimulation(key, destination) {
    if(!Object.hasOwn(simOptions,key)) return;
    const external=externalTypes.includes(key);
    const target=key==='government' ? governmentSlot : external ? externalSlot : billSlot;
    if(simulation.parentElement!==target) target.append(simulation);
    simulation.querySelector('#simulationKind').hidden=!external;
    for (const option of simType.options) {
      option.hidden=external && !externalTypes.includes(option.value);
      option.disabled=option.hidden;
    }
    simType.value=key;
    simPhoneWrap.hidden=key!=='telecom';
    simPhone.disabled=key!=='telecom';
    simPhone.value='';
    simulation.querySelector('#simTitle').textContent=destination || sourceText(simType.options[simType.selectedIndex]);
    if(key==='education') populateInstitutionsForSimulation(destination);
    else {
      const choices=key==='government'?[...simOptions[key],...localGovernmentProviders]:simOptions[key];
      simProvider.replaceChildren(...choices.map(name=>new Option(name,name)));
      if(destination&&choices.includes(destination))simProvider.value=destination;
    }
    syncSimulationSelection();
    simAmount.value='';
    clearBillDraft();
    const related=[];
    for (const panel of billDetail.querySelectorAll('[data-directory]')) {
      panel.hidden=panel.dataset.directory!==key && !(panel.dataset.directory==='telecom' && key==='internet');
      if(!panel.hidden) related.push(panel);
    }
    const directory=billDetail.querySelector('.sa-ref-directory');
    directory.hidden=!related.length; directory.open=key==='education'&&!directory.hidden;
    if(key==='education'){institutionSearch.value='';filterInstitutions();billSlot.before(directory);}else billSlot.after(directory);
    governmentDetail.querySelector('details').open=key==='government';
    bankDetails.hidden=key!=='bank' || externalSlot.hidden; bankDetails.open=!bankDetails.hidden;
  }
  // Synthetic international remittance training: no provider API, no real bank
  // details, no wallet balance changes, and no claim of actual corridor availability.
  const intlSlot=pages.transfers.querySelector('#internationalTransferSlot');
  const intlRoutes=Object.freeze({
    EG:{name:'مصر',currency:'EGP',rate:15},SA:{name:'السعودية',currency:'SAR',rate:4},
    AE:{name:'الإمارات',currency:'AED',rate:4},QA:{name:'قطر',currency:'QAR',rate:4},
    US:{name:'الولايات المتحدة',currency:'USD',rate:1},GB:{name:'المملكة المتحدة',currency:'GBP',rate:1},
    DE:{name:'ألمانيا',currency:'EUR',rate:1},TR:{name:'تركيا',currency:'TRY',rate:10}
  });
  intlSlot.innerHTML='<section class="directory-panel sa-simulation"><h3 class="sa-title">التحويل الدولي التجريبي</h3>'+
    '<p class="sa-detail">أسعار افتراضية، دون خصم.</p>'+
    '<form id="internationalDemoForm" class="sa-transfer-form">'+
    '<label for="intlDirection">اتجاه التحويل</label><select id="intlDirection"><option value="out">إرسال من السودان</option><option value="in">استقبال في السودان</option></select>'+
    '<label for="intlCountry" id="intlCountryLabel">بلد المستفيد</label><select id="intlCountry" required></select>'+
    '<label for="intlCurrency" id="intlCurrencyLabel">عملة الاستلام</label><select id="intlCurrency" required></select>'+
    '<label for="intlMethod">طريقة الاستلام التجريبية</label><select id="intlMethod"><option value="bank">حساب مصرفي تجريبي</option><option value="wallet">محفظة رقمية تجريبية</option></select>'+
    '<label for="intlRecipient">المستفيد التجريبي</label><select id="intlRecipient"><option value="a">أحمد محمد — مستفيد تجريبي 01</option><option value="b">سارة علي — مستفيد تجريبي 02</option></select>'+
    '<p id="intlRecipientHint" class="sa-detail"></p>'+
    '<label for="intlPurpose">غرض التحويل</label><select id="intlPurpose"><option value="family">دعم الأسرة</option><option value="education">التعليم</option><option value="personal">شخصي</option></select>'+
    '<label for="intlAmount" id="intlAmountLabel">إجمالي المبلغ الافتراضي (SDG)</label><input id="intlAmount" dir="ltr" inputmode="numeric" data-sapay-numeric="whole" pattern="[1-9١-٩۱-۹][0-9٠-٩۰-۹]{0,11}" maxlength="12" required>'+
    '<button type="submit" class="primary">مراجعة سعر التحويل الافتراضي</button></form>'+
    '<div id="intlReview" aria-live="polite"></div><section id="intlTracking" class="sa-intl-tracking" aria-label="متابعة التحويلات التجريبية"></section></section>';
  const intlField=id=>intlSlot.querySelector('#'+id), intlForm=intlField('internationalDemoForm'),intlCountry=intlField('intlCountry'),
    intlDirection=intlField('intlDirection'),intlMethod=intlField('intlMethod'),intlRecipient=intlField('intlRecipient'),intlPurpose=intlField('intlPurpose'),
    intlAmount=intlField('intlAmount'),intlReview=intlField('intlReview'),intlTracking=intlField('intlTracking');
  intlCountry.replaceChildren(...Object.entries(intlRoutes).map(([code,r])=>new Option(r.name,code)));
  intlCountry.value='AE';
  const intlMethods={bank:'حساب مصرفي تجريبي',wallet:'محفظة رقمية تجريبية'},intlRecipients={a:'أحمد محمد — مستفيد تجريبي 01',b:'سارة علي — مستفيد تجريبي 02'},intlPurposes={family:'دعم الأسرة',education:'التعليم',personal:'شخصي'};
  let intlDraft=0,intlRows=[];
  const clearIntlDraft=()=>{intlDraft++;intlReview.replaceChildren();};
  function syncIntlFields(){
    const r=intlRoutes[intlCountry.value],currency=intlField('intlCurrency'),prior=currency.value;
    const options=r?[r.currency,...(r.currency==='USD'?[]:['USD'])]:[];
    currency.replaceChildren(...options.map(code=>new Option(code,code)));
    if(options.includes(prior))currency.value=prior;
    const inbound=intlDirection.value==='in';
    intlField('intlCountryLabel').textContent=localized(inbound?'بلد الإرسال':'بلد المستفيد');
    intlField('intlCurrencyLabel').textContent=localized(inbound?'عملة الإرسال':'عملة الاستلام');
    intlField('intlAmountLabel').textContent=localized(inbound?'إجمالي المبلغ الافتراضي بالعملة الأجنبية':'إجمالي المبلغ الافتراضي (SDG)')+(inbound?' ('+currency.value+')':'');
    intlField('intlRecipientHint').textContent=localized('رقم تجريبي فقط')+' · DEMO-'+(intlMethod.value==='wallet'?'W':'B')+(intlRecipient.value==='a'?'01':'02');
  }
  const formatIntlMinor=cents=>money(cents/100n)+'.'+String(cents%100n).padStart(2,'0');
  function intlQuote(){
    const corridor=intlRoutes[intlCountry.value],currency=intlField('intlCurrency').value,amount=intlAmount.value;
    const route=corridor&&(currency===corridor.currency?corridor:currency==='USD'?{...corridor,currency:'USD',rate:1}:null);
    if(!route||!Object.hasOwn(intlMethods,intlMethod.value)||!Object.hasOwn(intlRecipients,intlRecipient.value)||!Object.hasOwn(intlPurposes,intlPurpose.value)||!/^[1-9][0-9]{0,11}$/.test(amount))return null;
    const inbound=intlDirection.value==='in',total=BigInt(amount),fee=(total*2n+99n)/100n,net=total-fee;
    const receive=inbound?net*1000n*100n/BigInt(route.rate):net*BigInt(route.rate)*100n/1000n;
    if(net<=0n||receive<=0n)return null;
    return {country:intlCountry.value,route,inbound,sourceCurrency:inbound?route.currency:'SDG',destinationCurrency:inbound?'SDG':route.currency,method:intlMethod.value,recipient:intlRecipient.value,purpose:intlPurpose.value,total,fee,net,receive};
  }
  const intlFingerprint=()=>[intlDirection.value,intlCountry.value,intlField('intlCurrency').value,intlMethod.value,intlRecipient.value,intlPurpose.value,intlAmount.value].join('|');
  const intlFacts=q=>{
    const rows=[['اتجاه التحويل',localized(q.inbound?'استقبال في السودان':'إرسال من السودان')],[q.inbound?'بلد الإرسال':'بلد المستفيد',localized(q.route.name)],['المستفيد التجريبي',localized(intlRecipients[q.recipient])],
      ['طريقة الاستلام التجريبية',localized(intlMethods[q.method])],['غرض التحويل',localized(intlPurposes[q.purpose])],
      ['إجمالي المبلغ الافتراضي',money(q.total)+' '+q.sourceCurrency],['رسوم افتراضية (2%)',money(q.fee)+' '+q.sourceCurrency],
      ['المبلغ بعد الرسوم',money(q.net)+' '+q.sourceCurrency],['سعر صرف افتراضي لكل 1,000 SDG',q.route.rate+' '+q.route.currency],
      ['موعد الوصول',localized('غير متاح — لا إرسال حقيقي')]];
    return '<dl class="sa-facts">'+rows.map(([label,v])=>'<div><dt>'+escapeHtml(localized(label))+'</dt><dd><bdi>'+escapeHtml(v)+'</bdi></dd></div>').join('')+'</dl>';
  };
  const intlSummary=(q,completed=false)=>'<div class="sa-operation-summary"><h4>'+localized(completed?'اكتملت المحاكاة الدولية':'مراجعة التحويل الدولي التجريبي')+'</h4>'+
    '<span>'+localized('المبلغ الافتراضي للمستفيد')+'</span><strong class="sa-summary-amount"><bdi dir="ltr">'+formatIntlMinor(q.receive)+' '+q.destinationCurrency+'</bdi></strong>'+
    '<p>'+escapeHtml(localized(q.inbound?'استقبال في السودان':'إرسال من السودان'))+' · '+escapeHtml(localized(q.route.name))+' · '+escapeHtml(localized(intlRecipients[q.recipient]))+'</p>'+
    '<p>'+localized('إجمالي المبلغ الافتراضي')+' <bdi dir="ltr">'+money(q.total)+' '+q.sourceCurrency+'</bdi> · '+localized('رسوم افتراضية (2%)')+' <bdi dir="ltr">'+money(q.fee)+' '+q.sourceCurrency+'</bdi></p>'+
    '<p class="sa-detail">'+localized('دون خصم أو إرسال.')+'</p><details class="sa-operation-more"><summary>عرض تفاصيل العملية</summary>'+intlFacts(q)+'</details></div>';
  function showIntlTracking(row){
    intlReview.innerHTML=intlSummary(row.quote,true)+'<div class="sa-operation-summary"><h4>'+localized('تتبع المعاينة')+'</h4>'+
      '<ol class="sa-intl-steps"><li>✓ '+localized('تم إعداد المثال')+'</li><li>✓ '+localized('تمت مراجعة السعر الافتراضي')+'</li><li>✓ '+localized('اكتملت المحاكاة فقط')+'</li></ol>'+
      '<bdi class="sa-statement-ref" dir="ltr">'+escapeHtml(row.ref)+'</bdi><p class="sa-detail">'+localized('هذا المرجع ليس حوالة ولا إيصالًا مصرفيًا.')+'</p></div>';
  }
  function renderIntlTracking(){
    intlTracking.innerHTML='<h4>'+localized('متابعة التحويلات التجريبية')+'</h4><p class="sa-detail">'+localized('سجل محلي لهذه الجلسة، لا يظهر في سجل المحفظة.')+'</p>'+
      (intlRows.map(row=>'<button type="button" class="outline-btn" data-intl-track="'+escapeHtml(row.ref)+'">'+escapeHtml(localized(row.quote.route.name))+' · <bdi dir="ltr">'+formatIntlMinor(row.quote.receive)+' '+row.quote.destinationCurrency+'</bdi> · '+localized('اكتملت المحاكاة فقط')+'</button>').join('')||'<p class="muted">'+localized('لا توجد معاينات بعد.')+'</p>');
  }
  const handleIntlInput=event=>{clearIntlDraft();if(event.target===intlCountry)intlField('intlCurrency').value='';syncIntlFields();};
  intlForm.addEventListener('input',handleIntlInput);
  intlForm.addEventListener('change',handleIntlInput);
  intlForm.addEventListener('submit',event=>{
    event.preventDefault();clearIntlDraft();
    if(!state.token||intlSlot.hidden||root.dataset.currentPage!=='transfers')return;
    const quote=intlQuote();
    if(!quote){intlReview.textContent=localized('أدخل مبلغًا افتراضيًا يكفي الرسوم والتحويل.');return;}
    const generation=intlDraft,session=state.session,fingerprint=intlFingerprint();
    const current=()=>state.token&&state.session===session&&!intlSlot.hidden&&root.dataset.currentPage==='transfers'&&generation===intlDraft&&fingerprint===intlFingerprint();
    intlReview.innerHTML=intlSummary(quote);
    const confirm=document.createElement('button'),cancel=document.createElement('button');
    confirm.type=cancel.type='button';confirm.className='primary';cancel.className='outline-btn';
    confirm.textContent=localized('تأكيد المعاينة');cancel.textContent=localized('إلغاء');
    cancel.addEventListener('click',()=>{if(current())clearIntlDraft();},{once:true});
    confirm.addEventListener('click',()=>{
      if(!current()||!confirm.isConnected||confirm.disabled)return;
      confirm.disabled=cancel.disabled=true;
      const row={quote,ref:'DEMO-INTL-'+crypto.randomUUID()};
      intlRows=[row,...intlRows].slice(0,10);showIntlTracking(row);renderIntlTracking();
    },{once:true});
    intlReview.append(confirm,cancel);confirm.scrollIntoView?.({block:'center'});
  });
  intlTracking.addEventListener('click',event=>{
    const button=event.target.closest('[data-intl-track]');if(!button||!state.token||intlSlot.hidden)return;
    const row=intlRows.find(item=>item.ref===button.dataset.intlTrack);if(row){clearIntlDraft();showIntlTracking(row);}
  });
  syncIntlFields();renderIntlTracking();
  document.addEventListener('sapay:language',()=>{clearIntlDraft();syncIntlFields();renderIntlTracking();});
  root.addEventListener('sapay:logout',()=>{intlRows=[];intlForm.reset();intlCountry.value='AE';clearIntlDraft();syncIntlFields();renderIntlTracking();});
  function setTransferMode(mode) {
    const external=mode==='external',international=mode==='international';
    for (const button of transferModeButtons) button.setAttribute('aria-pressed',String(button.dataset.transferMode===mode));
    pages.transfers.querySelector('#inlineTransfer').hidden=external||international;
    externalSlot.hidden=!external;
    intlSlot.hidden=!international;
    clearIntlDraft();
    bankDetails.hidden=true;
    if(external) paintSimulation('bank');
    else if(simulation.parentElement===externalSlot) { simAmount.value=''; clearBillDraft(); }
  }
  for(const directory of [governmentDirectory,billDetail.querySelector('[data-directory="telecom"]')]){
    directory.addEventListener('click',event=>{
      const button=(event.target?.closest?event.target:event.target?.parentElement)?.closest('[data-directory-provider]');
      if(!button||!state.token)return;
      const kind=button.dataset.directoryKind==='government'?'government':simType.value==='internet'?'internet':'telecom';
      if(simType.value!==kind)return;
      paintSimulation(kind,button.dataset.directoryProvider);
      simulation.scrollIntoView?.({block:'start'});
      (kind==='telecom'?simPhone:simAmount).focus();
    });
  }
  bankDirectory.addEventListener('click',event=>{const button=event.target.closest('[data-bank-provider]');if(!button||simType.value!=='bank'||externalSlot.hidden||!bankNames.includes(button.dataset.bankProvider))return;paintSimulation('bank',button.dataset.bankProvider);simAmount.focus();});
  pages.transfers.addEventListener('click',event=>{
    const mode=event.target.closest('[data-transfer-mode]');
    const quick=event.target.closest('[data-quick-amount]');
    if(mode) setTransferMode(mode.dataset.transferMode);
    if(quick) { $('inlineAmount').value=quick.dataset.quickAmount; $('inlineAmount').dispatchEvent(new Event('input',{bubbles:true})); }
  });
  pages.services.addEventListener('click',event=>{
    const tile=event.target.closest('[data-bill]');
    if(tile) { paintSimulation(tile.dataset.bill); go('bill-detail'); }
  });
  pages.government.addEventListener('click',event=>{
    const tile=event.target.closest('[data-govt]');
    if(!tile) return;
    const label=govtTiles.find(([id])=>id===tile.dataset.govt)?.[1];
    if(label) { paintSimulation('government',label); go('government-detail'); }
  });
  simType.addEventListener('change',()=>{
    if(simulation.parentElement===externalSlot && externalTypes.includes(simType.value)){if(simType.value==='international')setTransferMode('international');else paintSimulation(simType.value);}
  });
  simProvider.addEventListener('change',()=>{
    if(simulation.parentElement===governmentSlot) simulation.querySelector('#simTitle').textContent=simProvider.value;
    syncSimulationSelection();
  });
  const simulationForm=simulation.querySelector('#serviceSimulation');
  root.addEventListener('sapay:data',()=>syncPaymentWallet(simWallet,isDemoBill(simType.value)&&!isLocalEducation()&&!isLocalGovernment()));
  root.addEventListener('sapay:logout',()=>syncPaymentWallet(simWallet,false));
  simWallet.addEventListener('change',()=>{simWallet.dataset.selectedWallet=simWallet.value;});
  simulationForm.addEventListener('input',clearBillDraft);
  simulationForm.addEventListener('change',clearBillDraft);
  simulationForm.addEventListener('submit',async event=>{
    event.preventDefault();
    const amount=simAmount.value,kind=simType.value,provider=simProvider.value;
    clearBillDraft();
    const localEducation=isLocalEducation(),localGovernment=isLocalGovernment(),localOnly=localEducation||localGovernment;
    if(!/^[1-9][0-9]{0,11}$/.test(amount)){simReview.textContent='أدخل مبلغًا افتراضيًا صحيحًا أكبر من صفر.';return;}
    if(!Object.hasOwn(simOptions,kind)||(!localOnly&&!simOptions[kind].includes(provider))){simReview.textContent='اختر الجهة أو الخدمة التجريبية أولًا.';return;}
    if(isDemoBill(kind)&&!localOnly){
      if(!state.token||journalPending||journalError){simReview.textContent='تعذر تجهيز العملية. حدّث سجل المعاملات ثم حاول مجددًا.';return;}
      const wallet=demoPaymentWallet(simWallet.value);
      if(!wallet){simReview.textContent='أنشئ محفظة بالجنيه السوداني أولًا.';return;}
      const phone=simPhone.value.trim();
      if(kind==='telecom'&&!/^0[0-9]{9}$/.test(phone)){
        simReview.textContent='أدخل رقمًا تجريبيًا من 10 أرقام يبدأ بصفر.';return;
      }
      const phoneSuffix=kind==='telecom'?phone.slice(-4):'';
      const draft={walletId:wallet.id,kind,provider,amountMinor:amount,...(phoneSuffix?{phoneSuffix}:{})};
      const session=state.session,generation=billDraftGeneration;
      const page=kind==='government'?'government-detail':'bill-detail';
      const current=()=>state.token&&state.session===session&&root.dataset.currentPage===page&&
        generation===billDraftGeneration&&simType.value===kind&&simProvider.value===provider&&simAmount.value===amount&&simWallet.value===wallet.id&&!journalPending&&!journalError&&
        (kind!=='telecom'||simPhone.value.trim()===phone);
      let retry;
      try{retry=await hasPendingDemoPayment(draft);}catch{
        if(current())simReview.textContent='تعذّر تجهيز الخصم التجريبي بأمان.';
        return;
      }
      if(!current())return;
      if(!retry&&BigInt(amount)>BigInt(wallet.balanceMinor)){
        simReview.textContent='رصيد المحفظة التجريبي غير كافٍ.';return;
      }
      const details=document.createElement('p');
      const providerName=document.createElement('span');providerName.textContent=provider;
      details.append(providerName,document.createTextNode(' · '));
      const value=document.createElement('bdi');value.dir='ltr';value.textContent=money(amount)+' SDG';
      details.append(value,document.createTextNode(' · '+localized('المحفظة')+' '));
      const walletRef=document.createElement('bdi');walletRef.dir='ltr';walletRef.textContent=walletNumber(wallet.id);details.append(walletRef);
      const confirm=document.createElement('button');confirm.type='button';confirm.className='primary';confirm.textContent='تأكيد خصم تجريبي';
      const cancel=document.createElement('button');cancel.type='button';cancel.className='outline-btn';cancel.textContent='إلغاء';
      const feedback=document.createElement('p');feedback.setAttribute('role','status');
      cancel.addEventListener('click',clearBillDraft,{once:true});
      confirm.addEventListener('click',async()=>{
        if(!current()||!confirm.isConnected||confirm.disabled)return;
        confirm.disabled=cancel.disabled=true;
        feedback.textContent='جارٍ التحقق من الخصم التجريبي…';
        try{
          const result=await payDemoWallet(draft);
          if(!result)return;
          if(current()){
            simAmount.value='';
            simPhone.value='';
            simReview.innerHTML='<div class="sa-operation-summary"><h4>إيصال فاتورة تجريبي</h4><strong class="sa-summary-amount">'+demoMoney(result.amountMinor)+'</strong><p>'+escapeHtml(provider)+'</p><p class="sa-detail">لم تُرسل أموال إلى أي جهة.</p><details class="sa-operation-more"><summary>عرض تفاصيل الإيصال</summary>'+billReceiptMarkup({...result,phoneSuffix,provider})+'</details></div>';
          }
          if(state.token&&state.session===session){
            const synced=await refreshData(result.journalEntryId);
            if(state.token&&state.session===session)toast(synced?'تم دفع الفاتورة التجريبية وتحديث الرصيد.':'تم تسجيل العملية؛ تعذرت مطابقة السجل. حدّث سجل المعاملات قبل بدء عملية أخرى.',synced?'success':'error');
          }
        }catch(error){if(current()){feedback.textContent=error.message;toast(error.message,'error');}}
        finally{if(current()&&confirm.isConnected)confirm.disabled=cancel.disabled=false;}
      });
      simReview.append(details,confirm,cancel,feedback);
      confirm.scrollIntoView?.({block:'nearest',inline:'nearest'});
      return;
    }
    // External transfers and directory-only university/government previews are local demonstrations.
    // Never create a ledger debit or represent a real quote/issued receipt.
    const page=localGovernment?'government-detail':localEducation?'bill-detail':'transfers';
    if(!state.token||root.dataset.currentPage!==page||(!localOnly&&(!externalTypes.includes(kind)||externalSlot.hidden)))return;
    const session=state.session,generation=billDraftGeneration;
    const current=()=>state.token&&state.session===session&&generation===billDraftGeneration&&
      root.dataset.currentPage===page&&(localGovernment?isLocalGovernment():localEducation?isLocalEducation():!externalSlot.hidden)&&simType.value===kind&&simProvider.value===provider&&simAmount.value===amount;
    const display=()=>'<dl class="sa-facts"><div><dt>نوع الخدمة</dt><dd>'+escapeHtml(localGovernment?'خدمة حكومية تجريبية':localEducation?'رسوم جامعات':kind==='bank'?'تحويل مصرفي تجريبي':'تحويل دولي تجريبي')+'</dd></div>'+
      '<div><dt>الجهة أو الخدمة التجريبية</dt><dd>'+escapeHtml(provider)+'</dd></div>'+
      '<div><dt>المبلغ الافتراضي</dt><dd dir="ltr">'+money(amount)+' SDG</dd></div>'+
      '<div><dt>'+ (localOnly?'الرسوم الرسمية':'الرسوم وسعر الصرف') +'</dt><dd>'+ (localOnly?'غير متاحة في المعاينة':'غير متاحين في المعاينة') +'</dd></div></dl>';
    simReview.innerHTML='<div class="sa-operation-summary"><h4>مراجعة المحاكاة</h4><strong class="sa-summary-amount">'+demoMoney(amount)+'</strong><p>'+escapeHtml(provider)+'</p><p class="sa-detail">دون خصم أو إرسال.</p><details class="sa-operation-more"><summary>عرض تفاصيل العملية</summary>'+display()+'</details></div>';
    const confirm=document.createElement('button');confirm.type='button';confirm.className='primary';confirm.textContent='تأكيد المعاينة';
    const cancel=document.createElement('button');cancel.type='button';cancel.className='outline-btn';cancel.textContent='إلغاء';
    cancel.addEventListener('click',()=>{if(current())clearBillDraft();},{once:true});
    confirm.addEventListener('click',()=>{
      if(!current()||!confirm.isConnected||confirm.disabled)return;
      confirm.disabled=cancel.disabled=true;
      const ref='DEMO-PREVIEW-'+crypto.randomUUID();
      simReview.innerHTML='<div class="sa-operation-summary"><h4>اكتملت المحاكاة</h4><strong class="sa-summary-amount">'+demoMoney(amount)+'</strong><p>'+escapeHtml(provider)+'</p>'+
        '<p class="sa-detail">دون خصم.</p><details class="sa-operation-more"><summary>عرض تفاصيل العملية</summary>'+display()+
        '<p>معرّف المعاينة فقط</p><bdi class="sa-statement-ref" dir="ltr">'+escapeHtml(ref)+'</bdi>'+
        '<p class="sa-detail">لا يظهر في سجل المحفظة.</p></details></div>';
    },{once:true});
    simReview.append(confirm,cancel);
    confirm.scrollIntoView?.({block:'nearest',inline:'nearest'});
  });
  paintSimulation('electricity');
  root.addEventListener('sapay:logout',()=>{setTransferMode('internal');paintSimulation('electricity');go('home','reset');});
  const publicInstitutions=['جامعة الخرطوم','جامعة السودان للعلوم والتكنولوجيا','جامعة النيلين','جامعة بحري','جامعة أم درمان الإسلامية','جامعة الجزيرة','جامعة وادي النيل','جامعة شندي','جامعة كسلا','جامعة القضارف','جامعة البحر الأحمر','جامعة دنقلا','جامعة سنار','جامعة النيل الأزرق','جامعة كردفان','جامعة الفاشر','جامعة زالنجي','جامعة نيالا','جامعة بخت الرضا','جامعة القرآن الكريم والعلوم الإسلامية','جامعة الإمام المهدي','جامعة غرب كردفان','جامعة الدلنج','جامعة شرق كردفان','جامعة الجنينة','جامعة الضعين','جامعة المناقل','جامعة مروي التكنولوجية','جامعة السودان المفتوحة'];
  const privateInstitutions=['جامعة الأحفاد للبنات','جامعة السودان العالمية','جامعة أم درمان الأهلية','جامعة العلوم والتقانة','جامعة العلوم الطبية والتكنولوجيا','جامعة المستقبل','جامعة المغتربين','جامعة ود مدني الأهلية','الجامعة الوطنية','جامعة المشرق','جامعة الرازي','الجامعة العربية المفتوحة','جامعة قاردن سيتي','جامعة ابن سينا','جامعة الشيخ عبدالله البدري','جامعة النيل','جامعة البيان','جامعة النصر','جامعة الشرق للعلوم والتكنولوجيا','جامعة بورتسودان الأهلية','كلية شرق النيل','كلية المدار','كلية السودان الجامعية للبنات','أكاديمية السودان للعلوم المصرفية والمالية','كلية كمبوني للعلوم والتكنولوجيا','كلية الإمام الهادي','كلية غرب النيل','كلية بحري الأهلية','كلية أم درمان للعلوم والتكنولوجيا','كلية اليرموك','كلية الكاملين للعلوم والتقانة','كلية النور للعلوم والتكنولوجيا','كلية ستارز للعلوم الطبية والتقنية','كلية الحكمة للعلوم والتكنولوجيا','كلية النهضة','كلية الصفوة','كلية السلامة للعلوم والتكنولوجيا','كلية الريادة','كلية الأفق للعلوم والتكنولوجيا','كلية مكة التقنية لطب العيون','كلية نبتة','كلية الجزيرة للعلوم الطبية والتكنولوجيا','كلية الفجر للعلوم والتكنولوجيا','كلية فكتوريا للعلوم والتكنولوجيا','كلية القضارف للعلوم والتكنولوجيا','كلية المعرفة للعلوم والتكنولوجيا','كلية رويال للعلوم والتكنولوجيا','كلية شمال كردفان','كلية دار العلوم والتكنولوجيا','كلية المدائن للعلوم الطبية والتكنولوجيا'];
  const renderInstitutions=(items,root)=>{root.innerHTML=items.map(name=>'<button type="button" class="institution-chip" data-institution="'+escapeHtml(name)+'" aria-pressed="'+String(simType.value==='education'&&simProvider.value===name)+'">'+markHtml(providerMarks.get(name))+'<span>'+escapeHtml(name)+''+(simOptions.education.includes(name)?'<small>خصم تجريبي</small>':'')+'</span></button>').join('');};
  const publicRoot=billDetail.querySelector('#publicInstitutions');
  const privateRoot=billDetail.querySelector('#privateInstitutions');
  const institutionSearch=billDetail.querySelector('#institutionSearch');
  const filterInstitutions=()=>{
    const query=normalizeInstitution(institutionSearch.value);
    const matches=name=>normalizeInstitution(name).includes(query)||normalizeInstitution(localized(name)).includes(query);
    renderInstitutions(sortedInstitutions(publicInstitutions.filter(matches)),publicRoot);
    renderInstitutions(sortedInstitutions(privateInstitutions.filter(matches)),privateRoot);
  };
  institutionSearch.addEventListener('input',filterInstitutions);
  document.addEventListener('sapay:language',()=>{
    if(state.token&&state.wallets.length){renderWallets();paintHistory($('homeHistory'),journalRows.slice(0,3),'لا توجد عمليات مسجلة حتى الآن.');renderHistory();root.dispatchEvent(new Event('sapay:data'));}
    filterInstitutions();
    if(simType.value==='education'){
      const selected=simProvider.value;
      populateInstitutionsForSimulation(selected);
      if(!selected)simProvider.selectedIndex=-1;
    }
  });
  filterInstitutions();
  billDetail.addEventListener('click',event=>{
    const item=(event.target?.closest?event.target:event.target?.parentElement)?.closest('[data-institution]');
    if(!item||simType.value!=='education'||simulation.parentElement!==billSlot)return;
    simAmount.value='';
    clearBillDraft();
    const name=item.dataset.institution;
    if(!isDirectoryUniversity(name))return;
    populateInstitutionsForSimulation(name);
    syncSimulationSelection();
    simAmount.focus();
  });
  const statementDate=day=>day.split('-').reverse().join('/');
  const calendar='<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4m8-4v4"/></svg>';
  // Same demo ledger and route behavior as Build 28; native print is intentionally separate.
  let pendingSale=null;
  const pos={get pending(){return pendingSale;},cancel(){pendingSale=null;},statement:posStatement,
    today(){const day=posDay(new Date());return posStatement(day,day);}};
  const merchantPage=pages['merchant-sale'], merchantStatement=pages['merchant-statement'];
  const posMoney=amount=>'<bdi dir="ltr">'+money(amount)+' SDG</bdi>';
  const posNotice='<p class="sa-detail">هذه محاكاة تستخدم رصيد المحفظة التجريبية فقط. لا تتم مدفوعات حقيقية.</p>';
  const shop='<p>'+posFixture.merchant+'</p><p>رقم التاجر التجريبي: <bdi dir="ltr">'+posFixture.merchantNo+'</bdi></p>';
  merchantPage.innerHTML=screenTitle('نقطة البيع التجريبية','account')+posNotice+
    '<section class="panel sa-pos-section cyan-pos-machine-section">'+
    '<div class="sa-pos-terminal" id="posTerminal" aria-label="ماكينة الدفع الإلكترونية SApay POS الافتراضية">'+
    '<div class="sa-pos-machine-top"><div class="sa-pos-printer-slot" aria-hidden="true"></div><span class="sa-logo"><img src="/icons/sapay-compact.png" alt="" width="32" height="32"></span><b dir="ltr">SApay POS</b><span class="sa-pos-machine-led" aria-hidden="true"></span></div>'+
    '<div class="sa-pos-machine-bezel"><div class="sa-pos-machine-screen">'+
    '<header class="sa-pos-display-head"><span>استقبال الدفع التجريبي</span><svg viewBox="0 0 32 32" width="25" height="25" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="2.1" aria-hidden="true"><path d="M10 11a7 7 0 0 1 0 10M16 7a13 13 0 0 1 0 18M22 3a19 19 0 0 1 0 26"/></svg></header>'+
    '<div class="sa-pos-machine-amount"><span class="sa-pos-amount-label">مبلغ البيع الحالي</span><output id="posTerminalAmount" dir="ltr">—</output><p id="posTerminalStatus" role="status">جاهزة لاستقبال الدفع التجريبي</p><p id="posTerminalMethod" class="sa-detail">عرض QR</p></div>'+
    '<div id="posTerminalQr" class="sa-pos-terminal-qr" hidden></div>'+
    '<form id="posForm"><label for="posWallet">محفظة الخصم</label><select id="posWallet" required></select><label for="posAmount">مبلغ البيع (جنيه سوداني)</label><input id="posAmount" type="text" inputmode="numeric" data-sapay-numeric="whole" maxlength="12" required dir="ltr" placeholder="مثال: 5000" aria-describedby="posAmountHint"><p class="sa-detail" id="posAmountHint">أدخل المبلغ المراد خصمه من رصيد العميل وإضافته إلى رصيد التاجر عند التأكيد فقط.</p>'+
    '<label for="posMethod">وسيلة التحصيل</label><select id="posMethod"><option value="qr">عرض QR</option><option value="nfc">محاكاة NFC</option><option value="number">رقم العميل</option></select>'+
    '<div id="posCustomerWrap" hidden><label for="posCustomer">رقم العميل التجريبي</label><input id="posCustomer" type="text" inputmode="numeric" data-sapay-numeric="digits" maxlength="10" dir="ltr" autocomplete="off" placeholder="'+posFixture.customerNo+'"><small class="muted">رقم العميل التجريبي: <bdi dir="ltr">'+posFixture.customerNo+'</bdi></small></div>'+
    '<button class="primary" type="submit">إنشاء بيع تجريبي</button></form>'+
    '</div></div><div class="sa-pos-machine-bottom"><span dir="ltr">SApay</span><span class="sa-pos-machine-reader" aria-hidden="true"></span><span>محاكاة</span></div>'+
    '<div id="posTerminalPaper" class="sa-pos-terminal-paper" hidden></div></div>'+
    shop+'<div id="posBalances"></div><div id="posResult" aria-live="polite"></div></section>'+
    '<button class="outline-btn full" type="button" data-go="merchant-statement">كشف حساب التاجر</button><button class="outline-btn full" type="button" data-go="merchant-profile">ملف التاجر التجريبي</button>';
  merchantStatement.innerHTML=screenTitle('كشف حساب التاجر','merchant-sale')+posNotice+
    '<section class="panel sa-pos-section"><form id="merchantStatementForm" class="sa-statement-form"><div class="sa-statement-dates">'+
    '<div><label for="posFrom">'+calendar+'من تاريخ</label><input id="posFrom" type="date" aria-describedby="posDateError"></div>'+
    '<div><label for="posTo">'+calendar+'إلى تاريخ</label><input id="posTo" type="date" aria-describedby="posDateError"></div></div>'+
    '<button class="primary" type="submit">عرض الكشف</button><p class="sa-detail" id="posDateError" role="alert" hidden></p>'+
    '</form><div id="posStatement" aria-live="polite"></div></section>';
  const posGet=id=>merchantPage.querySelector('#'+id);
  const stmtGet=id=>merchantStatement.querySelector('#'+id);
  const posForm=posGet('posForm'), posAmount=posGet('posAmount'), posMethod=posGet('posMethod'),posWallet=posGet('posWallet'),
    posCustomer=posGet('posCustomer'), posCustomerWrap=posGet('posCustomerWrap'), posResult=posGet('posResult');
  const posFrom=stmtGet('posFrom'),posTo=stmtGet('posTo'),statementOutput=stmtGet('posStatement'),posDateError=stmtGet('posDateError');
  const terminal=posGet('posTerminal'),terminalAmount=posGet('posTerminalAmount'),terminalStatus=posGet('posTerminalStatus'),
    terminalMethod=posGet('posTerminalMethod'),terminalQr=posGet('posTerminalQr'),terminalPaper=posGet('posTerminalPaper');
  function terminalState(status,amount,tone='ready',method=posMethod.value){
    terminal.dataset.terminalTone=tone;
    const normalized=normalizePosDigits(String(amount??''));
    terminalAmount.textContent=/^[1-9][0-9]{0,11}$/.test(normalized)?money(normalized)+' SDG':'—';
    terminalStatus.textContent=localized(status);
    terminalMethod.textContent=localized(posMethods[method]||'عرض QR');
    terminalQr.replaceChildren();terminalQr.hidden=true;
    if(tone!=='success'){terminalPaper.replaceChildren();terminalPaper.hidden=true;}
  }
  const terminalDraft=()=>terminalState('جاهزة لاستقبال الدفع التجريبي',posAmount.value);
  const clearPosValidation=()=>{
    if(pos.pending)return;
    for(const field of [posAmount,posCustomer])field.removeAttribute('aria-invalid');
    if(terminal.dataset.terminalTone==='error'){
      posResult.replaceChildren();
      if($('toast').dataset.tone==='error'){$('toast').classList.remove('show');clearTimeout(toastTimer);}
    }
    terminalDraft();
  };
  const rejectPos=(message,field)=>{
    posResult.textContent=message;
    terminalState(message,posAmount.value,'error');
    if(field){field.setAttribute('aria-invalid','true');field.focus();}
    toast(message,'error');
  };
  posWallet.addEventListener('change',()=>{posWallet.dataset.selectedWallet=posWallet.value;clearPosValidation();renderPosBalances();});
  posAmount.addEventListener('input',clearPosValidation);
  posMethod.addEventListener('change',clearPosValidation);
  posCustomer.addEventListener('input',clearPosValidation);

  let posApplied={from:'',to:''};
  function setPosDateError(text) {
    posDateError.textContent=text;
    posDateError.hidden=!text;
    for(const field of [posFrom,posTo])field.setAttribute('aria-invalid',text?'true':'false');
  }
  for(const field of [posFrom,posTo])field.addEventListener('input',()=>setPosDateError(''));
  const posFields=()=>{const needsNumber=posMethod.value==='number';posCustomerWrap.hidden=!needsNumber;posCustomer.disabled=!needsNumber;posCustomer.required=needsNumber;if(!needsNumber)posCustomer.value='';};
  posMethod.addEventListener('change',posFields);
  const posRefShort=ref=>'<bdi dir="ltr">…'+escapeHtml(ref.slice(-6))+'</bdi>';
  const posRefDetails=ref=>'<div class="sa-pos-reference-line"><details class="sa-pos-reference"><summary>'+posRefShort(ref)+
    '</summary><bdi dir="ltr">'+escapeHtml(ref)+'</bdi></details>'+
    '<button type="button" class="text-btn" data-copy-pos-ref="'+escapeHtml(ref)+'" aria-label="نسخ مرجع العملية">نسخ</button></div>';
  function posReceipt(receipt) {
    return '<dl class="sa-facts sa-pos-receipt">'+
      '<div><dt>اسم المحل</dt><dd>'+escapeHtml(receipt.merchant)+'</dd></div>'+
      '<div><dt>المبلغ</dt><dd>'+posMoney(receipt.total)+'</dd></div>'+
      '<div><dt>وسيلة التحصيل</dt><dd>'+posMethods[receipt.method]+'</dd></div>'+
      '<div><dt>وقت تسجيل العملية</dt><dd><bdi dir="ltr">'+dateMarkup(new Date(receipt.recordedAt),'merchant-receipt')+'</bdi></dd></div>'+
      '<div><dt>مرجع العملية</dt><dd>'+posRefDetails(receipt.ref)+'</dd></div></dl>';
  }
  function renderPosBalances() {
    syncPaymentWallet(posWallet);
    const today=pos.today(),statement=posStatement(),available=!journalPending&&!journalError;
    const customer=demoPaymentWallet(posWallet.value);
    posGet('posBalances').innerHTML='<dl class="sa-statement-totals"><div><dt>مبيعات اليوم (UTC+02)</dt><dd>'+(available?posMoney(today.sales):'—')+'</dd></div>'+
      '<div><dt>عمليات البيع المكتملة اليوم</dt><dd><bdi dir="ltr">'+(available?today.rows.length:'—')+'</bdi></dd></div>'+
      '<div><dt>رصيد العميل في المحاكاة</dt><dd>'+(available&&customer?posMoney(customer.balanceMinor):'—')+'</dd></div>'+
      '<div><dt>رصيد التاجر في المحاكاة</dt><dd>'+(available?posMoney(statement.balance):'—')+'</dd></div></dl>'+
      '<p class="sa-detail">'+(available?'إجمالي عمليات البيع المكتملة: <bdi dir="ltr">'+statement.rows.length+'</bdi> · رصيد التاجر يشمل جميع الأيام.':journalError?'تعذّر تحديث سجل العمليات.':'جارٍ تحميل السجل…')+'</p>';
  }
  async function copyPosReference(event) {
    const button=event.target.closest?.('[data-copy-pos-ref]');
    const ref=button?.dataset.copyPosRef;
    if(!state.token||!ref||
      (pos.pending?.ref!==ref&&!pos.statement().rows.some(row=>row.ref===ref)))return;
    const session=state.session;
    try {
      await navigator.clipboard.writeText(ref);
      if(state.session===session&&state.token)toast(localized('تم نسخ مرجع العملية.'));
    } catch {
      const details=button.closest('.sa-pos-reference-line')?.querySelector('details');
      if(state.session!==session||!state.token)return;
      if(details)details.open=true;
      toast(localized('تعذّر النسخ. يمكنك تحديد المرجع الكامل ونسخه.'));
    }
  }
  posResult.addEventListener('click',copyPosReference);
  statementOutput.addEventListener('click',copyPosReference);
  let statementPaper=null,statementPaperHost=null;
  function clearStatementPaper() {
    statementPaperHost?.replaceChildren();
    statementPaper=statementPaperHost=null;
  }
  function renderMerchantStatement() {
    clearStatementPaper();
    if(!state.token){statementOutput.replaceChildren();return;}
    if(journalError){statementOutput.textContent=journalError;return;}
    const {from,to}=posApplied;
    const range=(label,day)=>day?'<span>'+label+' <bdi dir="ltr">'+escapeHtml(statementDate(day))+'</bdi></span>':'';
    const period=from||to?'<p class="sa-detail">'+[range('من تاريخ',from),range('إلى تاريخ',to)].filter(Boolean).join(' · ')+'</p>':'';
    const result=pos.statement(from,to);
    statementOutput.innerHTML=period+'<dl class="sa-statement-totals"><div><dt>إجمالي المبيعات للفترة</dt><dd>'+posMoney(result.sales)+'</dd></div>'+
      '<div><dt>عدد عمليات البيع المكتملة</dt><dd>'+result.rows.length+'</dd></div>'+
      '<div><dt>رصيد التاجر في المحاكاة</dt><dd>'+posMoney(result.balance)+'</dd></div></dl>'+
      (result.rows.map(row=>'<details class="sa-pos-record"><summary><bdi dir="ltr">'+posDay(row.recordedAt).split('-').reverse().join('/')+
       '</bdi> · '+posMoney(row.total)+' · '+posRefShort(row.ref)+'</summary>'+posReceipt(row)+
       '<button class="outline-btn" type="button" data-pos-receipt="'+escapeHtml(row.ref)+'">معاينة A4</button>'+
       '<div data-pos-receipt-slot></div></details>').join('')||'<div class="sa-statement-empty"><span class="sa-empty-icon" aria-hidden="true">'+calendar+
        '</span><p>لا توجد عمليات مكتملة في هذه الفترة.</p></div>');
  }
  stmtGet('merchantStatementForm').addEventListener('submit',event=>{
    event.preventDefault();
    if(!state.token)return;
    const from=posFrom.value,to=posTo.value;
    if(from&&to&&from>to){
      setPosDateError(localized('تاريخ البداية يجب ألا يتجاوز تاريخ النهاية.'));
      posTo.focus();
      return;
    }
    setPosDateError('');
    posApplied={from,to};
    renderMerchantStatement();
  });
  statementOutput.addEventListener('click',event=>{
    if(!state.token||root.dataset.currentPage!=='merchant-statement')return;
    const button=event.target.closest?.('[data-pos-receipt]');
    const host=button?.closest('details')?.querySelector('[data-pos-receipt-slot]');
    if(!host)return;
    const {from,to}=posApplied;
    const receipt=pos.statement(from,to).rows.find(row=>row.ref===button.dataset.posReceipt);
    if(!receipt)return;
    clearStatementPaper();
    const session=state.session;
    statementPaper=createSaleReceiptA4(receipt,paper=>statementPaper===paper&&Boolean(state.token)&&
      state.session===session&&root.dataset.currentPage==='merchant-statement');
    statementPaperHost=host;
    statementPaper.open=true;
    host.append(statementPaper);
    statementPaper.querySelector('summary')?.focus();
  });
  function posButton(label,style,action) {
    const button=document.createElement('button');
    button.type='button';button.className=style;button.textContent=label;
    button.addEventListener('click',action);
    return button;
  }
  function attachPosA4Print(paper,makeJob,isCurrent) {
    if(nativeRuntime?!getNativeA4Printer():typeof window.print!=='function')return;
    const status=document.createElement('p');status.setAttribute('role','status');
    const current=()=>paper.open&&isCurrent(paper);
    const button=posButton('طباعة A4','outline-btn',()=>{
      if(!current())return;
      if(nativeRuntime){void requestNativeA4(makeJob(),button,status,current);return;}
      status.textContent='';
      try {printPosWebA4(paper);} catch {status.textContent=localized('تعذّر فتح طباعة A4 على هذا الجهاز.');}
    });
    paper.append(button,status);
  }
  let completedPaper=null;
  const posQrDialog=document.createElement('dialog');
  posQrDialog.id='posQrDialog';posQrDialog.className='dialog cyan-pos-qr-dialog';
  posQrDialog.setAttribute('aria-labelledby','posQrTitle');document.body.append(posQrDialog);
  function createSaleReceiptA4(receipt,isCurrent) {
    const title='إيصال بيع تجريبي';
    const notice='إيصال تجريبي فقط؛ لم تُرسل أموال حقيقية.';
    const fields=[
      ['اسم المحل',receipt.merchant,false],['رقم التاجر التجريبي:',receipt.merchantNo,true],
      ['المبلغ',money(receipt.total)+' SDG',true],['وسيلة التحصيل',posMethods[receipt.method],false],
      ['مرجع العملية',receipt.ref,true],['وقت تسجيل العملية',posReceiptTime(receipt.recordedAt),true]
    ];
    const paper=document.createElement('details');
    paper.className='sa-pos-paper-panel sa-pos-sale-paper';
    paper.innerHTML='<summary>معاينة A4</summary><div class="sa-pos-paper">'+
      '<img src="/icons/sapay-compact.png" alt="SApay" width="48" height="48">'+
      '<h4>'+title+'</h4><dl class="sa-facts sa-pos-receipt">'+
      fields.map(([label,value,ltr])=>'<div><dt>'+label+'</dt><dd>'+
        (ltr?'<bdi dir="ltr">'+escapeHtml(value)+'</bdi>':escapeHtml(value))+'</dd></div>').join('')+
      '</dl><p>'+notice+'</p></div>';
    attachPosA4Print(paper,()=>({title:localized(title),notice:localized(notice),rtl:language()==='ar',
      rows:fields.map(([label,value,ltr])=>printField(label,ltr?value:localized(value),ltr))}),isCurrent);
    return paper;
  }
  function displayPendingSale(sale) {
    completedPaper=null;
    posForm.hidden=true;terminalState('بانتظار مسح أو تأكيد العميل',sale.total,'pending',sale.method);
    posResult.innerHTML='<h3 class="sa-title">بانتظار تأكيد العميل التجريبي</h3>'+shop+'<p>'+posMoney(sale.total)+'</p>'+
      '<p class="sa-detail">مرجع طلب البيع</p>'+posRefDetails(sale.ref);
    const session=state.session;
    let phase='pending';
    const isCurrent=()=>Boolean(state.token)&&state.session===session&&pos.pending===sale&&root.dataset.currentPage==='merchant-sale';
    let qrPreview=null;
    if(sale.method==='qr'&&typeof window.qrcode==='function') {
      const code=window.qrcode(0,'M');
      const qrPayload='SAPAY-DEMO:'+sale.merchantNo+':'+sale.total.toString()+':SDG:'+sale.ref;
      code.addData(qrPayload);
      code.make();
      const svg=code.createSvgTag({cellSize:1,margin:4,scalable:true,title:'رمز QR تجريبي'});
      const qr=document.createElement('div'); qr.className='sa-pos-qr';qr.innerHTML=svg;
      const paper=document.createElement('details');
      paper.className='sa-pos-paper-panel';
      paper.innerHTML='<summary>معاينة ورقة QR بحجم A4</summary><div class="sa-pos-paper">'+
        '<img src="/icons/sapay-compact.png" alt="SApay" width="48" height="48">'+shop+
        '<p>'+posMoney(sale.total)+'</p><p>المرجع: <bdi dir="ltr">'+escapeHtml(sale.ref)+'</bdi></p>'+svg+
        '<p>رمز لمحاكاة البيع فقط. لا يُستخدم للدفع الحقيقي.</p></div>';
      attachPosA4Print(paper,()=>({title:localized('ورقة QR للبيع التجريبي'),
        notice:localized('رمز لمحاكاة البيع فقط. لا يُستخدم للدفع الحقيقي.'),rtl:language()==='ar',qr:qrPayload,rows:[
          printField('اسم المحل',localized(sale.merchant)),printField('رقم التاجر التجريبي:',sale.merchantNo,true),
          printField('المبلغ',money(sale.total)+' SDG',true),printField('مرجع العملية',sale.ref,true)
        ]}),()=>phase==='pending'&&isCurrent());
      qrPreview=qr;terminalQr.replaceChildren(qr.cloneNode(true));terminalQr.hidden=false;posResult.append(paper);
    }
    const reviewLabel={qr:'محاكاة مسح QR',nfc:'محاكاة لمس NFC',number:'عرض العملية للعميل التجريبي'}[sale.method];
    const reviewButton=posButton(reviewLabel,'primary',()=>{
      if(!isCurrent()||phase!=='pending')return;
      phase='review';if(posQrDialog.open)posQrDialog.close();terminalState('راجع البيع قبل التأكيد',sale.total,'pending',sale.method);
      posResult.innerHTML='<h3 class="sa-title">راجع البيع قبل التأكيد</h3>'+shop+'<p>'+posMoney(sale.total)+'</p>'+
        '<p class="sa-detail">بعد التأكيد يُخصم المبلغ من محفظة العميل التجريبية <bdi dir="ltr">'+escapeHtml(walletNumber(sale.walletId))+'</bdi> ويضاف إلى رصيد التاجر. لا تُطلب بيانات حقيقية.</p>';
      const feedback=document.createElement('p');feedback.setAttribute('role','status');
      const confirm=posButton('تأكيد البيع التجريبي','primary',async()=>{
        if(!isCurrent()||phase!=='review'||confirm.disabled)return;
        phase='posting';confirm.disabled=cancel.disabled=true;terminalState('جارٍ التحقق من الخصم التجريبي…',sale.total,'pending',sale.method);
        feedback.textContent='جارٍ التحقق من الخصم التجريبي…';
        let result;
        try{
          result=await payDemoWallet({walletId:sale.walletId,kind:'pos',method:sale.method,amountMinor:sale.total.toString()});
        }catch(error){
          phase='review';confirm.disabled=cancel.disabled=false;
          if(isCurrent()){feedback.textContent=error.message;terminalState('تعذّر إكمال البيع التجريبي',sale.total,'error',sale.method);toast(error.message,'error');}
          return;
        }
        if(!result)return;
        const showResult=isCurrent();
        if(state.session===session&&pos.pending===sale)pos.cancel();
        if(!showResult){
          if(state.session===session){posResult.replaceChildren();posForm.hidden=false;await refreshData();}
          return;
        }
        const receipt={...sale,ref:result.journalEntryId,recordedAt:result.createdAt};
        terminalState('تم البيع التجريبي',receipt.total,'success',receipt.method);
        terminalPaper.innerHTML='<strong dir="ltr">SApay</strong><span>إيصال معاينة</span><bdi dir="ltr">'+money(receipt.total)+' SDG</bdi><bdi dir="ltr">…'+escapeHtml(receipt.ref.slice(-6))+'</bdi>';
        terminalPaper.hidden=false;
        posResult.innerHTML='<h3 class="sa-title">تم البيع التجريبي</h3>'+posReceipt(receipt);
        completedPaper=createSaleReceiptA4(receipt,paper=>completedPaper===paper&&Boolean(state.token)&&
          state.session===session&&root.dataset.currentPage==='merchant-sale');
        posResult.append(completedPaper);
        posResult.append(posButton('عملية جديدة','outline-btn',()=>{
          completedPaper=null;
          posResult.replaceChildren();posForm.hidden=false;terminalDraft();posAmount.focus();
        }));
        const synced=await refreshData(result.journalEntryId);
        if(state.session===session&&state.token)toast(synced?'تم البيع وتحديث الرصيد التجريبي.':'تم تسجيل العملية؛ تعذرت مطابقة السجل. حدّث سجل المعاملات قبل بدء عملية أخرى.',synced?'success':'error');
      });
      const cancel=posButton('إلغاء','outline-btn',()=>{
        if(!isCurrent()||phase!=='review')return;
        pos.cancel();posResult.replaceChildren();posForm.hidden=false;posAmount.value=sale.total.toString();terminalDraft();posAmount.focus();
      });
      posResult.append(confirm,cancel,feedback);
    });
    const cancelPending=posButton('إلغاء','outline-btn',()=>{
      if(!isCurrent()||phase!=='pending')return;
      if(posQrDialog.open)posQrDialog.close();
      pos.cancel();posResult.replaceChildren();posForm.hidden=false;posAmount.value=sale.total.toString();terminalDraft();posAmount.focus();
    });
    if(qrPreview){
      const openQr=()=>{
        if(!isCurrent()||phase!=='pending'||posQrDialog.open)return;
        posQrDialog.innerHTML='<header class="dialog-head"><h3 id="posQrTitle">رمز QR للبيع التجريبي</h3></header>'+shop+'<p class="cyan-qr-amount">'+posMoney(sale.total)+'</p><p class="sa-detail">لا خصم قبل موافقتك. هذا الرمز للمحاكاة فقط.</p>';
        posQrDialog.append(qrPreview,posButton('محاكاة مسح QR','primary',()=>{if(posQrDialog.open)posQrDialog.close();reviewButton.click();}),posButton('إلغاء','outline-btn',()=>cancelPending.click()));
        posQrDialog.showModal();
      };
      posResult.append(posButton('عرض QR','outline-btn',openQr));
      openQr();
    }
    posResult.append(reviewButton,cancelPending);
  }
  posForm.addEventListener('submit',async event=>{
    event.preventDefault();
    if(!state.token||journalPending||journalError||root.dataset.currentPage!=='merchant-sale'||pos.pending)return;
    const wallet=demoPaymentWallet(posWallet.value),method=posMethod.value,amount=normalizePosDigits(posAmount.value);
    if(!wallet){rejectPos('أنشئ محفظة بالجنيه السوداني أولًا.');return;}
    if(!Object.hasOwn(posMethods,method)||!/^[1-9][0-9]{0,11}$/.test(amount)||BigInt(amount)>250000n){
      rejectPos('أدخل مبلغًا صحيحًا ضمن سقف العملية التجريبية.',posAmount);return;
    }
    if(method==='number'&&normalizePosDigits(posCustomer.value)!==posFixture.customerNo){
      rejectPos('استخدم رقم العميل التجريبي الظاهر في الشاشة.',posCustomer);return;
    }
    const draftSession=state.session;
    let retry;
    try{retry=await hasPendingDemoPayment({walletId:wallet.id,kind:'pos',method,amountMinor:amount});}catch{
      if(draftSession===state.session)rejectPos('تعذّر تجهيز البيع التجريبي بأمان.');return;
    }
    if(draftSession!==state.session||!state.token||root.dataset.currentPage!=='merchant-sale'||pos.pending||
      posWallet.value!==wallet.id||posMethod.value!==method||normalizePosDigits(posAmount.value)!==amount||
      method==='number'&&normalizePosDigits(posCustomer.value)!==posFixture.customerNo)return;
    if(!retry&&BigInt(amount)>BigInt(wallet.balanceMinor)){rejectPos('رصيد المحفظة التجريبي غير كافٍ.',posAmount);return;}
    const sale=Object.freeze({ref:'POS-DEMO-'+crypto.randomUUID(),method,total:BigInt(amount),walletId:wallet.id,
      merchant:posFixture.merchant,merchantNo:posFixture.merchantNo});
    clearPosValidation();
    pendingSale=sale;
    posAmount.value='';posCustomer.value='';
    displayPendingSale(sale);
  });
  root.addEventListener('sapay:logout',()=>{
    completedPaper=null;
    clearStatementPaper();
    clearPosWebA4();
    if(posQrDialog.open)posQrDialog.close();pos.cancel();posForm.reset();posForm.hidden=false;posMethod.value='qr';posAmount.value='';posCustomer.value='';posFields();
    posFrom.value='';posTo.value='';posApplied={from:'',to:''};setPosDateError('');
    statementOutput.replaceChildren();posResult.replaceChildren();terminalDraft();renderPosBalances();
  });
  root.addEventListener('sapay:data',()=>{
    renderPosBalances();
    if(!journalPending&&root.dataset.currentPage==='merchant-statement')renderMerchantStatement();
  });
  posMethod.value='qr';posFields();renderPosBalances();

  const rowIcon='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="m14 5-7 7 7 7"/></svg>';
  const profileIcon='<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="12" cy="8" r="3.5"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/></svg>';
  // The onboarding rehearsal is separate from the fixed demo merchant used
  // by the posted POS ledger. No real identifiers are requested or persisted.
  const merchantSamples={
    merchantExample:['متجر تجريبي 1','متجر تجريبي 2'],
    merchantActivity:['تجارة التجزئة','مطعم تجريبي','خدمات تجريبية'],
    merchantLocation:['الخرطوم · ولاية الخرطوم','ود مدني · ولاية الجزيرة','بورتسودان · ولاية البحر الأحمر']
  };
  const merchantSelect=(id,label)=>'<label for="'+id+'">'+label+'</label><select id="'+id+'" required class="directory-search">'+merchantSamples[id].map((v,i)=>'<option value="'+i+'">'+v+'</option>').join('')+'</select>';
  pages['merchant-profile'].innerHTML=screenTitle('ملف التاجر التجريبي','merchant-sale')+
    '<section class="panel sa-pos-section"><p class="sa-detail">تدريب على تسجيل تاجر فقط. لا تستخدم بيانات حقيقية. لا يغيّر هذا الملف هوية التاجر المسجّلة في نقطة البيع أو الإيصالات.</p>'+
    '<form id="merchantProfileForm">'+merchantSelect('merchantExample','اسم المحل')+merchantSelect('merchantActivity','النشاط التجاري')+
    merchantSelect('merchantLocation','المدينة والولاية')+
    '<dl class="sa-facts"><div><dt>رقم الرخصة الافتراضي</dt><dd dir="ltr">DEMO-LIC-001</dd></div><div><dt>الحساب البنكي الافتراضي</dt><dd dir="ltr">DEMO-ACCOUNT-001</dd></div></dl>'+
    '<button type="submit" class="primary full">مراجعة ملف التاجر</button></form>'+
    '<p id="merchantProfileStatus" class="sa-detail" role="status"></p><div id="merchantProfileResult" aria-live="polite"></div>'+
    '<button type="button" class="outline-btn full" data-go="merchant-sale">نقطة البيع التجريبية</button></section>';
  const mp=id=>pages['merchant-profile'].querySelector('#'+id);
  let merchantDraft=null,merchantSaved=null;
  const merchantValues=()=>Object.keys(merchantSamples).map(id=>/^\d+$/.test(mp(id).value)?merchantSamples[id][Number(mp(id).value)]:undefined);
  const merchantMarkup=values=>'<dl class="sa-facts"><div><dt>اسم المحل</dt><dd>'+escapeHtml(values[0])+'</dd></div><div><dt>النشاط التجاري</dt><dd>'+escapeHtml(values[1])+'</dd></div><div><dt>المدينة والولاية</dt><dd>'+escapeHtml(values[2])+'</dd></div><div><dt>رقم الرخصة الافتراضي</dt><dd dir="ltr">DEMO-LIC-001</dd></div><div><dt>الحساب البنكي الافتراضي</dt><dd dir="ltr">DEMO-ACCOUNT-001</dd></div></dl>';
  const clearMerchantDraft=()=>{merchantDraft=null;mp('merchantProfileResult').replaceChildren();mp('merchantProfileStatus').textContent=merchantSaved?'ملف محفوظ للجلسة؛ راجع التغييرات لحفظها.':'لم يُحفظ ملف تجريبي بعد.';};
  mp('merchantProfileForm').addEventListener('change',clearMerchantDraft);
  mp('merchantProfileForm').addEventListener('submit',event=>{
    event.preventDefault();if(!state.token||root.dataset.currentPage!=='merchant-profile')return;
    const values=merchantValues();
    if(values.some(v=>!v))return;
    merchantDraft={values,session:state.session};
    const draft=merchantDraft;
    mp('merchantProfileResult').innerHTML=merchantMarkup(values)+'<button id="merchantProfileSave" type="button" class="primary full">حفظ الملف التجريبي</button><button id="merchantProfileCancel" type="button" class="outline-btn full">إلغاء</button>';
    mp('merchantProfileStatus').textContent='راجع البيانات الافتراضية قبل الحفظ.';
    mp('merchantProfileCancel').addEventListener('click',()=>{if(draft===merchantDraft)clearMerchantDraft();},{once:true});
    mp('merchantProfileSave').addEventListener('click',()=>{
      if(!state.token||state.session!==draft.session||merchantDraft!==draft||root.dataset.currentPage!=='merchant-profile'||merchantValues().some((v,i)=>v!==draft.values[i]))return;
      merchantSaved=draft.values.slice();merchantDraft=null;
      mp('merchantProfileResult').innerHTML=merchantMarkup(merchantSaved);
      mp('merchantProfileStatus').textContent='حُفظ للجلسة فقط. لم يُسجّل تاجر فعلي.';
    },{once:true});
  });
  root.addEventListener('sapay:logout',()=>{merchantSaved=null;merchantDraft=null;mp('merchantProfileForm').reset();clearMerchantDraft();});
  const accountLink=(label,route)=>'<button data-go="'+route+'" type="button">'+label+' '+rowIcon+'</button>';
  const accountGroup=(title,content)=>'<section class="sa-account-section"><h3 class="sa-title">'+title+'</h3><div class="account-links">'+content+'</div></section>';
  pages.account.innerHTML=screenTitle('الملف الشخصي','home')+
    '<section class="sa-card sa-reference-person sa-customer-profile"><div class="sa-profile-avatar"><span class="account-icon" id="accountAvatarIcon">'+profileIcon+'</span><img id="accountAvatarPhoto" alt="صورة الملف الشخصي" hidden></div>'+
    '<div><h3 class="sa-title">حساب شخصي</h3><p id="accountEmail" dir="ltr" data-i18n-raw>—</p></div>'+
    '<button class="outline-btn full" type="button" data-go="edit-profile">تعديل الملف الشخصي</button>'+
    '<dl class="sa-facts sa-profile-facts"><div><dt>رقم العميل (للعرض)</dt><dd id="accountCustomerId" dir="ltr">—</dd></div><div><dt>رقم الهاتف</dt><dd>غير مسجل</dd></div><div><dt>المدينة والولاية</dt><dd id="accountCity">غير محدد</dd></div><div><dt>نوع الحساب</dt><dd>حساب شخصي تجريبي</dd></div><div><dt>حالة التحقق من الهوية</dt><dd>لم يتم التحقق رسميًا</dd></div></dl></section>'+
    '<section class="sa-card sa-profile-security"><h3 class="sa-title">الأمان والتحقق</h3><div class="setting-row sa-setting-status"><b>بصمة الوجه (Face ID)</b><span id="accountFaceIdStatus" role="status">—</span></div><p class="sa-detail">بصمة الوجه يديرها نظام iOS. الصورة الشخصية ليست وسيلة للتحقق من الهوية.</p><button class="outline-btn full" type="button" data-go="settings">الإعدادات</button></section>'+
    '<div aria-label="خيارات الملف الشخصي">'+
    accountGroup('المحافظ والمدفوعات',accountLink('المحافظ','wallets')+accountLink('استقبال تجريبي','receive')+accountLink('تحويل الأموال','transfers')+accountLink('كشف حساب المحفظة','wallet-statement')+accountLink('دفع الفواتير','services')+accountLink('خدمات متقدمة','advanced-services'))+
    accountGroup('خدمات التاجر',accountLink('ملف التاجر التجريبي','merchant-profile')+accountLink('نقطة البيع التجريبية','merchant-sale')+accountLink('كشف حساب التاجر','merchant-statement'))+
    accountGroup('البطاقة والهوية والتقارير',accountLink('البطاقات','cards')+accountLink('بطاقة العميل','customer-card')+accountLink('الهوية الرقمية','digital-id')+accountLink('ملخص الحساب','profile-stats')+accountLink('تفاصيل الإحصاءات','statistics')+accountLink('التقرير الشهري','monthly-stats')+accountLink('ملخص السوق','market')+accountLink('العروض المميزة','offers'))+
    accountGroup('الإعدادات والمساعدة',accountLink('الإشعارات','notifications')+'<a href="/privacy.html">سياسة الخصوصية '+rowIcon+'</a>'+accountLink('الدعم والمساعدة','support'))+
    '</div><button id="accountLogout" type="button" class="outline-btn sa-signout">تسجيل الخروج</button>'+
    '<p class="sa-detail">لا تشارك كلمة المرور أو رموز الدخول.</p>';
  pages.support.innerHTML=screenTitle('دعم العملاء والمساعدة','account')+
    '<section class="sa-card sa-support-faq"><h3 class="sa-title">الأسئلة الشائعة</h3><div class="faq-list">'+
    '<details class="faq-item"><summary>هل يمكنني إرسال أموال حقيقية؟</summary><p>لا. SApay في هذه المرحلة نموذج تجريبي فقط، وجميع الأرصدة والتحويلات افتراضية.</p></details>'+
    '<details class="faq-item"><summary>كيف أنشئ محفظة؟</summary><p>افتح صفحة محافظي، ثم اضغط إنشاء محفظة واختر العملة المتاحة.</p></details>'+
    '<details class="faq-item"><summary>كيف أحوّل إلى مستخدم آخر؟</summary><p>من صفحة التحويل التجريبي، اختر محفظة المصدر وأدخل معرّف محفظة المستلم الصحيح والمبلغ. يجب أن تتطابق العملة.</p></details>'+
    '<details class="faq-item"><summary>نسيت كلمة المرور، ماذا أفعل؟</summary><p>إذا لم يصلك رابط الاستعادة، راجع صفحة الدعم. إرسال بريد الاستعادة غير مؤكّد في هذه النسخة.</p></details>'+
    '<details class="faq-item"><summary>كيف أضيف بطاقة؟</summary><p>قسم البطاقات للمعاينة فقط. لا تُصدر هذه النسخة بطاقات ولا تربط بطاقات حقيقية.</p></details>'+
    '<details class="faq-item"><summary>ما حدود التحويل اليومية؟</summary><p>لا تعرض المعاينة حدًا مصرفيًا معتمدًا، ولا تنفذ تحويلات فعلية.</p></details>'+
    '<details class="faq-item"><summary>هل التحويل إلى البنوك أو شركات الاتصالات متاح؟</summary><p>البنوك والدولي للمعاينة فقط؛ الاتصالات والفواتير تخص الرصيد التجريبي دون أي إرسال حقيقي إلى الجهات.</p></details>'+
    '<details class="faq-item"><summary>ماذا أفعل إذا انقطع الإنترنت أثناء عملية؟</summary><p>حدّث السجل أولًا وابحث عن الإيصال. إذا لم يتأكد الطلب، أعد المحاولة بنفس البيانات دون إنشاء عملية إضافية.</p></details></div></section><section class="panel sa-reference-section"><h3>مساعدة في العمليات</h3><div class="account-links">'+accountLink('العمليات','history')+accountLink('كشف حساب المحفظة','wallet-statement')+accountLink('كشف حساب التاجر','merchant-statement')+'</div></section><div class="support-contact panel"><h3>تحتاج إلى مساعدة إضافية؟</h3><p>راجع صفحة الدعم لمعرفة حالة قنوات التواصل الرسمية.</p><a class="primary support-link" href="/support.html">فتح صفحة الدعم</a></div>';
  const settingLink=(label,route)=>'<button class="setting-row" type="button" data-go="'+route+'"><b>'+label+'</b>'+rowIcon+'</button>';
  pages.settings.innerHTML=screenTitle('الإعدادات','account')+
    '<div class="settings-list sa-spec-settings" aria-label="الحساب والمساعدة">'+
    settingLink('تعديل الملف الشخصي','edit-profile')+
    '<div class="setting-row"><label for="appLanguage">اللغة</label><select id="appLanguage" data-sapay-locale><option lang="ar" value="ar" data-i18n-raw>العربية</option><option lang="en" value="en" data-i18n-raw>English</option></select></div>'+
    '<button type="button" class="setting-row" id="settingsGlow" aria-pressed="false"><b>الإضاءة</b><span id="settingsGlowState">عادية</span></button>'+
    settingLink('الإشعارات','notifications')+
    '<a class="setting-row" href="/privacy.html"><b>سياسة الخصوصية</b>'+rowIcon+'</a>'+
    '<details class="sa-setting-disclosure" open><summary class="setting-row"><b>الأمان</b>'+rowIcon+'</summary><p>لا تشارك كلمة المرور أو رموز الدخول.</p><div class="setting-row"><b>تسجيل الدخول البيومتري (Face ID)</b><span id="faceIdSettingsStatus" role="status">—</span></div><button type="button" class="setting-row" id="faceIdSettingsAction" disabled>إدارة Face ID</button><p id="faceIdSettingsHelp" class="sa-detail" role="status" hidden></p><button type="button" class="setting-row" id="settingsBalanceVisibility" aria-pressed="false"><b>إخفاء إجمالي الرصيد في الرئيسية</b><span id="settingsBalanceState">—</span></button></details>'+
    settingLink('إدارة الحسابات المصرفية','bank-accounts')+settingLink('إدارة المستفيدين','beneficiaries')+settingLink('طلب حساب بنكي','bank-request')+settingLink('عدادات الكهرباء','electric-meters')+settingLink('محدد المواقع','locations')+settingLink('أسعار صرف العملات','exchange-rates')+settingLink('خدمات متقدمة','advanced-services')+
    settingLink('جدولة المدفوعات','scheduled-payments')+
    '<details id="transferLimitsDetails" class="sa-setting-disclosure"><summary class="setting-row"><b>حدود التحويل</b>'+rowIcon+'</summary><p>لا يوجد حد مصرفي معتمد في هذه المعاينة. يجب أن يكون المبلغ صحيحًا وفي حدود الرصيد التجريبي المتاح. لا يمكن تغيير حد حقيقي.</p></details>'+
    settingLink('الدعم والمساعدة','support')+
    '<details class="sa-setting-disclosure"><summary class="setting-row"><b>عن التطبيق</b>'+rowIcon+'</summary>'+
    '<p>معاينة SApay التجريبية. لا توجد أموال حقيقية.</p><div class="setting-row"><b>مظهر الواجهة</b><strong id="settingsAppearance">—</strong></div></details>'+
    settingLink('الشروط والأحكام','demo-terms')+settingLink('نبذة عن SApay','about')+
    '</div><button id="settingsLogout" type="button" class="outline-btn sa-signout">تسجيل الخروج</button>';
  const settingsVisibility=pages.settings.querySelector('#settingsBalanceVisibility');
  const syncVisibility=()=>{
    const hidden=$('totalBalance').hidden;
    settingsVisibility.setAttribute('aria-pressed',String(hidden));
    pages.settings.querySelector('#settingsBalanceState').textContent=hidden?'مخفي':'ظاهر';
  };
  settingsVisibility.addEventListener('click',()=>{if(state.token){toggleBalanceVisibility();syncVisibility();}});
  root.addEventListener('sapay:data',syncVisibility);
  const paintSecurityStatus=async()=>{
    const output=$('faceIdSettingsStatus'),action=$('faceIdSettingsAction'),session=state.session;
    const report=value=>{output.textContent=value;$('accountFaceIdStatus').textContent=value;};
    const help=$('faceIdSettingsHelp');
    action.disabled=true;delete action.dataset.enrolled;delete action.dataset.mode;action.removeAttribute('aria-expanded');action.removeAttribute('aria-controls');help.hidden=true;help.textContent='';
    const offerHelp=()=>{action.dataset.mode='help';action.textContent='طريقة استخدام Face ID';action.setAttribute('aria-expanded','false');action.setAttribute('aria-controls','faceIdSettingsHelp');action.disabled=false;};
    if(!window.SApayBiometric?.isNative){report('متاح في تطبيق iOS فقط');offerHelp();return;}
    report('جارٍ التحقق…');
    try{
      const available=await window.SApayBiometric.isAvailable();
      const saved=available&&await window.SApayBiometric.hasCredentials(biometricServer);
      if(state.session===session&&state.token){report(!available?'غير متاح على الجهاز':saved?'مفعّل على الجهاز':'غير مفعّل على الجهاز');if(!available)offerHelp();else{action.disabled=false;action.dataset.enrolled=String(Boolean(saved));action.textContent=saved?'تعطيل Face ID':'تفعيل Face ID عند تسجيل الدخول';}}
    }catch{if(state.session===session&&state.token){report('تعذّر التحقق من Face ID');offerHelp();}}
  };
  pages.settings.querySelector('#faceIdSettingsAction').addEventListener('click',async()=>{const action=$('faceIdSettingsAction'),session=state.session;
    if(!state.token||action.disabled)return;
    if(action.dataset.mode==='help'){
      const help=$('faceIdSettingsHelp'),open=help.hidden;
      help.textContent=localized(window.SApayBiometric?.isNative?'تحقق من إعدادات Face ID في جهاز iOS واستخدم كلمة المرور إذا لزم الأمر.':'هذه معاينة في المتصفح. افتح تطبيق SApay على iOS وسجّل الدخول بكلمة المرور ثم وافق على تفعيل Face ID.');
      help.hidden=!open;action.setAttribute('aria-expanded',String(open));return;
    }
    if(!window.SApayBiometric?.isNative)return;
    if(action.dataset.enrolled!=='true'){const help=$('faceIdSettingsHelp');help.textContent=localized('سجّل الدخول بكلمة المرور ووافق على تفعيل Face ID.');help.hidden=false;return;}
    action.disabled=true;try{await queueFaceIdWrite(()=>session===state.session?window.SApayBiometric.clearCredentials():undefined);if(session===state.session){$('faceIdLogin').hidden=true;await paintSecurityStatus();}}catch{if(session===state.session){toast(localized('تعذّر تعطيل Face ID.'));await paintSecurityStatus();}}
  });
  root.addEventListener('sapay:logout',()=>{pages.settings.querySelector('#faceIdSettingsStatus').textContent='—';$('accountFaceIdStatus').textContent='—';$('faceIdSettingsAction').disabled=true;delete $('faceIdSettingsAction').dataset.enrolled;delete $('faceIdSettingsAction').dataset.mode;$('faceIdSettingsHelp').hidden=true;$('faceIdSettingsHelp').textContent='';});
  const glow=pages.settings.querySelector('#settingsGlow');glow.addEventListener('click',()=>{const reduced=glow.getAttribute('aria-pressed')!=='true';glow.setAttribute('aria-pressed',String(reduced));document.documentElement.toggleAttribute('data-sapay-reduced-glow',reduced);$('settingsGlowState').textContent=localized(reduced?'مخففة':'عادية');});
  // Settings expansion: all data here stays in this authenticated demo session.
  // Never collect real bank numbers, government IDs, meter numbers or location.
  const settingsExtraRoutes=['edit-profile','bank-accounts','beneficiaries','bank-request','electric-meters','locations','exchange-rates','demo-terms','about'];
  const sampleNotice='بيانات تجريبية فقط، لا تدخل معلومات حقيقية.';
  const extPanel=(title,copy,body='')=>'<section class="sa-card sa-settings-extra"><h3 class="sa-title">'+title+'</h3><p class="sa-detail">'+copy+'</p>'+body+'</section>';
  const extPage=(key,title,copy,body)=>{pages[key].innerHTML=screenTitle(title,'settings')+extPanel(title,copy,body);};
  const sampleSelect=(id,items)=>'<select id="'+id+'">'+items.map((item,i)=>'<option value="'+i+'">'+escapeHtml(item)+'</option>').join('')+'</select>';
  let profileAlias='', profilePhoto='', profileCity='', profileReadGeneration=0, demoBanks=[], demoBeneficiaries=[], demoMeters=[], demoRequest=null;
  const exampleMeters=['عداد تجريبي 0001','عداد تجريبي 0002','عداد تجريبي 0003'];
  const locationCities=['الخرطوم','ود مدني','بورتسودان','كسلا','عطبرة','الأبيض'];
  const extGet=id=>$(id)||settingsExtraRoutes.map(key=>pages[key].querySelector('#'+id)).find(Boolean);
  const selectedSample=(id,items)=>items[Number(extGet(id).value)];
  const profileCities=['غير محدد','الخرطوم · ولاية الخرطوم','ود مدني · ولاية الجزيرة','بورتسودان · ولاية البحر الأحمر','كسلا','عطبرة','الأبيض'];
  function paintProfilePhoto(){
    const photo=$('accountAvatarPhoto'),icon=$('accountAvatarIcon');
    photo.hidden=!profilePhoto;icon.hidden=Boolean(profilePhoto);
    if(profilePhoto)photo.src=profilePhoto;else photo.removeAttribute('src');
    const preview=$('demoProfilePhotoPreview');preview.hidden=!profilePhoto;
    if(profilePhoto)preview.src=profilePhoto;else preview.removeAttribute('src');
    $('demoProfileRemovePhoto').disabled=!profilePhoto;
  }
  const applyAlias=()=>{
    const el=pages.account.querySelector('.sa-reference-person h3');el.textContent=profileAlias||localized('حساب شخصي');
    if(profileAlias)el.setAttribute('data-i18n-raw','');else el.removeAttribute('data-i18n-raw');
    $('accountCity').textContent=localized(profileCity||'غير محدد');
    const id=state.user?.id;
    $('accountCustomerId').textContent=state.token&&typeof id==='string'&&id?String(displayNumberFor('customer:'+id)):'—';
    $('accountEmail').textContent=state.token&&typeof state.user?.email==='string'&&state.user.email.includes('@')?state.user.email:'—';
    paintProfilePhoto();
  };
  extPage('edit-profile','تعديل الملف الشخصي','عدّل الملف التجريبي فقط. تُزال الصورة والاسم الظاهر والمدينة عند إعادة تحميل الصفحة أو تسجيل الخروج. لا تتغير بيانات التسجيل الفعلية.',
    '<form id="demoProfileForm"><div class="sa-profile-edit-photo"><img id="demoProfilePhotoPreview" alt="صورة الملف الشخصي" hidden><label for="demoProfilePhoto">صورة تجريبية للملف الشخصي</label><input id="demoProfilePhoto" type="file" accept="image/jpeg,image/png,image/webp"><p class="sa-detail">استخدم صورة اختبار فقط (JPEG أو PNG أو WebP، حتى 2 MB). تبقى محليًا ولا تُرفع إلى الخادم.</p><button id="demoProfileRemovePhoto" class="outline-btn full" type="button" disabled>إزالة الصورة</button><p id="demoProfilePhotoStatus" class="sa-detail" role="status"></p></div>'+
    '<label for="demoProfileAlias">الاسم الظاهر التجريبي</label><input id="demoProfileAlias" maxlength="48" autocomplete="off" placeholder="حساب تجريبي"><label for="demoProfileCity">المدينة والولاية</label>'+sampleSelect('demoProfileCity',profileCities)+'<button class="primary full" type="submit">حفظ التعديل</button><p id="demoProfileStatus" class="sa-detail" role="status"></p></form>');
  extGet('demoProfileForm').addEventListener('submit',e=>{e.preventDefault();if(!state.token)return;const name=extGet('demoProfileAlias').value.trim();if(name.length>48)return;profileAlias=name;profileCity=selectedSample('demoProfileCity',profileCities)||'';applyAlias();extGet('demoProfileStatus').textContent=localized('حُفظ للجلسة فقط.');});
  extGet('demoProfilePhoto').addEventListener('change',()=>{
    const input=$('demoProfilePhoto'),file=input.files?.[0],session=state.session,generation=++profileReadGeneration;
    input.value='';$('demoProfilePhotoStatus').textContent='';
    if(!state.token||!file)return;
    if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>2*1024*1024||file.size===0){$('demoProfilePhotoStatus').textContent=localized('اختر صورة JPEG أو PNG أو WebP لا تتجاوز 2 MB.');return;}
    const reader=new FileReader();
    const current=()=>state.token&&state.session===session&&generation===profileReadGeneration;
    reader.onerror=()=>{if(current())$('demoProfilePhotoStatus').textContent=localized('تعذّر قراءة الصورة.');};
    reader.onload=()=>{if(!current())return;const data=reader.result;if(typeof data!=='string'||!/^data:image\/(jpeg|png|webp);base64,/.test(data))return;const image=new Image();
      image.onload=()=>{if(!current())return;if(image.naturalWidth>4096||image.naturalHeight>4096||!image.naturalWidth||!image.naturalHeight){$('demoProfilePhotoStatus').textContent=localized('أبعاد الصورة غير مناسبة.');return;}profilePhoto=data;paintProfilePhoto();$('demoProfilePhotoStatus').textContent=localized('حُفظت الصورة لهذه الجلسة فقط.');};
      image.onerror=()=>{if(current())$('demoProfilePhotoStatus').textContent=localized('تعذّر قراءة الصورة.');};image.src=data;
    };reader.readAsDataURL(file);
  });
  extGet('demoProfileRemovePhoto').addEventListener('click',()=>{if(!state.token)return;profileReadGeneration++;profilePhoto='';paintProfilePhoto();$('demoProfilePhotoStatus').textContent='';});
  // An intentional no-op (duplicate, invalid selection or cap) must never look like a broken button.
  const formFeedback=(form,text)=>{
    let output=form.querySelector('[data-action-feedback]');
    if(!output){output=document.createElement('p');output.dataset.actionFeedback='';output.className='sa-detail';output.setAttribute('role','status');form.append(output);
      form.addEventListener('change',()=>{output.textContent='';});
    }
    output.textContent=text;
    output.scrollIntoView?.({block:'nearest',inline:'nearest'});
  };
  root.addEventListener('sapay:logout',()=>root.querySelectorAll('[data-action-feedback]').forEach(node=>{node.textContent='';}));
  const listModel=(key,title,copy,id,label,items)=>{
    extPage(key,title,copy,'<form id="'+id+'Form"><label for="'+id+'Select">'+label+'</label>'+sampleSelect(id+'Select',items)+'<button class="primary full" type="submit">إضافة نموذج تجريبي</button></form><div id="'+id+'List" class="sa-settings-managed-list" aria-live="polite"></div>');
  };
  listModel('bank-accounts','إدارة الحسابات المصرفية',sampleNotice+' لا توجد حسابات مصرفية مرتبطة فعليًا.','demoBank','اختر بنكًا سودانيًا',bankNames);
  listModel('electric-meters','عدادات الكهرباء',sampleNotice+' لا تتصل العدادات بنظام الكهرباء.','demoMeter','اختر عدادًا تجريبيًا',exampleMeters);
  function renderManaged(id,items,remove){
    const rootList=extGet(id+'List');rootList.replaceChildren();
    if(!items.length){const p=document.createElement('p');p.className='sa-detail';p.textContent=localized('لا توجد عناصر محفوظة في هذه الجلسة.');rootList.append(p);return;}
    items.forEach((value,index)=>{const row=document.createElement('div');row.className='sa-settings-managed-row';
      const label=document.createElement('strong');label.textContent=value;
      const btn=document.createElement('button');btn.className='outline-btn';btn.type='button';btn.textContent=localized('إزالة');btn.addEventListener('click',()=>{if(state.token){remove(index);formFeedback(extGet(id+'Form'),'تمت إزالة العنصر من القائمة.');}});
      row.append(label,btn);rootList.append(row);});
  }
  const renderBanks=()=>renderManaged('demoBank',demoBanks,i=>{demoBanks.splice(i,1);renderBanks();});
  const renderMeters=()=>renderManaged('demoMeter',demoMeters,i=>{demoMeters.splice(i,1);renderMeters();});
  const saveSample=(event,id,names,items,render)=>{
    event.preventDefault();if(!state.token)return;
    const name=selectedSample(id+'Select',names);
    if(!name){formFeedback(event.currentTarget,'اختر عنصرًا تجريبيًا أولًا.');return;}
    if(items.includes(name)){formFeedback(event.currentTarget,'هذا العنصر موجود بالفعل في القائمة.');return;}
    items.push(name);render();formFeedback(event.currentTarget,'تمت الإضافة إلى القائمة التجريبية.');
  };
  extGet('demoBankForm').addEventListener('submit',e=>saveSample(e,'demoBank',bankNames,demoBanks,renderBanks));
  extGet('demoMeterForm').addEventListener('submit',e=>saveSample(e,'demoMeter',exampleMeters,demoMeters,renderMeters));
  extPage('beneficiaries','إدارة المستفيدين','أضف محفظة من محافظك التجريبية إلى القائمة. لا تُرسل أموالًا عند الحفظ.',
    '<form id="demoBeneficiaryForm"><label for="demoBeneficiarySelect">اختر محفظة تجريبية</label><select id="demoBeneficiarySelect"></select><button class="primary full" id="demoBeneficiaryAdd" type="submit">إضافة مستفيد</button></form><div id="demoBeneficiaryList" class="sa-settings-managed-list" aria-live="polite"></div>');
  function renderBeneficiaries(){
    const available=state.token&&!journalPending&&!journalError?state.wallets.filter(w=>w.status==='ACTIVE'&&typeof w.id==='string'):[];
    const select=extGet('demoBeneficiarySelect'),prior=select.value;select.replaceChildren(...available.map(w=>new Option(walletDisplayText(w),w.id)));if(available.some(w=>w.id===prior))select.value=prior;select.disabled=!available.length;extGet('demoBeneficiaryAdd').disabled=!available.length;
    if(state.token&&!journalPending&&!journalError)demoBeneficiaries=demoBeneficiaries.filter(id=>available.some(w=>w.id===id));
    const box=extGet('demoBeneficiaryList');box.replaceChildren();
    if(!demoBeneficiaries.length){const p=document.createElement('p');p.className='sa-detail';p.textContent=localized('لا توجد عناصر محفوظة في هذه الجلسة.');box.append(p);}
    for(const id of demoBeneficiaries){const row=document.createElement('div');row.className='sa-settings-managed-row';const label=document.createElement('bdi');label.dir='ltr';label.textContent=walletReceiptLabel(id);
      const use=document.createElement('button');use.type='button';use.className='outline-btn';use.textContent=localized('تحويل');use.addEventListener('click',()=>{if(!state.token||!state.wallets.some(w=>w.id===id))return;go('transfers');const destination=state.wallets.find(w=>w.id===id),source=$('inlineSource');const compatible=state.wallets.find(w=>w.id!==id&&w.currency===destination?.currency&&w.status==='ACTIVE');if(!compatible){toast(localized('أنشئ محفظة مصدر أخرى بالعملة نفسها.'));return;}source.value=compatible.id;source.dispatchEvent(new Event('change',{bubbles:true}));const own=$('inlineOwnDestination');own.value=id;own.dispatchEvent(new Event('change',{bubbles:true}));$('inlineAmount').focus();});
      const remove=document.createElement('button');remove.type='button';remove.className='outline-btn';remove.textContent=localized('إزالة');remove.addEventListener('click',()=>{demoBeneficiaries=demoBeneficiaries.filter(x=>x!==id);renderBeneficiaries();formFeedback(extGet('demoBeneficiaryForm'),'تمت إزالة العنصر من القائمة.');});
      row.append(label,use,remove);box.append(row);}
  }
  extGet('demoBeneficiaryForm').addEventListener('submit',e=>{e.preventDefault();if(!state.token)return;const id=extGet('demoBeneficiarySelect').value;
    if(journalPending||journalError||!state.wallets.some(w=>w.id===id&&w.status==='ACTIVE')){formFeedback(e.currentTarget,'اختر عنصرًا تجريبيًا أولًا.');return;}
    if(demoBeneficiaries.includes(id)){formFeedback(e.currentTarget,'هذا العنصر موجود بالفعل في القائمة.');return;}
    demoBeneficiaries.push(id);renderBeneficiaries();formFeedback(e.currentTarget,'تمت الإضافة إلى القائمة التجريبية.');
  });
  extPage('bank-request','طلب حساب بنكي','هذا نموذج طلب محلي للمعاينة. لا يُرسل الطلب لأي بنك ولا يفتح حسابًا.',
    '<form id="demoBankRequestForm"><label for="demoRequestBank">البنك</label>'+sampleSelect('demoRequestBank',bankNames)+'<label for="demoRequestKind">نوع الحساب</label>'+sampleSelect('demoRequestKind',['حساب شخصي تجريبي','حساب تجاري تجريبي'])+'<button class="primary full" type="submit">معاينة الطلب</button></form><div id="demoRequestResult" role="status" aria-live="polite"></div>');
  extGet('demoBankRequestForm').addEventListener('change',()=>{demoRequest=null;extGet('demoRequestResult').replaceChildren();});
  extGet('demoBankRequestForm').addEventListener('submit',e=>{e.preventDefault();if(!state.token)return;const bank=selectedSample('demoRequestBank',bankNames),kind=selectedSample('demoRequestKind',['حساب شخصي تجريبي','حساب تجاري تجريبي']);if(!bank||!kind)return;demoRequest={bank,kind};
    const target=extGet('demoRequestResult');target.replaceChildren();const p=document.createElement('p');p.textContent=bank+' · '+localized(kind);const save=document.createElement('button');save.type='button';save.className='primary full';save.textContent=localized('حفظ المعاينة فقط');const cancel=document.createElement('button');cancel.type='button';cancel.className='outline-btn full';cancel.textContent=localized('إلغاء');
    save.addEventListener('click',()=>{if(state.token&&demoRequest?.bank===bank&&demoRequest?.kind===kind){target.textContent=localized('حُفظ للجلسة فقط. لم يُرسل الطلب لبنك.');demoRequest=null;}},{once:true});
    cancel.addEventListener('click',()=>{demoRequest=null;target.replaceChildren();},{once:true});target.append(p,save,cancel);});
  extPage('locations','محدد المواقع','استعراض المدن السودانية للمعاينة فقط. لا توجد فروع أو نقاط خدمة موثقة ولا نطلب موقعك.',
    '<label for="demoLocationCity">اختر مدينة</label>'+sampleSelect('demoLocationCity',locationCities)+'<p id="demoLocationResult" class="sa-detail" role="status"></p>');
  const renderLocation=()=>{const city=selectedSample('demoLocationCity',locationCities);extGet('demoLocationResult').textContent=city?localized(city)+' · '+localized('لا توجد مواقع خدمة موثقة في المعاينة.'):'';};
  extGet('demoLocationCity').addEventListener('change',renderLocation);
  extPage('exchange-rates','أسعار صرف العملات','لا توجد أسعار صرف مباشرة أو معتمدة. احسب مثالًا افتراضيًا بسعر تدخله بنفسك، دون تحويل أموال.',
    '<form id="demoFxForm"><label for="demoFxAmount">المبلغ بالدولار الافتراضي (USD)</label><input id="demoFxAmount" type="text" dir="ltr" inputmode="decimal" data-sapay-numeric="decimal" pattern="[0-9٠-٩۰-۹]+([.٫][0-9٠-٩۰-۹]{1,2})?" maxlength="10" required><label for="demoFxRate">السعر الافتراضي (SDG لكل USD)</label><input id="demoFxRate" type="text" dir="ltr" inputmode="decimal" data-sapay-numeric="decimal" pattern="[0-9٠-٩۰-۹]+([.٫][0-9٠-٩۰-۹]{1,2})?" maxlength="10" required><button class="primary full" type="submit">احسب المثال</button></form><p id="demoFxResult" class="sa-detail" role="status" dir="auto"></p>');
  const fxForm=extGet('demoFxForm');fxForm.addEventListener('input',()=>{extGet('demoFxResult').textContent='';});
  fxForm.addEventListener('submit',e=>{e.preventDefault();if(!state.token)return;const a=Number(extGet('demoFxAmount').value),r=Number(extGet('demoFxRate').value);if(!fxForm.checkValidity()||!Number.isFinite(a*r)||a<0.01||r<0.01||a>1e6||r>1e6){extGet('demoFxResult').textContent=localized('أدخل قيمًا افتراضية صحيحة.');return;}extGet('demoFxResult').textContent=localized('ناتج حساب افتراضي، وليس عرض سعر:')+' '+(a*r).toLocaleString('en-US',{maximumFractionDigits:2})+' SDG';});
  extPage('demo-terms','الشروط والأحكام','إرشادات المعاينة فقط، وليست شروط استخدام قانونية معتمدة.',
    '<ul class="sa-settings-terms"><li>جميع الأرصدة والعمليات تجريبية.</li><li>لا تُدخل أرقام بطاقات أو حسابات أو وثائق حقيقية.</li><li>لا تُنفذ مدفوعات أو تحويلات حقيقية.</li><li>الشروط الرسمية غير منشورة بعد.</li></ul>');
  extPage('about','نبذة عن SApay','محفظة رقمية سودانية في مرحلة النسخة التجريبية.',
    '<div class="sa-settings-about"><img src="/icons/sapay-compact.png" width="72" height="72" alt="SApay"><strong dir="ltr">SApay</strong><p>محاكاة المحافظ والرسوم والتحويلات ونقطة البيع؛ لا توجد خدمات مصرفية حقيقية مفعّلة.</p></div>');
  const renderSettingsExtra=key=>{if(key==='edit-profile'){extGet('demoProfileAlias').value=profileAlias;extGet('demoProfileCity').value=String(Math.max(0,profileCities.indexOf(profileCity)));paintProfilePhoto();}if(key==='bank-accounts')renderBanks();if(key==='electric-meters')renderMeters();if(key==='beneficiaries')renderBeneficiaries();if(key==='locations')renderLocation();if(key==='bank-request'){demoRequest=null;extGet('demoRequestResult').replaceChildren();}if(key==='exchange-rates')extGet('demoFxResult').textContent='';};
  root.addEventListener('sapay:data',()=>{if(root.dataset.currentPage==='beneficiaries')renderBeneficiaries();});
  root.addEventListener('sapay:logout',()=>{profileAlias='';profilePhoto='';profileCity='';profileReadGeneration++;$('demoProfilePhoto').value='';$('demoProfileCity').value='0';$('demoProfilePhotoStatus').textContent='';demoBanks=[];demoBeneficiaries=[];demoMeters=[];demoRequest=null;applyAlias();['demoProfileAlias','demoFxAmount','demoFxRate'].forEach(id=>extGet(id).value='');['demoProfileStatus','demoRequestResult','demoFxResult','demoLocationResult'].forEach(id=>extGet(id).replaceChildren());renderBanks();renderMeters();renderBeneficiaries();});

  // Competitive feature rehearsal: no live cash-out, provider contact or
  // background execution. Keep sample requests local to this login session.
  const advancedRoutes=['advanced-services','payment-request','cash-preview','saved-billers','scheduled-payments','spending-analysis','card-controls','service-requests'];
  const adv=(key,title,copy,body)=>{pages[key].innerHTML=screenTitle(title,key==='advanced-services'?'account':'advanced-services')+extPanel(title,copy,body);};
  const advancedGet=id=>$(id)||advancedRoutes.map(key=>pages[key].querySelector('#'+id)).find(Boolean);
  const advancedMenu=[['payment-request','طلب الأموال'],['cash-preview','السحب بدون بطاقة'],['saved-billers','الفواتير المفضلة'],['scheduled-payments','جدولة المدفوعات'],['spending-analysis','تحليل الإنفاق والميزانية'],['card-controls','التحكم بالبطاقات'],['service-requests','الاعتراضات والطلبات']];
  adv('advanced-services','خدمات متقدمة','أدوات لإدارة المحفظة التجريبية. لا يوجد تنفيذ مصرفي فعلي.',
    '<div class="account-links">'+advancedMenu.map(([key,label])=>'<button type="button" data-go="'+key+'">'+label+' '+rowIcon+'</button>').join('')+'</div>');
  const amountControl=id=>'<label for="'+id+'">المبلغ الافتراضي</label><input id="'+id+'" inputmode="numeric" data-sapay-numeric="whole" pattern="[1-9١-٩۱-۹][0-9٠-٩۰-۹]{0,11}" maxlength="12" required>';
  const positive=value=>/^[1-9][0-9]{0,11}$/.test(value);
  const currentOwn=()=>state.token&&!journalPending&&!journalError?state.wallets.filter(w=>w.status==='ACTIVE'&&typeof w.id==='string'):[];
  const sdgOwn=()=>currentOwn().filter(w=>w.currency==='SDG'&&/^\d+$/.test(w.balanceMinor));
  const optionsWallet=(id,wallets)=>{const el=advancedGet(id),previous=el.value;el.replaceChildren(...wallets.map(w=>new Option(walletChoiceText(w),w.id)));el.disabled=!wallets.length;if(wallets.some(w=>w.id===previous))el.value=previous;};
  const clear=(id)=>advancedGet(id).replaceChildren();
  const field=(id,v)=>{advancedGet(id).textContent=localized(v);};
  const sessionRef=(kind)=>'DEMO-'+kind+'-'+crypto.randomUUID();
  const sampleCard=(text,reference)=>'<div class="sa-card sa-advanced-result"><p>'+escapeHtml(text)+'</p><bdi dir="ltr" class="sa-statement-ref">'+escapeHtml(reference)+'</bdi></div>';
  let moneyRequest=null,cashVoucher=null,billers=[],schedules=[],supportCases=[],cardSettings={visa:{},mastercard:{}},budget=null;
  adv('payment-request','طلب الأموال','إنشاء طلب محلي بمبلغ ورمز QR تجريبي؛ لا يُرسل الطلب إلى أحد ولا يُخصم رصيد.',
    '<form id="advancedRequestForm"><label for="advancedRequestWallet">محفظة الاستقبال</label><select id="advancedRequestWallet"></select>'+amountControl('advancedRequestAmount')+'<button id="advancedRequestCreate" class="primary full" type="submit">إنشاء طلب تجريبي</button></form><div id="advancedRequestResult" aria-live="polite"></div>');
  const renderRequest=()=>{optionsWallet('advancedRequestWallet',currentOwn());advancedGet('advancedRequestCreate').disabled=advancedGet('advancedRequestWallet').disabled;};
  const cancelMoneyRequest=()=>{moneyRequest=null;clear('advancedRequestResult');};
  advancedGet('advancedRequestForm').addEventListener('input',cancelMoneyRequest);
  advancedGet('advancedRequestForm').addEventListener('submit',e=>{
    e.preventDefault();const wallet=currentOwn().find(w=>w.id===advancedGet('advancedRequestWallet').value),amount=advancedGet('advancedRequestAmount').value.trim();if(!wallet||!positive(amount)){field('advancedRequestResult','اختر محفظة ومبلغًا صحيحًا.');return;}
    const ref=sessionRef('REQUEST');moneyRequest={ref,session:state.session,walletId:wallet.id,amount,currency:wallet.currency};
    const box=advancedGet('advancedRequestResult');box.innerHTML=sampleCard(localized('طلب محلي فقط')+' · '+money(amount)+' '+wallet.currency,ref)+'<div id="advancedRequestQr" class="sa-pos-qr" role="img" aria-label="رمز طلب تجريبي" hidden></div><button id="advancedRequestCancel" type="button" class="outline-btn full">إلغاء الطلب</button>';
    const qr=box.querySelector('#advancedRequestQr');
    if(typeof window.qrcode==='function'){try{const code=window.qrcode(0,'M');code.addData('SAPAY-DEMO-REQUEST:'+wallet.id+':'+amount+':'+wallet.currency+':'+ref);code.make();qr.innerHTML=code.createSvgTag({cellSize:1,margin:4,scalable:true,title:'رمز طلب تجريبي'});qr.hidden=false;}catch{}}
    box.querySelector('#advancedRequestCancel').addEventListener('click',cancelMoneyRequest,{once:true});
  });
  adv('cash-preview','السحب بدون بطاقة','محاكاة تعليمية للسحب من محفظة SDG فقط؛ لا يصدر رمز صراف أو OTP حقيقي ولا يخصم الرصيد.',
    '<form id="advancedCashForm"><label for="advancedCashWallet">محفظة السحب</label><select id="advancedCashWallet"></select>'+amountControl('advancedCashAmount')+'<button id="advancedCashReview" class="primary full" type="submit">مراجعة السحب التجريبي</button></form><div id="advancedCashResult" aria-live="polite"></div>');
  const renderCash=()=>{optionsWallet('advancedCashWallet',sdgOwn());advancedGet('advancedCashReview').disabled=advancedGet('advancedCashWallet').disabled;};
  const cancelCash=()=>{cashVoucher=null;clear('advancedCashResult');};
  advancedGet('advancedCashForm').addEventListener('input',cancelCash);
  advancedGet('advancedCashForm').addEventListener('submit',e=>{
    e.preventDefault();const w=sdgOwn().find(x=>x.id===advancedGet('advancedCashWallet').value),amount=advancedGet('advancedCashAmount').value.trim();if(!w||!positive(amount)||BigInt(amount)>BigInt(w.balanceMinor)){field('advancedCashResult','اختر مبلغًا صحيحًا ضمن رصيد المحاكاة.');return;}
    const voucher={walletId:w.id,amount,session:state.session};cashVoucher=voucher;const box=advancedGet('advancedCashResult');box.innerHTML='<p>'+localized('المبلغ الافتراضي')+' · <bdi dir="ltr">'+money(amount)+' SDG</bdi></p><p class="sa-detail">لن يُخصم أي مبلغ.</p><button class="primary full" type="button">تأكيد المعاينة</button><button class="outline-btn full" type="button">إلغاء</button>';
    box.querySelector('.outline-btn').addEventListener('click',cancelCash,{once:true});box.querySelector('.primary').addEventListener('click',()=>{const fresh=sdgOwn().find(x=>x.id===voucher.walletId);if(cashVoucher!==voucher||state.session!==voucher.session||!fresh||BigInt(amount)>BigInt(fresh.balanceMinor))return;cashVoucher=null;box.innerHTML=sampleCard(localized('مرجع معاينة لا يعمل في أي صراف'),sessionRef('CASH'))+'<button class="outline-btn full" type="button">إنهاء المعاينة</button>';box.querySelector('button').addEventListener('click',cancelCash,{once:true});},{once:true});
  });
  const billerKinds=Object.keys(demoBillKinds);
  const billerPicker=id=>'<label for="'+id+'Kind">نوع الخدمة</label><select id="'+id+'Kind">'+billerKinds.map(k=>'<option value="'+k+'">'+demoBillKinds[k]+'</option>').join('')+'</select><label for="'+id+'Provider">الجهة أو الخدمة التجريبية</label><select id="'+id+'Provider"></select>';
  function populateBiller(id){const key=advancedGet(id+'Kind').value;const el=advancedGet(id+'Provider');el.replaceChildren(...(simOptions[key]||[]).map(x=>new Option(x,x)));}
  const chosenBiller=id=>{const kind=advancedGet(id+'Kind').value,provider=advancedGet(id+'Provider').value;return billerKinds.includes(kind)&&simOptions[kind]?.includes(provider)?{kind,provider}:null;};
  const openBiller=(item)=>{if(!state.token||!item||!simOptions[item.kind]?.includes(item.provider))return;paintSimulation(item.kind,item.provider);go(item.kind==='government'?'government-detail':'bill-detail');if(item.amount)simAmount.value=item.amount;};
  const rowFor=(box,title,action,remove)=>{const row=document.createElement('div');row.className='sa-settings-managed-row';const b=document.createElement('strong');b.textContent=title;row.append(b);if(action){const button=document.createElement('button');button.className='outline-btn';button.type='button';button.textContent=localized('فتح');button.addEventListener('click',()=>{if(state.token)action();});row.append(button);}if(remove){const button=document.createElement('button');button.type='button';button.className='outline-btn';button.textContent=localized('إزالة');button.addEventListener('click',()=>{if(state.token)remove();});row.append(button);}box.append(row);};
  const emptyList=box=>{const p=document.createElement('p');p.className='sa-detail';p.textContent=localized('لا توجد عناصر محفوظة في هذه الجلسة.');box.append(p);};
  adv('saved-billers','الفواتير المفضلة','احفظ الجهات المدعومة تجريبيًا وافتح نموذج الفاتورة بسرعة، دون تنفيذ الخصم تلقائيًا.',
    '<form id="advancedBillerForm">'+billerPicker('advancedBiller')+'<button class="primary full" type="submit">حفظ الجهة</button></form><div id="advancedBillerList" class="sa-settings-managed-list" aria-live="polite"></div>');
  function renderBillers(){const box=advancedGet('advancedBillerList');box.replaceChildren();if(!billers.length)emptyList(box);billers.forEach(item=>rowFor(box,localized(demoBillKinds[item.kind])+' · '+localized(item.provider),()=>openBiller(item),()=>{billers=billers.filter(x=>x!==item);renderBillers();formFeedback(advancedGet('advancedBillerForm'),'تمت إزالة العنصر من القائمة.');}));}
  advancedGet('advancedBillerKind').addEventListener('change',()=>populateBiller('advancedBiller'));
  advancedGet('advancedBillerForm').addEventListener('submit',e=>{e.preventDefault();if(!state.token)return;const item=chosenBiller('advancedBiller');
    if(!item){formFeedback(e.currentTarget,'اختر عنصرًا تجريبيًا أولًا.');return;}
    if(billers.some(x=>x.kind===item.kind&&x.provider===item.provider)){formFeedback(e.currentTarget,'هذا العنصر موجود بالفعل في القائمة.');return;}
    if(billers.length>=20){formFeedback(e.currentTarget,'بلغت الحد التجريبي للقائمة.');return;}
    billers.push(item);renderBillers();formFeedback(e.currentTarget,'تمت الإضافة إلى القائمة التجريبية.');
  });
  adv('scheduled-payments','جدولة المدفوعات','خطة محلية للجلسة فقط؛ لا تعمل في الخلفية ولا تدفع تلقائيًا، ويمكن فتح الفاتورة يدويًا.',
    '<form id="advancedScheduleForm">'+billerPicker('advancedSchedule')+amountControl('advancedScheduleAmount')+'<label for="advancedScheduleDate">تاريخ الاستحقاق</label><input id="advancedScheduleDate" type="date" required><button class="primary full" type="submit">إضافة خطة دفع</button><p id="advancedScheduleStatus" class="sa-detail" role="status"></p></form><div id="advancedScheduleList" class="sa-settings-managed-list" aria-live="polite"></div>');
  function renderSchedules(){const box=advancedGet('advancedScheduleList');box.replaceChildren();if(!schedules.length)emptyList(box);schedules.slice().sort((a,b)=>a.date.localeCompare(b.date)).forEach(item=>rowFor(box,item.date+' · '+localized(item.provider)+' · '+money(item.amount)+' SDG',()=>openBiller(item),()=>{schedules=schedules.filter(x=>x!==item);renderSchedules();}));}
  advancedGet('advancedScheduleKind').addEventListener('change',()=>populateBiller('advancedSchedule'));
  advancedGet('advancedScheduleForm').addEventListener('submit',e=>{e.preventDefault();const item=chosenBiller('advancedSchedule'),amount=advancedGet('advancedScheduleAmount').value.trim(),date=advancedGet('advancedScheduleDate').value;if(!state.token||!item||!positive(amount)||!/^\d{4}-\d{2}-\d{2}$/.test(date)||date<posDay(new Date())){field('advancedScheduleStatus','أدخل مبلغًا وتاريخ استحقاق صحيحين.');return;}if(schedules.length>=20){field('advancedScheduleStatus','بلغت الحد التجريبي للقائمة.');return;}if(!schedules.some(x=>x.kind===item.kind&&x.provider===item.provider&&x.amount===amount&&x.date===date))schedules.push({...item,amount,date});renderSchedules();field('advancedScheduleStatus','حُفظ للجلسة فقط.');});
  adv('spending-analysis','تحليل الإنفاق والميزانية','تحليل الفواتير ومبيعات نقطة البيع المسجلة من محافظ SDG. لا يشمل الشحن والتحويلات. الميزانية مؤشر محلي وليست حدًا مصرفيًا.',
    '<label for="advancedSpendMonth">الشهر</label><input id="advancedSpendMonth" type="month"><form id="advancedBudgetForm"><label for="advancedBudget">ميزانية شهرية (SDG)</label><input id="advancedBudget" inputmode="numeric" data-sapay-numeric="whole" pattern="[1-9١-٩۱-۹][0-9٠-٩۰-۹]{0,11}" maxlength="12" required><button class="primary full" type="submit">حفظ الميزانية التجريبية</button></form><div id="advancedSpendResult" aria-live="polite"></div>');
  function renderSpend(){const box=advancedGet('advancedSpendResult');box.replaceChildren();if(!state.token||journalPending||journalError){field('advancedSpendResult','السجل غير متاح حاليًا.');return;}const monthInput=advancedGet('advancedSpendMonth');if(!monthInput.value)monthInput.value=posDay(new Date()).slice(0,7);const month=monthInput.value;if(!/^\d{4}-\d{2}$/.test(month))return;
    const wallets=state.wallets.filter(w=>w.currency==='SDG');const categories=new Map();let total=0n,partial=false;
    for(const row of journalRows){if(row.status!=='POSTED'||!Number.isFinite(Date.parse(row.createdAt))||posDay(row.createdAt).slice(0,7)!==month)continue;const m=row.metadata||{};if(!['DEMO_BILL','DEMO_POS'].includes(row.type))continue;const w=wallets.find(x=>x.id===m.walletId);if(!w)continue;const movement=walletMovement(row,w);if(movement===null){partial=true;continue;}if(movement>=0n)continue;const key=row.type==='DEMO_POS'?'نقطة البيع التجريبية':demoBillKinds[m.kind]||'فواتير';const n=-movement;categories.set(key,(categories.get(key)||0n)+n);total+=n;}
    box.innerHTML='<dl class="sa-facts sa-receipt-ledger"><div><dt>إجمالي المصروفات المسجلة</dt><dd dir="ltr">'+money(total)+' SDG</dd></div>'+[...categories].map(([k,v])=>'<div><dt>'+escapeHtml(localized(k))+'</dt><dd dir="ltr">'+money(v)+' SDG</dd></div>').join('')+'</dl>';
    if(budget&&budget.month===month){const remaining=budget.amount-total;box.innerHTML+='<p class="sa-detail">'+localized('الميزانية التجريبية')+' · <bdi dir="ltr">'+money(budget.amount)+' SDG</bdi></p><p>'+localized(remaining>=0n?'المتبقي من الميزانية':'تجاوز الميزانية')+' · <bdi dir="ltr">'+money(remaining>=0n?remaining:-remaining)+' SDG</bdi></p>';}
    if(partial)box.innerHTML+='<p class="sa-detail">توجد عمليات غير مكتملة التفاصيل، والمجاميع جزئية.</p>';
  }
  advancedGet('advancedSpendMonth').addEventListener('change',renderSpend);
  advancedGet('advancedBudgetForm').addEventListener('submit',e=>{e.preventDefault();const amount=advancedGet('advancedBudget').value.trim(),month=advancedGet('advancedSpendMonth').value;if(state.token&&!journalPending&&!journalError&&positive(amount)&&/^\d{4}-\d{2}$/.test(month)){budget={month,amount:BigInt(amount)};renderSpend();}});
  adv('card-controls','التحكم بالبطاقات','إعدادات لنموذج البطاقة فقط. لا تُصدر بطاقة ولا تؤثر هذه الخيارات على بطاقة أو معاملة حقيقية.',
    '<label for="advancedCardKind">نوع النموذج</label><select id="advancedCardKind"><option value="visa">Visa</option><option value="mastercard">Mastercard</option></select><div id="advancedCardOptions" class="settings-list"></div>');
  const controls=[['online','المشتريات عبر الإنترنت'],['international','الاستخدام الدولي'],['cash','السحب من الصراف'],['contactless','الدفع اللاتلامسي']];
  function renderControls(){const key=advancedGet('advancedCardKind').value,box=advancedGet('advancedCardOptions');box.replaceChildren();if(!state.token||!Object.hasOwn(cardSettings,key))return;for(const [id,label] of controls){const btn=document.createElement('button');btn.type='button';btn.className='setting-row';btn.setAttribute('aria-pressed',String(Boolean(cardSettings[key][id])));const name=document.createElement('b');name.textContent=localized(label);const value=document.createElement('span');value.textContent=localized(cardSettings[key][id]?'مفعّل في النموذج':'معطّل في النموذج');btn.append(name,value);btn.addEventListener('click',()=>{if(!state.token)return;cardSettings[key][id]=!cardSettings[key][id];renderControls();});box.append(btn);}}
  advancedGet('advancedCardKind').addEventListener('change',renderControls);
  adv('service-requests','الاعتراضات والطلبات','اختر عملية من سجلك التجريبي وأنشئ طلب مراجعة محليًا. لا يُرسل الاعتراض ولا يُعاد المال.',
    '<form id="advancedCaseForm"><label for="advancedCaseTxn">مرجع العملية التجريبية</label><select id="advancedCaseTxn"></select><label for="advancedCaseReason">سبب الطلب</label><select id="advancedCaseReason"><option value="wrong">تحويل خاطئ</option><option value="duplicate">عملية مكررة محتملة</option><option value="other">مراجعة عملية</option></select><button id="advancedCaseCreate" class="primary full" type="submit">إنشاء طلب مراجعة</button></form><div id="advancedCaseList" class="sa-settings-managed-list" aria-live="polite"></div>');
  const reasons={wrong:'تحويل خاطئ',duplicate:'عملية مكررة محتملة',other:'مراجعة عملية'};
  const ownRows=()=>state.token&&!journalPending&&!journalError?journalRows.filter(row=>row.status==='POSTED'&&typeof row.id==='string'&&historyWalletIds(row).some(id=>state.wallets.some(w=>w.id.toLowerCase()===id))):[];
  function renderCases(){const select=advancedGet('advancedCaseTxn'),prior=select.value,rows=ownRows();select.replaceChildren(...rows.map(row=>new Option(localized(journalLabels[row.type]||'عملية تجريبية')+' · …'+row.id.slice(-6),row.id)));if(rows.some(row=>row.id===prior))select.value=prior;select.disabled=!rows.length;advancedGet('advancedCaseCreate').disabled=!rows.length;
    const box=advancedGet('advancedCaseList');box.replaceChildren();if(!supportCases.length)emptyList(box);supportCases.forEach(item=>rowFor(box,localized(reasons[item.reason])+' · …'+item.transaction.slice(-6)+' · '+localized('محفوظ محليًا فقط')+' · …'+item.reference.slice(-6),null,()=>{supportCases=supportCases.filter(x=>x!==item);renderCases();formFeedback(advancedGet('advancedCaseForm'),'تمت إزالة العنصر من القائمة.');}));}
  advancedGet('advancedCaseForm').addEventListener('submit',e=>{e.preventDefault();if(!state.token)return;const row=ownRows().find(r=>r.id===advancedGet('advancedCaseTxn').value),reason=advancedGet('advancedCaseReason').value;
    if(!row||!Object.hasOwn(reasons,reason)){formFeedback(e.currentTarget,'اختر عنصرًا تجريبيًا أولًا.');return;}
    if(supportCases.some(x=>x.transaction===row.id&&x.reason===reason)){formFeedback(e.currentTarget,'هذا العنصر موجود بالفعل في القائمة.');return;}
    if(supportCases.length>=20){formFeedback(e.currentTarget,'بلغت الحد التجريبي للقائمة.');return;}
    supportCases.push({transaction:row.id,reason,reference:sessionRef('CASE')});renderCases();formFeedback(e.currentTarget,'تمت الإضافة إلى القائمة التجريبية.');
  });
  const renderAdvanced=key=>{if(key==='payment-request')renderRequest();if(key==='cash-preview')renderCash();if(key==='saved-billers'){populateBiller('advancedBiller');renderBillers();}if(key==='scheduled-payments'){populateBiller('advancedSchedule');advancedGet('advancedScheduleDate').min=posDay(new Date());renderSchedules();}if(key==='spending-analysis')renderSpend();if(key==='card-controls')renderControls();if(key==='service-requests')renderCases();};
  root.addEventListener('sapay:data',()=>{const page=root.dataset.currentPage;if(['payment-request','cash-preview','spending-analysis','service-requests'].includes(page)){if(page==='payment-request')cancelMoneyRequest();if(page==='cash-preview')cancelCash();renderAdvanced(page);}});
  root.addEventListener('sapay:logout',()=>{moneyRequest=null;cashVoucher=null;billers=[];schedules=[];supportCases=[];budget=null;cardSettings={visa:{},mastercard:{}};for(const id of ['advancedRequestResult','advancedCashResult','advancedBillerList','advancedScheduleList','advancedScheduleStatus','advancedSpendResult','advancedCardOptions','advancedCaseList'])clear(id);for(const id of ['advancedRequestWallet','advancedCashWallet','advancedCaseTxn']){clear(id);advancedGet(id).disabled=true;}for(const id of ['advancedRequestAmount','advancedCashAmount','advancedScheduleAmount','advancedScheduleDate','advancedSpendMonth','advancedBudget'])advancedGet(id).value='';});

  // Remaining handoff pages. Do not infer rates, KYC, payment availability, or private
  // identities from mockup art. Use only existing, authenticated demo data.
  const emptyIcon=(icon)=>'<span class="sa-empty-icon" aria-hidden="true">'+icon+'</span>';
  const shield='<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M12 3 4 6v5c0 4 3 8 8 10 5-2 8-6 8-10V6Z"/><path d="M12 8v5m0 3h.01"/></svg>';
  const bell='<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M18 8a6 6 0 0 0-12 0c0 7-2 7-2 9h16c0-2-2-2-2-9ZM10 20a2 2 0 0 0 4 0"/></svg>';
  const chart='<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 4v16h18M7 15v-3m4 3V9m4 6v-5m4 5V6"/></svg>';
  const gift='<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 11h18V7H3Zm2 0v9h14v-9M12 7v13m0-13C6 8 5 2 9 3c2 0 3 4 3 4Zm0 0c6 1 7-5 3-4-2 0-3 4-3 4Z"/></svg>';
  const cls='sa-card sa-reference-section';
  const info=(icon,title,copy)=>'<section class="'+cls+' sa-reference-empty">'+emptyIcon(icon)+'<h3 class="sa-title">'+title+'</h3><p>'+copy+'</p></section>';
  const goBtn=(key,label)=>'<button type="button" class="outline-btn sa-reference-button" data-go="'+key+'">'+label+'</button>';
  const tile=(title,val)=>'<div class="sa-card sa-summary-tile"><span>'+title+'</span><strong>'+val+'</strong></div>';
  const pg=(key,title,back,content)=>{ pages[key].innerHTML=screenTitle(title,back)+content; };

  pg('notifications','الإشعارات','home',
    '<section class="panel sa-reference-section"><p class="sa-detail">إشعارات العمليات المسجّلة داخل التطبيق فقط. لا تُرسل إشعارات دفع خارج التطبيق.</p>'+
    '<label for="notificationFilter">نوع الإشعار</label><select id="notificationFilter" class="directory-search"><option value="all">الكل</option><option value="transfer">التحويلات</option><option value="bill">فواتير</option><option value="credit">الشحن التجريبي</option><option value="pos">مبيعات تجريبية</option></select>'+
    '<p id="notificationCount" class="sa-detail" role="status"></p><div id="demoNotifications" class="history-list sa-feed" aria-live="polite"></div>'+
    '<button id="notificationMore" type="button" class="outline-btn full" hidden>عرض المزيد</button></section>');
  pg('profile-stats','الملف الشخصي والإحصاءات','account',
    '<section class="sa-card sa-reference-person">'+emptyIcon(profileIcon)+'<h3 class="sa-title">حسابك التجريبي</h3><p id="profileStatsEmail" dir="ltr">—</p></section>'+
    '<div class="sa-summary-grid" id="profileStatsCounts"></div>'+
    '<section class="'+cls+'"><h3 class="sa-title">نشاط الشهر</h3><div id="profileStatsChart"></div></section>'+
    '<div class="sa-reference-actions">'+goBtn('monthly-stats','الإحصاءات الشهرية')+goBtn('statistics','جميع الإحصاءات')+'</div>');
  pg('market','ملخص السوق','account',
    '<section class="'+cls+' sa-market-summary">'+emptyIcon(chart)+'<h3 class="sa-title">عروض اليوم</h3><p>لا توجد عروض أو أسعار معتمدة للعرض الآن.</p></section>'+
    '<div class="sa-summary-grid" aria-label="فئات العروض">'+['المطاعم','المقاهي','التسوّق','المتاجر'].map(label=>tile(label,'غير متاح')).join('')+'</div>'+
    '<div class="sa-reference-actions">'+goBtn('offers','العروض المميزة')+'</div>');
  pg('offers','العروض المميزة','market',
    '<div class="sa-offer-stack">'+[['الحج والعمرة','لا توجد عروض متاحة حاليًا.'],['الطيران','لا توجد خصومات منشورة.']].map(([title,copy])=>
      '<section class="'+cls+' sa-offer-card">'+emptyIcon(gift)+'<div><h3 class="sa-title">'+title+'</h3><p>'+copy+'</p></div></section>').join('')+
    '</div>');
  pg('monthly-stats','الإحصاءات الشهرية','statistics',
    '<section class="'+cls+' sa-monthly-report"><h3 class="sa-title">تقرير العمليات الشهرية</h3><label for="reportMonth">اختر الشهر</label><select id="reportMonth" class="directory-search"></select><div id="monthlyStatsBody" aria-live="polite"></div></section>'+
    '<div class="sa-reference-actions">'+goBtn('statistics','نظرة عامة')+'</div>');
  const identityScan='<svg viewBox="0 0 80 80" width="74" height="74" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+
    '<path d="M7 24V7h17m32 0h17v17m0 32v17H56m-32 0H7V56"/><rect x="29" y="37" width="22" height="18" rx="4"/><path d="M33 37v-5a7 7 0 0 1 14 0v5m-7 8v3"/></svg>';
  const scanSlot=(label)=>'<figure class="sa-identity-scan"><span aria-hidden="true">'+identityScan+'</span><figcaption>'+label+'</figcaption></figure>';
  pg('customer-card','بطاقة العميل','account',
    '<section class="'+cls+' sa-customer-pass">'+scanSlot('رمز QR غير متاح في النسخة التجريبية.')+
    '<h3 class="sa-title">بطاقة العميل التجريبية</h3><dl class="sa-reference-details">'+
    '<div><dt>الحساب</dt><dd id="customerCardEmail" dir="ltr">—</dd></div>'+
    '<div><dt>رقم البطاقة وIBAN</dt><dd>غير صادرين</dd></div>'+
    '<div><dt>المحافظ المتاحة</dt><dd id="customerWalletCount">—</dd></div>'+
    '<div><dt>الرصيد التجريبي</dt><dd id="customerCardBalance">—</dd></div></dl></section>'+
    '<div class="sa-reference-actions sa-identity-actions"><button type="button" class="primary" data-go="wallets">محافظي</button>'+goBtn('digital-id','الهوية الرقمية')+'</div>');
  pg('digital-id','الهوية الرقمية','account',
    '<section class="'+cls+' sa-identity-doc"><div class="sa-id-visual">'+
    '<div class="sa-id-portrait">'+emptyIcon(profileIcon)+'<span>صورة الهوية غير متاحة</span></div>'+
    scanSlot('رمز QR غير متاح في النسخة التجريبية.')+'</div>'+
    '<p class="sa-detail">لم تُصدر هوية رقمية. لا تعرض هذه النسخة وثائق أو بيانات تحقق رسمية.</p>'+
    '<dl class="sa-reference-details"><div><dt>رقم الهوية</dt><dd>غير متاح</dd></div>'+
    '<div><dt>تاريخ الإصدار</dt><dd>—</dd></div><div><dt>الانتهاء</dt><dd>—</dd></div></dl></section>'+
    '<section class="'+cls+'"><h3 class="sa-title">محاكاة التعريف الرقمي</h3><p class="sa-detail">نموذج تعليمي لرمز تعريف عشوائي. لا يمثل شخصًا أو وثيقة، ولا يصلح للتحقق من الهوية.</p>'+
    '<button type="button" id="identityDemoPreview" class="primary full">عرض نموذج التعريف التجريبي</button><div id="identityDemoResult" aria-live="polite"></div></section>'+
    '<section class="'+cls+'"><h3 class="sa-title">حالة الربط الرسمي</h3><p class="sa-detail">لا يوجد ربط بهوية حكومية أو مزوّد تحقق رسمي. لن يُطلب رقم هوية أو صورة وثيقة في هذه المعاينة.</p></section>'+
    '<div class="sa-reference-actions">'+goBtn('customer-card','بطاقة العميل')+goBtn('support','الدعم والمساعدة')+'</div>');
  const identityGet=id=>pages['digital-id'].querySelector('#'+id);
  const clearIdentityDemo=()=>{identityGet('identityDemoResult').replaceChildren();};
  identityGet('identityDemoPreview').addEventListener('click',()=>{
    if(!state.token||root.dataset.currentPage!=='digital-id')return;
    const reference='SAPAY-DEMO-ID-'+crypto.randomUUID();
    identityGet('identityDemoResult').innerHTML='<section class="sa-card sa-identity-doc"><p class="sa-detail">معاينة غير صالحة لإثبات الهوية</p><bdi class="sa-statement-ref" dir="ltr">'+escapeHtml(reference)+'</bdi>'+
      '<div id="identityDemoQr" class="sa-pos-qr" role="img" aria-label="رمز تعريف عشوائي تجريبي" hidden></div><button type="button" id="identityDemoClose" class="outline-btn full">إغلاق المعاينة</button></section>';
    const qr=identityGet('identityDemoQr');
    if(typeof window.qrcode==='function')try{
      const code=window.qrcode(0,'M');code.addData(reference);code.make();qr.innerHTML=code.createSvgTag({cellSize:1,margin:4,scalable:true,title:'DEMO ONLY'});qr.hidden=false;
    }catch{/* The synthetic reference remains visible. */}
    identityGet('identityDemoClose').addEventListener('click',clearIdentityDemo,{once:true});
  });
  root.addEventListener('sapay:logout',clearIdentityDemo);
  pg('statistics','الإحصاءات','account',
    '<section class="'+cls+' sa-stats-balance"><h3 class="sa-title">الرصيد الحالي</h3><div id="statisticsBalance" class="sa-balance">—</div></section>'+
    '<dl class="sa-stat-grid" id="statisticsCounts" aria-live="polite"></dl>'+
    '<div class="sa-reference-actions"><button type="button" class="primary sa-reference-button" data-go="monthly-stats">التقرير الشهري</button></div>');

  const notify=document.createElement('button');
  notify.type='button'; notify.className='sa-home-notifications'; notify.dataset.go='notifications';
  notify.setAttribute('aria-label','فتح الإشعارات'); notify.innerHTML=bell;
  pages.home.querySelector('.sa-home-greeting').append(notify);

  // Use each journal once. Monthly percentages describe operation counts, not
  // spending or funds sent; a journal can include more than one wallet posting.
  const activityKinds=[
    ['TRANSFER','التحويلات'],['DEMO_CREDIT','الشحن التجريبي'],['EXTERNAL_TRANSFER','محاكاة خارجية'],['DEMO_BILL','فواتير'],['DEMO_POS','مبيعات تجريبية']
  ];
  function countActivity(rows) {
    const values=Object.fromEntries(activityKinds.map(([key])=>[key,0]));
    for(const row of rows) if(row && Object.hasOwn(values,row.type)) values[row.type]++;
    return values;
  }
  const chartColors=['#32D9FF','#86EFAC','#537BE5','#B5C8F3','#FCA5A5'];
  function monthOutput(count,total) {
    let at=0;
    const segments=activityKinds.map(([key],i)=>{
      const from=at;
      at+=100*count[key]/total;
      return chartColors[i]+' '+from+'% '+Math.min(at,100)+'%';
    });
    const legend=activityKinds.map(([key,label],i)=>{
      const pc=Math.round(100*count[key]/total);
      return '<div class="sa-month-row"><span class="sa-legend-swatch" style="--series:'+chartColors[i]+'" aria-hidden="true"></span><span>'+label+'</span><b>'+count[key]+' · '+pc+'٪</b></div>';
    }).join('');
    return '<div class="sa-month-donut" style="background-image:conic-gradient('+segments.join(',')+')" aria-hidden="true">'+
      '<div><strong>'+total+'</strong><small>عملية</small></div></div><div class="sa-month-legend">'+legend+'</div>';
  }
  function profileActivityBars(rows,total) {
    const bins=[0,0,0,0,0];
    for(const row of rows) {const day=Number(posDay(row.createdAt).slice(-2));if(day>=1&&day<=31)bins[Math.floor((day-1)/7)]++;}
    return '<div class="sa-month-bars" aria-label="عدد العمليات أسبوعيًا">'+bins.map((value,index)=>{
      const level=Math.round(100*value/total);
      return '<div><span class="sa-week-bar" aria-hidden="true"><span style="--level:'+level+'%"></span></span>'+
        '<small>أسبوع '+(index+1)+'</small><b>'+value+'</b></div>';
    }).join('')+'</div>';
  }
  let notificationLimit=10,selectedReportMonth='';
  const notificationFilter=pages.notifications.querySelector('#notificationFilter'),reportMonth=pages['monthly-stats'].querySelector('#reportMonth');
  notificationFilter.addEventListener('change',()=>{notificationLimit=10;paintExpanded('notifications');});
  pages.notifications.querySelector('#notificationMore').addEventListener('click',()=>{notificationLimit+=10;paintExpanded('notifications');});
  reportMonth.addEventListener('change',()=>{selectedReportMonth=reportMonth.value;paintExpanded('monthly-stats');});
  pages.notifications.querySelector('#demoNotifications').addEventListener('click',event=>{
    if(!state.token||journalPending||journalError)return;
    const generic=event.target.closest?.('[data-journal-receipt]');
    if(generic){showJournalReceipt(journalReceiptModel(journalRows.find(row=>row.id===generic.dataset.journalReceipt)));return;}
    const transfer=event.target.closest?.('[data-transfer-receipt]');
    if(transfer)openTransferReceipt(transferReceiptFromRow(journalRows.find(row=>row.id===transfer.dataset.transferReceipt)));
  });
  function paintExpanded(key) {
    const target=pages[key];
    const current=journalRows.filter(row=>row&&typeof row.type==='string');
    const emails=state.user?.email||'حساب تجريبي';
    const count=countActivity(current);
    const now=new Date();
    const posted=current.filter(row=>row.status==='POSTED'&&Object.hasOwn(count,row.type)&&Number.isFinite(Date.parse(row.createdAt)));
    const currentMonth=posDay(now).slice(0,7);
    if(key==='monthly-stats'){
      if(journalPending||journalError||!state.token){reportMonth.replaceChildren();reportMonth.disabled=true;}
      else{
        const months=[...new Set([currentMonth,...posted.map(row=>posDay(row.createdAt).slice(0,7))])].sort().reverse();
        if(!months.includes(selectedReportMonth))selectedReportMonth=currentMonth;
        reportMonth.replaceChildren(...months.map(value=>new Option(value,value)));
        reportMonth.value=selectedReportMonth;reportMonth.disabled=false;
      }
    }
    const month=posted.filter(row=>posDay(row.createdAt).slice(0,7)===(key==='monthly-stats'?selectedReportMonth||currentMonth:currentMonth));
    const monthCount=countActivity(month);
    const monthTotal=Object.values(monthCount).reduce((a,b)=>a+b,0);
    const copyBalance=target=>{if($('totalBalance').hidden){target.textContent=localized('الرصيد مخفي');return;}target.replaceChildren(...Array.from($('totalBalance').childNodes,node=>node.cloneNode(true)));};
    if(key==='notifications') {
      const outlet=target.querySelector('#demoNotifications');
      const more=$('notificationMore'),result=$('notificationCount');
      outlet.replaceChildren();more.hidden=true;result.textContent='';notificationFilter.disabled=journalPending||Boolean(journalError)||!state.token;
      if(!state.token)return;
      if(journalPending){outlet.innerHTML=journalSkeleton('جارٍ تحميل الإشعارات…');return;}
      if(journalError){outlet.innerHTML=info(bell,'تعذّر تحديث الإشعارات','لا تُرسل إشعارات دفع خارج التطبيق.');return;}
      const allowed={transfer:['TRANSFER','EXTERNAL_TRANSFER'],bill:['DEMO_BILL'],credit:['DEMO_CREDIT'],pos:['DEMO_POS']};
      const items=current.filter(row=>Object.hasOwn(journalLabels,row.type)&&
        (notificationFilter.value==='all'||allowed[notificationFilter.value]?.includes(row.type)));
      paintHistory(outlet,items.slice(0,notificationLimit),'لا توجد إشعارات مطابقة.');
      result.textContent=localized('النتائج')+': '+Math.min(notificationLimit,items.length)+' / '+items.length;
      more.hidden=items.length<=notificationLimit;
    }
    if(key==='monthly-stats'||key==='profile-stats') {
      if(journalPending){
        if(key==='monthly-stats') $('monthlyStatsBody').innerHTML=journalSkeleton('جارٍ تحميل الإحصاءات…');
        else {
          $('profileStatsEmail').textContent=emails;
          $('profileStatsCounts').replaceChildren();
          $('profileStatsChart').innerHTML=journalSkeleton('جارٍ تحميل الإحصاءات…');
        }
        return;
      }
      const body=monthTotal&&!journalError ? '<p class="sa-detail">توزيع عدد العمليات المكتملة بحسب النوع، وليس قيمة المصروفات.</p>'+monthOutput(monthCount,monthTotal):
        '<p class="sa-detail">'+(journalError?'تعذّر تحديث سجل العمليات.':'لا توجد عمليات مكتملة في الشهر المحدد.')+'</p>';
      if(key==='monthly-stats') $('monthlyStatsBody').innerHTML=body;
      else {
        $('profileStatsEmail').textContent=emails;
        $('profileStatsCounts').innerHTML=tile('التحويلات المسجّلة',journalError?'—':count.TRANSFER)+tile('العمليات المسجّلة',journalError?'—':current.length);
        $('profileStatsChart').innerHTML=monthTotal?'<p class="sa-detail">عدد العمليات خلال أسابيع الشهر الحالي.</p>'+profileActivityBars(month,monthTotal):body;
      }
    }
    if(key==='customer-card'){
      $('customerCardEmail').textContent=emails;$('customerWalletCount').textContent=state.wallets.length;
      copyBalance($('customerCardBalance'));
    }
    if(key==='statistics'){
      copyBalance($('statisticsBalance'));
      if(journalPending){
        $('statisticsCounts').innerHTML='<div class="sa-stat-loading"><dt>'+journalSkeleton('جارٍ تحميل الإحصاءات…')+'</dt></div>';
        return;
      }
      const details=[['إجمالي العمليات المسجّلة',journalError?'—':current.length],['التحويلات المسجّلة',journalError?'—':count.TRANSFER],
        ['المحافظ التجريبية',state.wallets.length],['حد التحويل اليومي','غير محدد في المعاينة'],
        ['بطاقات صادرة','لا توجد'],['خدمات حكومية مفعّلة','لا توجد']];
      $('statisticsCounts').innerHTML=details.map(([name,value])=>'<div class="sa-stat-tile"><dt>'+name+'</dt><dd>'+value+'</dd></div>').join('');
    }
  }
  function chartBalanceSeries(limit) {
    const sdg=state.wallets.filter(w=>w.currency==='SDG');
    if(!sdg.length||journalPending||journalError)return [];
    const ids=new Set(sdg.map(w=>w.id));
    let current=sdg.reduce((n,w)=>n+BigInt(w.balanceMinor),0n);
    const rows=journalRows.filter(row=>row.status==='POSTED'&&Number.isFinite(Date.parse(row.createdAt)))
      .sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt));
    const points=[];
    for(const row of rows){
      const m=row.metadata||{},ps=Array.isArray(row.postings)?row.postings:[];
      const amount=side=>{const p=ps.find(p=>p.side===side&&p.currency==='SDG'&&/^[1-9][0-9]*$/.test(p.amountMinor));return p?BigInt(p.amountMinor):null;};
      let delta=null;
      // The PostgreSQL journal returns only postings owned by this user;
      // wallet funding is a DEBIT in the ledger, not its clearing CREDIT.
      if(row.type==='DEMO_CREDIT'&&ids.has(m.walletId))delta=amount('DEBIT')??amount('CREDIT');
      else if(['DEMO_BILL','DEMO_POS'].includes(row.type)&&ids.has(m.walletId)){
        const debit=amount('DEBIT')??amount('CREDIT');if(debit!==null)delta=-debit;
      }else if(['TRANSFER','EXTERNAL_TRANSFER'].includes(row.type)&&(ids.has(m.fromWalletId)||ids.has(m.toWalletId))){
        const a=amount('DEBIT')??amount('CREDIT');if(a!==null)delta=(ids.has(m.toWalletId)?a:0n)-(ids.has(m.fromWalletId)?a:0n);
      }
      if(delta===null)continue;
      if(current<0n||current>BigInt(Number.MAX_SAFE_INTEGER))return [];
      points.push({time:row.createdAt,balance:Number(current),delta:String(delta),ref:row.id});
      current-=delta;
      if(points.length>=limit)break;
    }
    return points.reverse();
  }
  function paintCyanChart() {
    const plot=$('cyanPlot'),caption=$('cyanChartCaption');
    if(!plot||!caption)return;
    plot.replaceChildren();plot.setAttribute('aria-label',localized('مخطط رصيد المحاكاة'));
    if($('totalBalance').hidden){caption.textContent=localized('الرصيد مخفي');return;}
    if(journalPending){caption.textContent=localized('جارٍ تحميل السجل…');return;}
    if(journalError){caption.textContent=localized('تعذّر تحديث سجل العمليات.');return;}
    const history=chartBalanceSeries(Number($('cyanPeriod')?.value||8));
    if(history.length<2){caption.textContent=localized('لا توجد بيانات كافية للمخطط');return;}
    const values=history.map(p=>p.balance);
    const max=Math.max(2000,Math.ceil(Math.max(...values)/2000)*2000);
    const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
    svg.setAttribute('viewBox','0 0 350 126');svg.setAttribute('aria-hidden','true');
    const coords=values.map((v,i)=>[35+i*(303/(values.length-1)),102-(Math.max(0,v)/max)*84]);
    const make=(tag,attrs,text)=>{const el=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,String(v));if(text!==undefined)el.textContent=text;svg.append(el);return el;};
    for(let i=0;i<=4;i++){const y=18+i*21;make('line',{x1:35,y1:y,x2:338,y2:y,class:'cyan-gridline'});make('text',{x:29,y:y+3,class:'cyan-axis','text-anchor':'end'},String(max*(4-i)/4000)+'k');}
    const path=coords.map(([x,y],i)=>(i?'L':'M')+x.toFixed(1)+' '+y.toFixed(1)).join(' ');
    make('path',{d:path+' L338 102 L35 102Z',class:'cyan-area'});
    make('path',{d:path,class:'cyan-line'});
    coords.forEach(([x,y],i)=>{
      const dot=make('circle',{cx:x,cy:y,r:i===coords.length-1?4.7:2.6,class:'cyan-dot'});
      const title=document.createElementNS(ns,'title');title.textContent=posReceiptTime(history[i].time)+' · '+money(history[i].balance)+' SDG';dot.append(title);
    });
    const multipleDays=new Set(history.map(p=>posDay(p.time))).size>1;
    const ticks=[...new Set((multipleDays?[0,.5,1]:[0,.25,.5,.75,1]).map(part=>Math.round(part*(history.length-1))))];
    ticks.forEach((j,i)=>{const stamp=sudanTimestamp(history[j].time);make('text',{x:coords[j][0],y:121,class:'cyan-axis','text-anchor':i===0?'start':i===ticks.length-1?'end':'middle'},stamp?(multipleDays?stamp.slice(8,10)+'/'+stamp.slice(5,7)+' ':'')+stamp.slice(11,16):'—');});
    plot.append(svg);plot.setAttribute('aria-label',localized('مخطط رصيد المحاكاة')+': '+values.join(', ')+' SDG · UTC+02');
    caption.replaceChildren(document.createTextNode(localized('رصيد المحاكاة')+' · '));
    const value=document.createElement('bdi');value.dir='ltr';value.textContent=money(values.at(-1))+' SDG';caption.append(value,document.createTextNode(' · UTC+02'));
  }
  cyanChart.querySelector('#cyanPeriod').addEventListener('change',paintCyanChart);
  root.addEventListener('sapay:data',paintCyanChart);
  root.addEventListener('sapay:logout',()=>{$('cyanPlot').replaceChildren();$('cyanChartCaption').textContent='';});
  const dynamicPages=['notifications','profile-stats','monthly-stats','customer-card','statistics'];
  root.addEventListener('sapay:data',()=>{
    const key=root.dataset.currentPage;
    if(dynamicPages.includes(key))paintExpanded(key);
  });
  root.addEventListener('sapay:logout',()=>{
    notificationLimit=10;notificationFilter.value='all';notificationFilter.disabled=true;$('notificationMore').hidden=true;$('notificationCount').textContent='';selectedReportMonth='';reportMonth.replaceChildren();reportMonth.disabled=true;
    for(const id of ['profileStatsEmail','customerCardEmail','customerWalletCount','customerCardBalance','statisticsBalance']) $(id).textContent='—';
    for(const id of ['profileStatsCounts','profileStatsChart','monthlyStatsBody','statisticsCounts','demoNotifications']) $(id).replaceChildren();
  });
  definitions.forEach(([key])=>root.append(pages[key]));
  const renderRecipients=()=>{
    const frequent=[...sessionRecipients.entries()].reverse().filter(([,count])=>count>1)
      .sort((a,b)=>b[1]-a[1]).slice(0,3);
    recipients.replaceChildren();
    recipients.hidden=!frequent.length || !state.token || !state.wallets.length;
    if(recipients.hidden)return;
    const title=document.createElement('p');
    title.className='sa-test-caption';
    title.textContent='المستفيدون المتكررون في هذه الجلسة';
    const row=document.createElement('div');
    for(const [id] of frequent){
      const button=document.createElement('button');
      button.type='button';button.className='outline-btn';
      const label=document.createElement('span'); label.textContent='محفظة';
      const suffix=document.createElement('bdi'); suffix.dir='ltr'; suffix.textContent=ownedWallet(id)?walletNumber(id):'•••• '+id.slice(-4);
      button.append(label,suffix);
      button.addEventListener('click',()=>{
        if(!state.token || !sessionRecipients.has(id) || !state.wallets.length)return;
        go('transfers');
        $('inlineOwnDestination').value='';delete $('inlineOwnDestination').dataset.selectedWallet;
        $('inlineDestination').value=id;
        $('inlineAmount').value='';
        $('inlineTransferMessage').hidden=true;
        $('inlineAmount').focus();
      });
      row.append(button);
    }
    recipients.append(title,row);
  };
  root.addEventListener('sapay:data',renderRecipients);
  root.addEventListener('sapay:logout',()=>{ recipients.replaceChildren(); recipients.hidden=true; });
  // Main navigation starts a new path; in-page controls remember their actual
  // entry point. The header's declared destination remains the initial fallback.
  const backPath=[];
  const go=(key,navigation='forward')=>{
    if (!pages[key]) return;
    const previous=root.dataset.currentPage;
    if(navigation==='reset') backPath.length=0;
    else if(navigation==='forward' && previous!==key) {
      const earlier=backPath.lastIndexOf(key);
      if(earlier!==-1) backPath.splice(earlier);
      else if(pages[previous]) backPath.push(previous);
    }
    if(root.dataset.currentPage!==key && ['bill-detail','government-detail','transfers'].includes(root.dataset.currentPage)){
      simPhone.value='';
      clearBillDraft();
    }
    definitions.forEach(([name])=>pages[name].classList.toggle('active',name===key));
    if(key!==previous&&previous==='digital-id')clearIdentityDemo();
    if(key!==previous&&previous==='merchant-profile'&&merchantDraft)clearMerchantDraft();
    if(key!==previous&&previous==='payment-request')cancelMoneyRequest();
    if(key!==previous&&previous==='cash-preview')cancelCash();
    if(key!==previous&&previous==='bank-request'){demoRequest=null;extGet('demoRequestResult').replaceChildren();}
    if(key==='merchant-profile'&&!merchantSaved&&!merchantDraft)clearMerchantDraft();
    if(key!==root.dataset.currentPage){clearPosWebA4();if(posQrDialog.open)posQrDialog.close();}
    root.dataset.currentPage=key;
    if(!root.hidden) document.documentElement.dataset.sapayDashboard=key;
    if(key==='receive')renderReceive();
    if(key==='wallet-statement')renderWalletStatement();
    if(key==='merchant-sale')renderPosBalances();
    if(key==='merchant-statement')renderMerchantStatement();
    document.documentElement.classList.toggle('sa-reference-route',(dynamicPages.includes(key)||settingsExtraRoutes.includes(key)||advancedRoutes.includes(key)||['cards','history','account','receive','wallet-statement','services','government','transfers','settings','support','market','offers','digital-id','bill-detail','government-detail','merchant-sale','merchant-statement','merchant-profile'].includes(key)));
    const mainPages=['home','cards','history','account'];
    const activeKey=mainPages.includes(key)?key:backPath.find(k=>mainPages.includes(k))||(['transfers','receive','notifications'].includes(key)?'home':'account');
    document.querySelectorAll('.app-nav [data-page],.sa-dialog-nav [data-page]').forEach(button=>{
      const active=button.dataset.page===activeKey;
      button.classList.toggle('active',active);
      if(active) button.setAttribute('aria-current','page');
      else button.removeAttribute('aria-current');
    });
    if(key==='transfers') { populateTransfer(); setTransferMode('internal'); }
    if(key==='history'&&state.token&&!walletRefreshPending)void refreshData();
    if(dynamicPages.includes(key)) paintExpanded(key);
    if(key==='account'){applyAlias();void paintSecurityStatus();}
    if(settingsExtraRoutes.includes(key))renderSettingsExtra(key);
    if(advancedRoutes.includes(key))renderAdvanced(key);
    if(key==='settings'){ $('settingsAppearance').textContent=document.documentElement.dataset.theme==='dark'?'داكن':'فاتح';syncVisibility();void paintSecurityStatus();}
    window.scrollTo(0,0);
    pages[key].querySelector('.sa-ref-heading h2')?.focus({preventScroll:true});
  };
  nav.addEventListener('click',e=>{const button=e.target.closest('[data-page]');if(button)go(button.dataset.page,'reset');});
  root.addEventListener('click', e=>{
    const target=typeof e.target?.closest==='function'?e.target:e.target?.parentElement;
    const button=target?.closest('[data-go]');
    if(!button || button.disabled) return;
    if(button.closest('.sa-ref-head')) go(backPath.pop()||button.dataset.go,'back');
    else { go(button.dataset.go); if(button.hasAttribute('data-cyan-bank'))setTransferMode('external'); }
  });
  for (const id of ['actionDialog','receiptDialog']) {
    const dialog=$(id);
    const modalNav=document.createElement('nav');
    modalNav.className='sa-dialog-nav';
    modalNav.setAttribute('aria-label','التنقل الرئيسي');
    fillNav(modalNav);
    modalNav.addEventListener('click',e=>{
      const control=e.target.closest('[data-page]');
      if (!control) return;
      dialog.close();
      go(control.dataset.page,'reset');
    });
    dialog.append(modalNav);
  }
  $('receiptNewTransfer').addEventListener('click',()=>{
    $('receiptDialog').close(); $('inlineTransfer').reset(); go('transfers');
  });
  $('receiptHome').addEventListener('click',()=>{ $('receiptDialog').close(); go('home','reset'); });
  $('receiptDialog').addEventListener('close',()=>{ if (!$('receiptDialog').open) receipt=null; });
  $('accountLogout').addEventListener('click',()=>logout());
  $('settingsLogout').addEventListener('click',()=>logout());
})();
