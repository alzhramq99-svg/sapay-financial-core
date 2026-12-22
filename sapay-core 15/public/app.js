'use strict';
const $ = (id) => document.getElementById(id);
const state = {
  token: sessionStorage.getItem('sapay_access_token') || '',
  refreshToken: sessionStorage.getItem('sapay_refresh_token') || '',
  user: null,
  wallets: [],
  authMode: 'login',
};
let refreshInFlight = null;
let sessionGeneration = 0;
const authChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('sapay_auth_channel') : null;
if (authChannel) {
  authChannel.addEventListener('message', (event) => {
    const msg = event?.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'rotated' && msg.fromRefreshToken && state.refreshToken === msg.fromRefreshToken && msg.accessToken && msg.refreshToken) {
      saveSession({ accessToken: msg.accessToken, refreshToken: msg.refreshToken });
    } else if (msg.type === 'logout' && msg.refreshToken && state.refreshToken === msg.refreshToken) {
      logout(false, false, false);
    }
  });
}
function saveSession(result) {
  state.token = result.accessToken || '';
  if (result.refreshToken) state.refreshToken = result.refreshToken;
  if (result.user) state.user = result.user;
  if (state.token) sessionStorage.setItem('sapay_access_token', state.token);
  if (state.refreshToken) sessionStorage.setItem('sapay_refresh_token', state.refreshToken);
}
function clearSessionStorage() {
  sessionGeneration += 1;
  state.token = ''; state.refreshToken = ''; state.user = null; state.wallets = [];
  sessionStorage.removeItem('sapay_access_token');
  sessionStorage.removeItem('sapay_refresh_token');
  sessionStorage.removeItem('sapay_demo_card_ui_v1');
}
// Auth screens are bilingual (Arabic default, English optional). Messages are chosen by the
// stable `code` returned by the API, so server wording never leaks into the UI untranslated.
const I18N = {
  ar: {
    'tab.login': 'تسجيل الدخول', 'tab.register': 'حساب جديد',
    'field.email': 'البريد الإلكتروني', 'field.password': 'كلمة المرور', 'field.code': 'رمز الاستعادة',
    'field.newPassword': 'كلمة المرور الجديدة', 'field.confirmPassword': 'تأكيد كلمة المرور',
    'login.title': 'مرحبًا بعودتك', 'login.hint': 'سجّل الدخول للوصول إلى محفظتك التجريبية.', 'login.submit': 'دخول آمن',
    'register.title': 'أنشئ حساب SApay', 'register.hint': 'استخدم بريدًا تجريبيًا وكلمة مرور من 12 حرفًا على الأقل.', 'register.submit': 'إنشاء الحساب',
    'password.show': 'إظهار كلمة المرور', 'password.hide': 'إخفاء كلمة المرور', 'password.placeholder': 'كلمة المرور',
    'forgot.link': 'نسيت كلمة المرور؟', 'forgot.title': 'نسيت كلمة المرور؟',
    'forgot.hint': 'أدخل بريدك وسنرسل إليه رابطًا ورمزًا لإعادة تعيين كلمة المرور إذا كان مسجلًا لدينا.',
    'forgot.submit': 'أرسل تعليمات الاستعادة', 'forgot.haveCode': 'لديّ رمز بالفعل',
    'forgot.sent': 'إذا كان هذا البريد مسجلًا فستصلك رسالة خلال دقائق. تحقق من البريد الوارد والرسائل غير المرغوب فيها، ثم اضغط «لديّ رمز بالفعل».',
    'reset.title': 'تعيين كلمة مرور جديدة', 'reset.hint': 'الصق الرمز الذي وصلك في البريد، ثم اختر كلمة مرور جديدة من 12 حرفًا على الأقل.',
    'reset.submit': 'حفظ كلمة المرور', 'reset.mismatch': 'كلمتا المرور غير متطابقتين.', 'reset.missingCode': 'الصق رمز الاستعادة من رسالة البريد.',
    'reset.done': 'تم تحديث كلمة المرور. سجّل الدخول بكلمة المرور الجديدة.', 'reset.faceIdCleared': 'تم إلغاء Face ID المحفوظ؛ فعّله مجددًا بعد تسجيل الدخول.',
    'back.login': 'العودة إلى تسجيل الدخول', 'checking': 'جارٍ التحقق…', 'sending': 'جارٍ الإرسال…',
    'faceid.button': '◉ تسجيل الدخول باستخدام Face ID',
    'err.INVALID_EMAIL': 'أدخل بريدًا إلكترونيًا صحيحًا.',
    'err.WEAK_PASSWORD': 'يجب أن تكون كلمة المرور من 12 إلى 128 حرفًا.',
    'err.INVALID_CREDENTIALS': 'البريد الإلكتروني أو كلمة المرور غير صحيحة. إن نسيت كلمة المرور فاضغط «نسيت كلمة المرور؟».',
    'err.EMAIL_ALREADY_REGISTERED': 'يوجد حساب بهذا البريد بالفعل، وبياناته ومحافظه محفوظة كما هي. سجّل الدخول، أو استخدم «نسيت كلمة المرور؟» لتعيين كلمة مرور جديدة.',
    'err.RESET_TOKEN_INVALID': 'رمز الاستعادة غير صالح أو منتهي الصلاحية أو استُخدم من قبل. اطلب رمزًا جديدًا.',
    'err.SESSION_REVOKED': 'انتهت الجلسة أو تم إلغاؤها. سجّل الدخول مرة أخرى.',
    'err.SESSION_REQUIRED': 'انتهت الجلسة. سجّل الدخول مرة أخرى.',
    'err.INVALID_REFRESH_TOKEN': 'انتهت الجلسة. سجّل الدخول مرة أخرى.',
    'err.RATE_LIMITED': 'محاولات كثيرة خلال وقت قصير. يمكنك المحاولة مجددًا بعد {s} ثانية.',
    'err.MAX_DEMO_AMOUNT': 'المبلغ يتجاوز الحد المسموح للعمليات التجريبية.',
    'err.MISSING_SOURCE_WALLET': 'المحفظة المصدر غير موجودة.',
    'history.demoCredit': 'شحن رصيد تجريبي',
    'history.selfTransfer': 'تحويل بين محافظك',
    'history.incoming': 'تحويل وارد',
    'history.outgoing': 'تحويل صادر',
    'rate.ready': 'يمكنك المحاولة الآن.', 'err.generic': 'تعذر إكمال الطلب. حاول مرة أخرى.',
    'invalid.form': 'تحقق من البريد الإلكتروني وكلمة المرور ومتطلبات الحقول.',
  },
  en: {
    'tab.login': 'Sign in', 'tab.register': 'New account',
    'field.email': 'Email', 'field.password': 'Password', 'field.code': 'Reset code',
    'field.newPassword': 'New password', 'field.confirmPassword': 'Confirm password',
    'login.title': 'Welcome back', 'login.hint': 'Sign in to reach your demo wallet.', 'login.submit': 'Secure sign in',
    'register.title': 'Create a SApay account', 'register.hint': 'Use a test email and a password of at least 12 characters.', 'register.submit': 'Create account',
    'password.show': 'Show password', 'password.hide': 'Hide password', 'password.placeholder': 'Password',
    'forgot.link': 'Forgot password?', 'forgot.title': 'Forgot your password?',
    'forgot.hint': 'Enter your email. If it is registered, we will send a link and a code to reset your password.',
    'forgot.submit': 'Send reset instructions', 'forgot.haveCode': 'I already have a code',
    'forgot.sent': 'If this email is registered, a message is on its way. Check your inbox and spam folder, then tap “I already have a code”.',
    'reset.title': 'Set a new password', 'reset.hint': 'Paste the code from the email, then choose a new password of at least 12 characters.',
    'reset.submit': 'Save password', 'reset.mismatch': 'The passwords do not match.', 'reset.missingCode': 'Paste the reset code from the email.',
    'reset.done': 'Your password was updated. Sign in with the new password.', 'reset.faceIdCleared': 'Saved Face ID sign-in was removed; turn it on again after signing in.',
    'back.login': 'Back to sign in', 'checking': 'Checking…', 'sending': 'Sending…',
    'faceid.button': '◉ Sign in with Face ID',
    'err.INVALID_EMAIL': 'Enter a valid email address.',
    'err.WEAK_PASSWORD': 'The password must be 12–128 characters.',
    'err.INVALID_CREDENTIALS': 'Incorrect email or password. If you forgot your password, tap “Forgot password?”.',
    'err.EMAIL_ALREADY_REGISTERED': 'An account with this email already exists; its data and wallets are unchanged. Sign in, or use “Forgot password?” to set a new password.',
    'err.RESET_TOKEN_INVALID': 'This reset code is invalid, expired or already used. Request a new one.',
    'err.SESSION_REVOKED': 'Your session expired or was revoked. Please sign in again.',
    'err.SESSION_REQUIRED': 'Your session expired. Please sign in again.',
    'err.INVALID_REFRESH_TOKEN': 'Your session expired. Please sign in again.',
    'err.RATE_LIMITED': 'Too many attempts in a short time. You can try again in {s} seconds.',
    'err.MAX_DEMO_AMOUNT': 'Amount exceeds the allowed limit for demo operations.',
    'err.MISSING_SOURCE_WALLET': 'Source wallet was not found.',
    'history.demoCredit': 'Demo balance credit',
    'history.selfTransfer': 'Transfer between your wallets',
    'history.incoming': 'Incoming transfer',
    'history.outgoing': 'Outgoing transfer',
    'rate.ready': 'You can try again now.', 'err.generic': 'The request could not be completed. Please try again.',
    'invalid.form': 'Check the email, the password and the field requirements.',
  },
};
let authLang = (() => { try { return localStorage.getItem('sapay_auth_lang') === 'en' ? 'en' : 'ar'; } catch { return 'ar'; } })();
function t(key, vars = {}) {
  const text = I18N[authLang][key] ?? I18N.ar[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (_, name) => String(vars[name] ?? ''));
}
function errorText(data, status, retryAfter) {
  if (status === 429) return t('err.RATE_LIMITED', { s: retryAfter });
  if (data && data.code && I18N.ar['err.' + data.code]) return t('err.' + data.code);
  return (data && typeof data.message === 'string' && data.message) || t('err.generic');
}
const money = (minor) => { try { return BigInt(minor || '0').toLocaleString('en-US'); } catch { return '0'; } };
const headers = () => ({ 'Content-Type': 'application/json', ...(state.token ? { Authorization: 'Bearer ' + state.token } : {}) });
// Capacitor iOS WebViews commonly use https://localhost, not capacitor://. Detect the native bridge explicitly.
const nativeRuntime = window.location.protocol === 'capacitor:' || window.Capacitor?.isNativePlatform?.() === true;
const configuredApiBase = String(window.SAPAY_CONFIG?.apiBaseUrl || '').trim().replace(/\/+$/, '');
function apiOrigin() {
  const base = nativeRuntime ? configuredApiBase : window.location.origin;
  if (!base) throw new Error('لم يتم إعداد عنوان خادم SApay لهذا الإصدار التجريبي.');
  let url;
  try { url = new URL(base); } catch { throw new Error('عنوان خادم SApay غير صالح.'); }
  if ((nativeRuntime || url.origin !== window.location.origin) && url.protocol !== 'https:') {
    throw new Error('يجب استخدام اتصال HTTPS آمن مع خادم SApay.');
  }
  return url.origin;
}
function sendServerLogout(accessToken, refreshToken) {
  if (!accessToken && !refreshToken) return;
  const reqHeaders = { 'Content-Type': 'application/json' };
  if (accessToken) reqHeaders.Authorization = 'Bearer ' + accessToken;
  fetch(apiOrigin() + '/api/auth/logout', {
    method: 'POST',
    headers: reqHeaders,
    body: JSON.stringify(refreshToken ? { refreshToken } : {}),
  }).catch(() => {});
}
async function executeRefresh(generation, usedRefreshToken) {
  try {
    const response = await fetch(apiOrigin() + '/api/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: usedRefreshToken }),
    });
    if (!response.ok) return false;
    const data = await response.json().catch(() => null);
    if (!data?.accessToken || !data?.refreshToken) return false;
    // Discard stale refresh results if the user logged out while rotation was in flight.
    if (generation !== sessionGeneration) {
      sendServerLogout(data.accessToken, data.refreshToken);
      return false;
    }
    saveSession(data);
    authChannel?.postMessage({
      type: 'rotated',
      fromRefreshToken: usedRefreshToken,
      accessToken: data.accessToken,
      refreshToken: data.refreshToken,
    });
    return true;
  } catch {
    return false;
  }
}
async function refreshSession(failedAccessToken) {
  if (!state.refreshToken) return false;
  const generation = sessionGeneration;
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        const run = async () => {
          if (generation !== sessionGeneration || !state.refreshToken) return false;
          // Another tab may have already rotated while waiting on the lock.
          if (failedAccessToken && state.token && state.token !== failedAccessToken) return true;
          return executeRefresh(generation, state.refreshToken);
        };
        if (navigator.locks?.request) {
          return await navigator.locks.request('sapay_refresh_lock', run);
        }
        return await run();
      } finally {
        refreshInFlight = null;
      }
    })();
  }
  return refreshInFlight;
}
async function api(path, options = {}, retried = false) {
  const origin = apiOrigin();
  const requestGeneration = sessionGeneration;
  const sentToken = state.token;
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
    const isAuthRoute = path.startsWith('/auth/');
    if (response.status === 401 && !isAuthRoute && !retried && requestGeneration === sessionGeneration && state.refreshToken) {
      const refreshed = await refreshSession(sentToken);
      if (refreshed && requestGeneration === sessionGeneration) return api(path, options, true);
    }
    if (response.status === 401 && !isAuthRoute && requestGeneration === sessionGeneration && state.token) {
      logout(false, true, true);
    }
    const retryAfter = response.status === 429
      ? Math.max(1, Math.min(3600, Number(data.retryAfterSeconds) || Number(response.headers.get('Retry-After')) || 60)) : 0;
    const error = new Error(errorText(data, response.status, retryAfter));
    error.code = data.code || ''; error.status = response.status; error.retryAfter = retryAfter;
    throw error;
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
      message('biometricMessage','تم تفعيل Face ID على هذا الجهاز.',true);
      $('faceIdLogin').hidden=false;
    }
  }catch{message('biometricMessage','تعذر تفعيل Face ID. يمكنك استخدام كلمة المرور.');}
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
    saveSession(result);
    await showDashboard();
  }catch(error){
    if(error.status===429)startCooldown('faceid',error.retryAfter);
    else message('biometricMessage',error.message||'تعذر استخدام Face ID. استخدم كلمة المرور.');
  }
  finally{if(!cooldownActive('faceid'))button.disabled=false;}
});
initializeFaceId();
function toast(text) { const el = $('toast'); el.textContent = text; el.classList.add('show'); setTimeout(() => el.classList.remove('show'), 2600); }
function setAuthMode(mode) {
  state.authMode = mode;
  $('loginTab').classList.toggle('active', mode === 'login');
  $('registerTab').classList.toggle('active', mode === 'register');
  $('authTitle').textContent = t(mode + '.title');
  $('authHint').textContent = t(mode + '.hint');
  if (!cooldownActive('auth')) $('authSubmit').textContent = t(mode + '.submit');
  $('forgotLink').hidden = mode !== 'login';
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
  button.textContent = visible ? t('password.hide') : t('password.show');
  button.setAttribute('aria-pressed', String(visible));
});
$('authForm').addEventListener('invalid', () => message('authMessage', t('invalid.form')), true);
function clearPasswordField() {
  const field = $('password');
  const button = $('togglePassword');
  if (field) { field.value = ''; field.type = 'password'; }
  if (button) { button.textContent = t('password.show'); button.setAttribute('aria-pressed', 'false'); }
}
$('authForm').addEventListener('submit', async (event) => {
  event.preventDefault(); const button = $('authSubmit');
  if (cooldownActive('auth')) return;
  const email = $('email').value.trim();
  const password = $('password').value;
  button.disabled = true; message('authMessage', t('checking'));
  try {
    const result = await api('/auth/' + (state.authMode === 'login' ? 'login' : 'register'), { method: 'POST', body: JSON.stringify({ email, password }) });
    saveSession(result);
    clearPasswordField();
    await showDashboard();
    if(state.authMode==='login') await enrollFaceId(email,password);
  } catch (error) { showAuthError('auth', error); }
  finally { if (!cooldownActive('auth')) button.disabled = false; }
});
function logout(show = true, notifyServer = true, broadcast = true) {
  const tokenToRevoke = state.token;
  const refreshToRevoke = state.refreshToken;
  if (notifyServer && (tokenToRevoke || refreshToRevoke)) {
    sendServerLogout(tokenToRevoke, refreshToRevoke);
  }
  if (broadcast && refreshToRevoke) {
    authChannel?.postMessage({ type: 'logout', refreshToken: refreshToRevoke });
  }
  clearSessionStorage();
  clearPasswordField();
  if ($('email')) $('email').value = '';
  $('appView').hidden = true; $('authView').hidden = false; $('logoutBtn').hidden = true;
  if (show) toast('تم تسجيل الخروج.');
}
$('logoutBtn').addEventListener('click', () => logout());
function maskEmail(value) {
  const email = typeof value === 'string' ? value.trim() : '';
  const separator = email.indexOf('@');
  if (separator <= 0 || separator === email.length - 1) return 'حسابك التجريبي';
  const local = email.slice(0, separator);
  const domain = email.slice(separator + 1);
  const visible = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
  return visible + '•••@' + domain;
}
async function showDashboard() {
  const displayEmail = maskEmail(state.user?.email);
  const accountEmail = $('accountEmail');
  if (accountEmail) accountEmail.textContent = displayEmail;
  $('authView').hidden = true; $('appView').hidden = false; $('logoutBtn').hidden = false;
  $('userEmail').textContent = displayEmail;
  await refreshData();
}
async function refreshData() {
  $('wallets').innerHTML = '<div class="panel loading">جارٍ تحديث المحافظ…</div>';
  try {
    state.wallets = await api('/demo/wallets');
    const detailed = await Promise.all(state.wallets.map(async wallet => {
      if (wallet.balanceMinor !== undefined && wallet.balanceMinor !== null) return wallet;
      try { return await api('/demo/wallets/' + encodeURIComponent(wallet.id)); }
      catch { return { ...wallet, balanceMinor: '0' }; }
    }));
    state.wallets = detailed;
    renderWallets();
    const totals = {};
    detailed.forEach(w => totals[w.currency] = (BigInt(totals[w.currency] || '0') + BigInt(w.balanceMinor || '0')).toString());
    $('totalBalance').innerHTML = Object.keys(totals).length ? Object.entries(totals).map(([currency, value]) => `<span class="total-currency" dir="ltr"><b>${money(value)}</b> <small>${escapeHtml(currency)}</small></span>`).join('<span class="total-separator">·</span>') : 'لا توجد محافظ بعد';
    await loadHistory();
  } catch (error) {
    $('wallets').innerHTML = '<div class="panel empty">' + escapeHtml(error.message) + '</div>';
    if (!state.token) logout(false);
  }
}
function renderWallets() {
  const root = $('wallets');
  if (!state.wallets.length) { root.innerHTML = '<div class="panel empty">لا توجد محافظ حتى الآن. أنشئ محفظتك الأولى للبدء.</div>'; return; }
  root.innerHTML = state.wallets.map(w => `<article class="wallet-card">
    <div class="wallet-head"><span class="currency-icon">${escapeHtml(w.currency.slice(0,2))}</span><span class="wallet-currency">${escapeHtml(w.currency)} · محفظة تجريبية</span></div>
    <div class="wallet-balance">${money(w.balanceMinor)} <small>${escapeHtml(w.currency)}</small></div>
    <div class="wallet-id">ID: ${escapeHtml(w.id)}</div>
    <div class="wallet-actions"><button class="outline-btn" data-credit="${escapeHtml(w.id)}">شحن تجريبي</button><button class="outline-btn" data-send="${escapeHtml(w.id)}">تحويل تجريبي</button></div>
  </article>`).join('');
  root.querySelectorAll('[data-credit]').forEach(btn => btn.addEventListener('click', () => openAction('credit', btn.dataset.credit)));
  root.querySelectorAll('[data-send]').forEach(btn => btn.addEventListener('click', () => openAction('transfer', btn.dataset.send)));
}
function escapeHtml(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
async function loadHistory() {
  try {
    const rows = await api('/ledger/journals'); const root = $('history');
    if (!rows.length) { root.innerHTML = '<p class="empty">لا توجد عمليات مسجلة حتى الآن.</p>'; return; }
    root.innerHTML = rows.slice(0, 20).map(row => {
      const postings = Array.isArray(row.postings) ? row.postings : [];
      const ownPostings = postings.some(p => typeof p.isMine === 'boolean')
        ? postings.filter(p => p.isMine)
        : postings;
      const isDemoCredit = row.type === 'DEMO_CREDIT';
      const hasDebit = ownPostings.some(p => p.side === 'DEBIT');
      const hasCredit = ownPostings.some(p => p.side === 'CREDIT');
      // Ledger convention: wallet DEBIT increases balance (incoming), wallet CREDIT decreases balance (outgoing).
      const isSelfTransfer = !isDemoCredit && hasDebit && hasCredit;
      const isIncoming = isDemoCredit || (!isSelfTransfer && hasDebit && !hasCredit);
      const posting = ownPostings.find(p => p.side === (isIncoming ? 'DEBIT' : 'CREDIT')) || ownPostings[0] || postings[0];
      const amount = posting?.amountMinor || '—'; const currency = posting?.currency || '';
      const date = row.createdAt ? new Date(row.createdAt).toLocaleString('ar') : '';
      const title = isDemoCredit ? t('history.demoCredit')
        : isSelfTransfer ? t('history.selfTransfer')
        : isIncoming ? t('history.incoming')
        : t('history.outgoing');
      const amountClass = isSelfTransfer ? '' : (isIncoming ? 'credit' : 'debit');
      const sign = isSelfTransfer ? '' : (isIncoming ? '+' : '-');
      return `<div class="history-item"><div><div class="history-title">${escapeHtml(title)}</div><div class="history-meta">${escapeHtml(date)} · ${escapeHtml(row.status || 'مكتمل')}</div></div><div class="history-amount ${amountClass}" dir="ltr">${sign}${money(amount)} ${escapeHtml(currency)}</div></div>`;
    }).join('');
  } catch (error) { $('history').innerHTML = '<p class="empty">' + escapeHtml(error.message) + '</p>'; }
}
const MAX_DEMO_AMOUNT = 9000000000000000000n;
const pendingAction = { transferFingerprint: '', transferKey: '', creditFingerprint: '', creditRef: '' };
function resetPendingAction() {
  pendingAction.transferFingerprint = '';
  pendingAction.transferKey = '';
  pendingAction.creditFingerprint = '';
  pendingAction.creditRef = '';
}
$('createWalletBtn').addEventListener('click', () => { message('walletMessage',''); $('walletDialog').showModal(); });
$('walletForm').addEventListener('submit', async (event) => {
  event.preventDefault(); const button = event.submitter; button.disabled = true;
  try { await api('/demo/wallets', { method:'POST', body:JSON.stringify({ currency:$('currency').value }) }); $('walletDialog').close(); toast('تم إنشاء المحفظة.'); await refreshData(); }
  catch (error) { message('walletMessage', error.message); }
  finally { button.disabled = false; }
});
function openAction(type, walletId) {
  resetPendingAction();
  $('actionForm').reset(); message('actionMessage',''); $('actionType').value = type;
  $('actionTitle').textContent = type === 'credit' ? 'شحن رصيد تجريبي' : 'تحويل تجريبي بين المحافظ';
  $('destinationWrap').hidden = type === 'credit'; $('creditWrap').hidden = type !== 'credit';
  $('actionHint').textContent = type === 'credit' ? 'هذا الشحن افتراضي لأغراض الاختبار فقط، ولا يمثل إيداعًا ماليًا.' : 'الصق معرّف محفظة المستلم كما يظهر في البطاقة، ويمكنك لصق السطر كاملًا بما فيه ID:. لا يمكن التحويل إلا إلى محفظة نشطة بنفس العملة.';
  $('sourceWallet').innerHTML = state.wallets.map(w => `<option value="${escapeHtml(w.id)}" ${w.id === walletId ? 'selected' : ''}>${escapeHtml(w.currency)} · ${money(w.balanceMinor)}</option>`).join('');
  $('actionDialog').showModal();
}
$('actionForm').addEventListener('submit', async (event) => {
  event.preventDefault(); const type = $('actionType').value; const walletId = $('sourceWallet').value; const amount = $('actionAmount').value.trim();
  if (!/^[1-9][0-9]*$/.test(amount)) { message('actionMessage','أدخل مبلغًا صحيحًا أكبر من صفر.'); return; }
  if (BigInt(amount) > MAX_DEMO_AMOUNT) { message('actionMessage', t('err.MAX_DEMO_AMOUNT')); return; }
  const button = $('actionSubmit'); button.disabled = true; message('actionMessage','جارٍ تنفيذ العملية التجريبية…');
  try {
    if (type === 'credit') {
      const customRef = $('creditReference').value.trim();
      const fingerprint = [walletId, amount, customRef].join('|');
      let reference = customRef;
      if (!reference) {
        if (pendingAction.creditFingerprint !== fingerprint || !pendingAction.creditRef) {
          pendingAction.creditFingerprint = fingerprint;
          pendingAction.creditRef = 'demo-' + crypto.randomUUID();
        }
        reference = pendingAction.creditRef;
      }
      await api('/demo/wallets/' + encodeURIComponent(walletId) + '/credit', { method:'POST', body:JSON.stringify({ amountMinor:amount, reference }) });
    } else {
      const destination = $('destinationWallet').value.trim().replace(/^ID\s*:\s*/i, '').trim();
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      if (!destination) throw new Error('أدخل معرّف محفظة المستلم.');
      if (!uuidPattern.test(destination)) throw new Error('معرّف المحفظة غير صحيح. الصق المعرّف كاملًا أو السطر الذي يبدأ بـ ID:.');
      const source = state.wallets.find(w => w.id === walletId);
      if (!source) throw new Error(t('err.MISSING_SOURCE_WALLET'));
      const fingerprint = [walletId, destination, amount, source.currency].join('|');
      if (pendingAction.transferFingerprint !== fingerprint || !pendingAction.transferKey) {
        pendingAction.transferFingerprint = fingerprint;
        pendingAction.transferKey = crypto.randomUUID();
      }
      await api('/transfers', { method:'POST', headers:{'Idempotency-Key':pendingAction.transferKey}, body:JSON.stringify({ fromWalletId:walletId, toWalletId:destination, amountMinor:amount, currency:source.currency }) });
    }
    resetPendingAction();
    $('actionDialog').close(); toast('تم تسجيل العملية في قاعدة البيانات التجريبية.'); await refreshData();
  } catch (error) { message('actionMessage', error.message); }
  finally { button.disabled = false; }
});
$('refreshBtn').addEventListener('click', refreshData);
if (state.token) {
  api('/demo/wallets').then(async () => { state.user = { email: 'حسابك' }; await showDashboard(); }).catch(() => logout(false));
}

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
  const definitions=[['home','⌂','الرئيسية'],['wallets','◈','محافظي'],['cards','▤','البطاقات'],['transfers','⇄','التحويل'],['services','▦','الخدمات'],['history','◷','العمليات'],['account','◎','حسابي'],['support','?','المساعدة'],['settings','⚙','الإعدادات']];
  definitions.forEach(([key,icon,label],i)=>{
    const button=document.createElement('button'); button.type='button'; button.className='nav-item'+(i===0?' active':'');
    button.dataset.page=key; button.innerHTML='<span>'+icon+'</span>'+label; nav.append(button);
  });
  notice?.after(nav);
  const makePage=(key)=>{const section=document.createElement('section');section.className='page-view'+(key==='home'?' active':'');section.dataset.view=key;return section;};
  const pages={}; definitions.forEach(([key])=>pages[key]=makePage(key));
  if(balance) pages.home.append(balance);
  const shortcuts=document.createElement('div');shortcuts.className='home-shortcuts';
  shortcuts.innerHTML='<button class="shortcut-card" data-go="wallets" type="button"><span>◈</span><b>إدارة المحافظ</b><small>الأرصدة والمحافظ</small></button><button class="shortcut-card" data-go="transfers" type="button"><span>⇄</span><b>تحويل تجريبي</b><small>بين محافظ SApay</small></button><button class="shortcut-card" data-go="services" type="button"><span>▦</span><b>الخدمات</b><small>الفواتير والخدمات السودانية</small></button>';
  shortcuts.innerHTML += '<button class="shortcut-card" data-go="cards" type="button"><span>▤</span><b>البطاقات الافتراضية</b><small>معاينة تجريبية فقط</small></button>';
  pages.home.append(shortcuts);
  if(footer) pages.home.append(footer);
  if(walletHeading) pages.wallets.append(walletHeading);
  if(wallets) pages.wallets.append(wallets);
  if(historyHeading) pages.history.append(historyHeading);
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
  const persistDemoCards=()=>{try{sessionStorage.setItem(demoCardKey,JSON.stringify(demoCardState));}catch{/* storage optional */}};
  const renderDemoCards=()=>{
    const cards=pages.cards.querySelectorAll('[data-demo-card]');
    cards.forEach(card=>{
      const key=card.dataset.demoCard;
      const frozen=demoCardState[key];
      card.querySelector('[data-card-status]').textContent=frozen?'مجمّدة في المعاينة':'غير مفعّلة · نموذج';
      card.querySelector('[data-card-toggle]').textContent=frozen?'إلغاء التجميد التجريبي':'تجميد تجريبي';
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
  pages.cards.innerHTML=intro('بطاقات SApay','إدارة البطاقات الافتراضية','نماذج تفاعلية لأغراض اختبار الواجهة فقط. لا توجد بطاقات صادرة أو أرقام بطاقات أو عمليات دفع أو ربط Visa/Mastercard أو Apple Pay.')+
    '<div class="virtual-card-grid" aria-label="نماذج البطاقات الافتراضية">'+
    '<article class="virtual-card-manager" data-demo-card="visa"><div class="virtual-payment-card"><div class="virtual-card-top"><strong>SApay</strong><span>VISA · نموذج</span></div><div class="virtual-card-chip" aria-hidden="true">▦</div><div class="virtual-card-number">•••• •••• •••• ••••</div><div class="virtual-card-bottom"><span>DEMO ONLY</span><span data-card-status>غير مفعّلة · نموذج</span></div></div><div class="demo-card-controls"><button type="button" class="subtle-btn demo-card-button" data-card-details="visa">تفاصيل البطاقة</button><button type="button" class="subtle-btn demo-card-button" data-card-toggle="visa">تجميد تجريبي</button></div></article>'+
    '<article class="virtual-card-manager" data-demo-card="mastercard"><div class="virtual-payment-card secondary"><div class="virtual-card-top"><strong>SApay</strong><span>Mastercard · نموذج</span></div><div class="virtual-card-chip" aria-hidden="true">▦</div><div class="virtual-card-number">•••• •••• •••• ••••</div><div class="virtual-card-bottom"><span>DEMO ONLY</span><span data-card-status>غير مفعّلة · نموذج</span></div></div><div class="demo-card-controls"><button type="button" class="subtle-btn demo-card-button" data-card-details="mastercard">تفاصيل البطاقة</button><button type="button" class="subtle-btn demo-card-button" data-card-toggle="mastercard">تجميد تجريبي</button></div></article>'+
    '</div><section class="panel demo-card-details" id="demoCardDetails" aria-live="polite"><h3>تفاصيل البطاقة</h3><p>اختر «تفاصيل البطاقة» لعرض نوع النموذج وحالته. لا توجد بيانات بطاقة حقيقية أو CVV أو تاريخ انتهاء.</p></section>'+
    '<section class="panel demo-card-history"><h3>سجل إجراءات البطاقات التجريبية</h3><div id="demoCardHistory" aria-live="polite"></div></section>'+
    '<p class="virtual-card-warning">التجميد وإلغاء التجميد يغيّران حالة المعاينة على هذا المتصفح فقط، ولا يؤثران على أي بطاقة أو رصيد. السجل يخص إجراءات الواجهة وليس معاملات مالية.</p>';
  pages.cards.addEventListener('click',e=>{
    const details=e.target.closest('[data-card-details]');
    if(details){
      const key=details.dataset.cardDetails;
      if(!Object.prototype.hasOwnProperty.call(cardNames,key))return;
      const target=pages.cards.querySelector('#demoCardDetails');
      target.replaceChildren();
      const title=document.createElement('h3');title.textContent='تفاصيل نموذج '+cardNames[key];
      const desc=document.createElement('p');desc.textContent='الحالة: '+(demoCardState[key]?'مجمّدة في المعاينة':'غير مفعّلة')+' · العملة: غير محددة · رقم البطاقة: غير متاح · CVV: غير متاح · تاريخ الانتهاء: غير متاح · الدفع: غير متاح.';
      target.append(title,desc);return;
    }
    const toggle=e.target.closest('[data-card-toggle]');
    if(!toggle)return;
    const key=toggle.dataset.cardToggle;
    if(!Object.prototype.hasOwnProperty.call(cardNames,key))return;
    demoCardState[key]=!demoCardState[key];
    demoCardState.events.unshift({card:key,action:demoCardState[key]?'freeze':'unfreeze',time:new Date().toLocaleString('ar')});
    demoCardState.events=demoCardState.events.slice(0,12);
    persistDemoCards();renderDemoCards();
    toast('تم تحديث حالة نموذج '+cardNames[key]+' داخل هذه الجلسة فقط.');
  });
  renderDemoCards();
  pages.transfers.innerHTML=intro('حركة الأموال','التحويل بين المحافظ','نفّذ تحويلًا تجريبيًا بين محفظتين داخل بيئة SApay فقط. يجب أن تكون العملة متطابقة.')+
    '<div class="action-feature panel"><div class="feature-symbol">⇄</div><div><h3>تحويل داخلي تجريبي</h3><p>اختر محفظة المصدر ثم أدخل معرّف محفظة المستلم والمبلغ.</p><button id="startTransferBtn" class="primary" type="button">بدء تحويل تجريبي</button></div></div>'+
    '<div class="notice">لا يدعم هذا النموذج التحويل إلى بنك أو محفظة خارجية، ولا ينفّذ أي حركة مالية حقيقية.</div>';
  pages.services.innerHTML=intro('منظومة خدمات السودان','الخدمات والمدفوعات','استعرض الجهات السودانية والخدمات المستهدفة. جميع خيارات السداد والربط معروضة للتعريف والتخطيط فقط، وليست متاحة للدفع الحقيقي.')+
    '<div class="service-grid">'+
    '<article class="service-card"><span>▤</span><h3>فواتير الاتصالات</h3><p>زين، سوداني، MTN، كنار</p><em>عرض الجهات</em></article>'+
    '<article class="service-card"><span>▧</span><h3>الخدمات الحكومية</h3><p>الجوازات، المرور، الأحوال المدنية وغيرها</p><em>قيد التطوير</em></article>'+
    '<article class="service-card"><span>▣</span><h3>رسوم الجامعات والكليات</h3><p>قائمة المؤسسات التعليمية السودانية</p><em>دليل تعريفي</em></article>'+
    '<article class="service-card"><span>⌂</span><h3>التحويل إلى البنوك</h3><p>تصور تكامل مصرفي مستقبلي</p><em>غير متاح تجريبيًا</em></article>'+
    '<article class="service-card"><span>◎</span><h3>التحويلات الدولية</h3><p>تصور خدمات عابرة للحدود</p><em>قيد التطوير</em></article>'+
    '<article class="service-card"><span>＋</span><h3>خدمات أخرى</h3><p>إضافات ضمن المنظومة</p><em>قيد التخطيط</em></article></div>'+
    '<div class="service-directory">'+
    '<section class="directory-panel"><div class="directory-heading"><span>01</span><div><h3>شركات الاتصالات السودانية</h3><p>الجهات المعروفة في قطاع الاتصالات</p></div></div><div class="directory-list">'+
    '<div class="directory-item"><b>زين السودان</b><small>Zain Sudan · اتصالات وإنترنت</small><em>استعراض فقط</em></div>'+
    '<div class="directory-item"><b>سوداني</b><small>Sudani · مجموعة سوداتل</small><em>استعراض فقط</em></div>'+
    '<div class="directory-item"><b>MTN السودان</b><small>MTN Sudan · اتصالات وإنترنت</small><em>استعراض فقط</em></div>'+
    '<div class="directory-item"><b>كنار</b><small>Canar Telecom · اتصالات وخدمات إنترنت</small><em>استعراض فقط</em></div>'+
    '</div></section>'+
    '<section class="directory-panel"><div class="directory-heading"><span>02</span><div><h3>الخدمات الحكومية</h3><p>تصنيف المعاملات الحكومية المقترحة</p></div></div><div class="directory-list">'+
    '<div class="directory-item"><b>الإدارة العامة للجوازات والهجرة</b><small>إصدار وتجديد الجوازات، والاستعلام عن المعاملات</small><em>غير متاح للدفع</em></div>'+
    '<div class="directory-item"><b>الإدارة العامة للمرور</b><small>رسوم وتجديد رخص القيادة، وترخيص المركبات والمخالفات</small><em>غير متاح للدفع</em></div>'+
    '<div class="directory-item"><b>السجل المدني والأحوال المدنية</b><small>شهادات الميلاد والوفاة والرقم الوطني</small><em>قيد الدراسة</em></div>'+
    '<div class="directory-item"><b>الخدمات الضريبية والزكوية</b><small>الاستعلام عن الرسوم والسداد الحكومي</small><em>قيد الدراسة</em></div>'+
    '<div class="directory-item"><b>الأراضي والتسجيلات</b><small>رسوم المعاملات والشهادات</small><em>قيد الدراسة</em></div>'+
    '<div class="directory-item"><b>المحليات والولايات</b><small>رسوم الخدمات والتصاديق المحلية</small><em>قيد الدراسة</em></div>'+
    '</div></section>'+
    '<section class="directory-panel"><div class="directory-heading"><span>03</span><div><h3>رسوم الجامعات والكليات</h3><p>ابحث عن المؤسسة التعليمية لعرضها ضمن دليل رسوم الطلاب</p></div></div>'+
    '<label class="directory-search-label" for="institutionSearch">ابحث باسم الجامعة أو الكلية</label><input id="institutionSearch" class="directory-search" type="search" placeholder="مثال: جامعة الخرطوم، جامعة السودان..." autocomplete="off">'+
    '<div class="institution-group"><h4>جامعات حكومية</h4><div id="publicInstitutions" class="institution-chips"></div></div>'+
    '<div class="institution-group"><h4>جامعات أهلية وخاصة وكليات</h4><div id="privateInstitutions" class="institution-chips"></div></div>'+
    '<p class="directory-footnote">الأسماء دليل أولي للتصنيف فقط. لم يتم ربط أي جامعة بنظام تحصيل الرسوم، ويجب اعتماد المؤسسات والبرامج والرسوم رسميًا قبل إتاحة الدفع.</p></section></div>';
  const publicInstitutions=['جامعة الخرطوم','جامعة السودان للعلوم والتكنولوجيا','جامعة النيلين','جامعة بحري','جامعة أم درمان الإسلامية','جامعة الجزيرة','جامعة وادي النيل','جامعة شندي','جامعة كسلا','جامعة القضارف','جامعة البحر الأحمر','جامعة دنقلا','جامعة سنار','جامعة النيل الأزرق','جامعة كردفان','جامعة الفاشر','جامعة زالنجي','جامعة نيالا','جامعة بخت الرضا','جامعة القرآن الكريم والعلوم الإسلامية','جامعة الإمام المهدي','جامعة غرب كردفان','جامعة الدلنج','جامعة شرق كردفان','جامعة الجنينة','جامعة الضعين','جامعة المناقل','جامعة مروي التكنولوجية','جامعة السودان المفتوحة'];
  const privateInstitutions=['جامعة الأحفاد للبنات','جامعة السودان العالمية','جامعة أم درمان الأهلية','جامعة العلوم والتقانة','جامعة العلوم الطبية والتكنولوجيا','جامعة المستقبل','جامعة المغتربين','جامعة ود مدني الأهلية','الجامعة الوطنية','جامعة المشرق','جامعة الرازي','الجامعة العربية المفتوحة','جامعة قاردن سيتي','جامعة ابن سينا','جامعة الشيخ عبدالله البدري','جامعة النيل','جامعة البيان','جامعة النصر','جامعة الشرق للعلوم والتكنولوجيا','جامعة بورتسودان الأهلية','كلية شرق النيل','كلية المدار','كلية السودان الجامعية للبنات','أكاديمية السودان للعلوم المصرفية والمالية','كلية كمبوني للعلوم والتكنولوجيا','كلية الإمام الهادي','كلية غرب النيل','كلية بحري الأهلية','كلية أم درمان للعلوم والتكنولوجيا','كلية اليرموك','كلية الكاملين للعلوم والتقانة','كلية النور للعلوم والتكنولوجيا','كلية ستارز للعلوم الطبية والتقنية','كلية الحكمة للعلوم والتكنولوجيا','كلية النهضة','كلية الصفوة','كلية السلامة للعلوم والتكنولوجيا','كلية الريادة','كلية الأفق للعلوم والتكنولوجيا','كلية مكة التقنية لطب العيون','كلية نبتة','كلية الجزيرة للعلوم الطبية والتكنولوجيا','كلية الفجر للعلوم والتكنولوجيا','كلية فكتوريا للعلوم والتكنولوجيا','كلية القضارف للعلوم والتكنولوجيا','كلية المعرفة للعلوم والتكنولوجيا','كلية رويال للعلوم والتكنولوجيا','كلية شمال كردفان','كلية دار العلوم والتكنولوجيا','كلية المدائن للعلوم الطبية والتكنولوجيا'];
  const renderInstitutions=(items,root)=>{root.innerHTML=items.map(name=>'<button type="button" class="institution-chip" data-institution="'+escapeHtml(name)+'">'+escapeHtml(name)+'</button>').join('');};
  const publicRoot=pages.services.querySelector('#publicInstitutions');
  const privateRoot=pages.services.querySelector('#privateInstitutions');
  const institutionSearch=pages.services.querySelector('#institutionSearch');
  renderInstitutions(publicInstitutions,publicRoot);renderInstitutions(privateInstitutions,privateRoot);
  institutionSearch.addEventListener('input',()=>{const q=institutionSearch.value.trim();renderInstitutions(publicInstitutions.filter(n=>n.includes(q)),publicRoot);renderInstitutions(privateInstitutions.filter(n=>n.includes(q)),privateRoot);});
  pages.services.addEventListener('click',e=>{const item=e.target.closest('[data-institution]');if(item)toast('تم اختيار '+item.dataset.institution+' — عرض الرسوم والدفع غير متاحين في النسخة التجريبية.');});
  pages.account.innerHTML=intro('الإعدادات والملف الشخصي','حسابي','معلومات حسابك وروابط السياسات وقنوات المساعدة.')+
    '<div class="account-card panel"><span class="account-icon">◎</span><div><small>البريد الإلكتروني المسجل</small><strong id="accountEmail">—</strong><small>نوع البيئة</small><strong>نسخة تجريبية فقط</strong></div></div>'+
    '<div class="account-links"><a href="/privacy.html">سياسة الخصوصية <span>←</span></a><a href="/support.html">الدعم والمساعدة <span>←</span></a><button id="accountLogout" type="button">تسجيل الخروج <span>←</span></button></div>'+
    '<div class="notice">لا تشارك كلمة المرور أو رموز الدخول. لا تستخدم بيانات مصرفية حقيقية داخل النسخة التجريبية.</div>';
  pages.support.innerHTML=intro('مركز المساعدة','كيف نساعدك؟','إرشادات استخدام النسخة التجريبية ومعلومات الدعم.')+
    '<div class="faq-list">'+
    '<details class="faq-item"><summary>هل يمكنني إرسال أموال حقيقية؟</summary><p>لا. SApay في هذه المرحلة نموذج تجريبي فقط، وجميع الأرصدة والتحويلات افتراضية.</p></details>'+
    '<details class="faq-item"><summary>كيف أنشئ محفظة؟</summary><p>افتح صفحة محافظي، ثم اضغط إنشاء محفظة واختر العملة المتاحة.</p></details>'+
    '<details class="faq-item"><summary>كيف أحوّل إلى مستخدم آخر؟</summary><p>من صفحة التحويل التجريبي، اختر محفظة المصدر وأدخل معرّف محفظة المستلم الصحيح والمبلغ. يجب أن تتطابق العملة.</p></details>'+
    '<details class="faq-item"><summary>هل التحويل إلى البنوك أو شركات الاتصالات متاح؟</summary><p>لا. تظهر هذه الخدمات ضمن خارطة الطريق فقط، ولا توجد تكاملات مصرفية أو حكومية فعالة.</p></details>'+
    '<div class="support-contact panel"><h3>تحتاج إلى مساعدة إضافية؟</h3><p>راجع صفحة الدعم لمعرفة حالة قنوات التواصل الرسمية.</p><a class="primary support-link" href="/support.html">فتح صفحة الدعم</a></div></div>';
  pages.settings.innerHTML=intro('تفضيلات الحساب','الإعدادات','إعدادات النسخة التجريبية والخصوصية.')+
    '<div class="settings-list">'+
    '<div class="setting-row"><div><b>اللغة</b><small>لغة واجهة التطبيق الحالية</small></div><strong>العربية</strong></div>'+
    '<div class="setting-row"><div><b>اتجاه العرض</b><small>واجهة من اليمين إلى اليسار</small></div><strong>RTL</strong></div>'+
    '<div class="setting-row"><div><b>بيئة التشغيل</b><small>لا توجد أموال حقيقية أو ربط مصرفي</small></div><strong>Demo</strong></div>'+
    '<a class="setting-row" href="/privacy.html"><div><b>سياسة الخصوصية</b><small>معلومات الخصوصية والبيانات</small></div><span>←</span></a>'+
    '<a class="setting-row" href="/support.html"><div><b>الدعم والمساعدة</b><small>قنوات التواصل وحالة الدعم</small></div><span>←</span></a>'+
    '</div><div class="notice">لا تغيّر هذه الإعدادات طريقة معالجة البيانات أو صلاحيات الحساب. لا تدخل معلومات مالية أو شخصية حساسة في النسخة التجريبية.</div>';
  definitions.forEach(([key])=>root.append(pages[key]));
  const go=(key)=>{
    definitions.forEach(([name])=>{pages[name].classList.toggle('active',name===key);nav.querySelector('[data-page="'+name+'"]').classList.toggle('active',name===key);});
    if(key==='history') loadHistory();
    if(key==='account') $('accountEmail').textContent=maskEmail(state.user?.email);
    window.scrollTo({top:0,behavior:'smooth'});
  };
  nav.addEventListener('click',e=>{const button=e.target.closest('[data-page]');if(button)go(button.dataset.page);});
  shortcuts.addEventListener('click',e=>{const button=e.target.closest('[data-go]');if(button)go(button.dataset.go);});
  $('startTransferBtn').addEventListener('click',()=>{
    if(!state.wallets.length){toast('أنشئ محفظة أولًا للبدء.');go('wallets');return;}
    openAction('transfer',state.wallets[0].id);
  });
  $('accountLogout').addEventListener('click',()=>logout());
})();

// ---- Rate-limit countdown (HTTP 429): disables the form's button until the wait is over ----
const COOLDOWN_TARGETS = {
  auth: { button: 'authSubmit', message: 'authMessage' },
  faceid: { button: 'faceIdLogin', message: 'biometricMessage' },
  forgot: { button: 'forgotSubmit', message: 'forgotMessage' },
  reset: { button: 'resetSubmit', message: 'resetMessage' },
};
const cooldowns = {};
function cooldownActive(key) { return Boolean(cooldowns[key] && cooldowns[key].until > Date.now()); }
function startCooldown(key, seconds) {
  const target = COOLDOWN_TARGETS[key];
  clearInterval(cooldowns[key]?.timer);
  const until = Date.now() + Math.max(1, seconds) * 1000;
  const tick = () => {
    const left = Math.ceil((until - Date.now()) / 1000);
    const el = $(target.message);
    if (left > 0) {
      $(target.button).disabled = true;
      el.textContent = t('err.RATE_LIMITED', { s: left }); el.classList.remove('success'); el.classList.add('waiting');
      return;
    }
    clearInterval(cooldowns[key].timer); cooldowns[key] = null;
    $(target.button).disabled = false;
    el.classList.remove('waiting'); message(target.message, t('rate.ready'), true);
  };
  cooldowns[key] = { until, timer: setInterval(tick, 1000) };
  tick();
}
function showAuthError(key, error) {
  if (error && error.status === 429) { startCooldown(key, error.retryAfter || 60); return; }
  message(COOLDOWN_TARGETS[key].message, (error && error.message) || t('err.generic'));
}

// ---- Views: sign in / register, forgot password, set new password ----
function showAuthView(view) {
  $('authForm').hidden = view !== 'auth';
  $('forgotForm').hidden = view !== 'forgot';
  $('resetForm').hidden = view !== 'reset';
  document.querySelector('.auth-panel .tabs').hidden = view !== 'auth';
  const focus = { auth: 'email', forgot: 'forgotEmail', reset: 'resetCode' }[view];
  if (focus) $(focus).focus({ preventScroll: true });
}
$('forgotLink').addEventListener('click', () => {
  $('forgotEmail').value = $('email').value.trim(); message('forgotMessage', ''); showAuthView('forgot');
});
$('haveCodeLink').addEventListener('click', () => { message('resetMessage', ''); showAuthView('reset'); });
document.querySelectorAll('[data-back-to-login]').forEach((button) => button.addEventListener('click', () => {
  setAuthMode('login'); showAuthView('auth');
}));

$('forgotForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (cooldownActive('forgot')) return;
  const email = $('forgotEmail').value.trim();
  if (!$('forgotEmail').checkValidity() || !email) { message('forgotMessage', t('err.INVALID_EMAIL')); return; }
  const button = $('forgotSubmit'); button.disabled = true; message('forgotMessage', t('sending'));
  try {
    await api('/auth/password-reset/request', { method: 'POST', body: JSON.stringify({ email }) });
    // Same text whether or not the email is registered.
    message('forgotMessage', t('forgot.sent'), true);
  } catch (error) { showAuthError('forgot', error); }
  finally { if (!cooldownActive('forgot')) button.disabled = false; }
});

$('resetForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (cooldownActive('reset')) return;
  const token = $('resetCode').value.trim();
  const password = $('resetPassword').value;
  if (!token) { message('resetMessage', t('reset.missingCode')); return; }
  if (password.length < 12 || password.length > 128) { message('resetMessage', t('err.WEAK_PASSWORD')); return; }
  if (password !== $('resetPasswordConfirm').value) { message('resetMessage', t('reset.mismatch')); return; }
  const button = $('resetSubmit'); button.disabled = true; message('resetMessage', t('checking'));
  try {
    await api('/auth/password-reset/confirm', { method: 'POST', body: JSON.stringify({ token, password }) });
    $('resetForm').reset();
    // A saved Face ID login would still hold the old password; remove it.
    let faceIdNote = '';
    try {
      if (window.SApayBiometric?.isNative && await window.SApayBiometric.hasCredentials(biometricServer)) {
        await window.SApayBiometric.clearCredentials(biometricServer);
        $('faceIdLogin').hidden = true;
        faceIdNote = ' ' + t('reset.faceIdCleared');
      }
    } catch { /* best effort */ }
    setAuthMode('login'); showAuthView('auth');
    $('password').value = '';
    message('authMessage', t('reset.done') + faceIdNote, true);
  } catch (error) { showAuthError('reset', error); }
  finally { if (!cooldownActive('reset')) button.disabled = false; }
});

// ---- Language toggle for the sign-in screens ----
function applyAuthLanguage() {
  const panel = document.querySelector('.auth-panel');
  panel.setAttribute('lang', authLang);
  panel.setAttribute('dir', authLang === 'en' ? 'ltr' : 'rtl');
  panel.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  const toggle = $('authLangToggle');
  toggle.textContent = authLang === 'en' ? 'العربية' : 'English';
  toggle.setAttribute('lang', authLang === 'en' ? 'ar' : 'en');
  $('password').placeholder = t('password.placeholder');
  $('togglePassword').textContent = $('password').type === 'text' ? t('password.hide') : t('password.show');
  setAuthMode(state.authMode);
}
$('authLangToggle').addEventListener('click', () => {
  authLang = authLang === 'en' ? 'ar' : 'en';
  try { localStorage.setItem('sapay_auth_lang', authLang); } catch { /* storage may be unavailable */ }
  applyAuthLanguage();
});
applyAuthLanguage();

// ---- Reset link from the email: https://…/#reset=<code> ----
(() => {
  const match = /^#reset=([A-Za-z0-9_-]{20,64})$/.exec(window.location.hash || '');
  if (!match) return;
  $('resetCode').value = match[1];
  // Remove the code from the address bar and history.
  try { history.replaceState(null, '', window.location.pathname + window.location.search); } catch { /* ignore */ }
  if (!state.token) showAuthView('reset');
})();
