import { JSDOM } from 'jsdom';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as assert from 'node:assert/strict';
const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
test('restores approved presentation while keeping demo auth, cards and navigation functional',async()=>{
const loc=path.join(__dirname,'..','public');
const html=fs.readFileSync(path.join(loc,'index.html'),'utf8');
const dom=new JSDOM(html,{url:'https://sapay.test/',runScripts:'outside-only',pretendToBeVisual:true});
const w=dom.window as any, d=w.document, $=(id:string)=>d.getElementById(id);
const calls:Array<[string,string]>=[];
w.scrollTo=()=>{};
w.fetch=async(url:string,opt:{method?:string}={})=>{
 const u=new URL(url), m=opt.method||'GET';calls.push([m,u.pathname]);
 let data:unknown=[];
 if(u.pathname==='/api/auth/login') data={accessToken:'fixture-token',user:{email:'test@example.invalid'}};
 else if(u.pathname==='/api/demo/wallets') data=[];
 else if(u.pathname.includes('/api/')) data=[];
 else throw Error('Unexpected external request');
 return {ok:true,status:200,json:async()=>data};
};
 try{
  w.eval(fs.readFileSync(path.join(loc,'handoff-locale.js'),'utf8'));
  w.eval(fs.readFileSync(path.join(loc,'app.js'),'utf8'));
  assert.ok($('startAuth'),'reference welcome CTA is missing');
  assert.equal($('authPanel').hidden,true);
  assert.equal($('authView').dataset.entry,'welcome');
  $('startAuth').click();
  assert.equal($('authPanel').hidden,false);
  assert.equal(d.activeElement.id,'email');
  assert.equal($('startAuth').hidden,false); // hidden via its containing region
  assert.equal($('loginStart').hidden,true);
  $('forgotPasswordButton').click();assert.equal($('forgotPasswordForm').hidden,false);
  $('forgotPasswordBack').click();assert.equal($('authForm').hidden,false);
  $('backToWelcome').click();assert.equal($('authPanel').hidden,true);
  assert.equal($('password').value,'');
  $('startAuth').click();
  $('email').value='test@example.invalid';$('password').value='fixture-password';
  $('authForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
  await sleep(100);
  assert.equal($('appView').hidden,false);
  assert.equal($('authView').hidden,true);
  assert.equal(d.documentElement.dataset.sapayDashboard,'home');
  assert.equal($('totalBalance').classList.contains('sa-balance-empty'),true);
  assert.equal($('homeWalletStart').hidden,false);
  $('homeWalletStart').click();
  assert.equal(d.querySelector('[data-view=wallets]').classList.contains('active'),true);
  assert.equal(d.documentElement.dataset.sapayDashboard,'wallets');
  d.querySelector('nav.app-nav [data-page=home]').click();
  assert.equal(d.documentElement.dataset.sapayDashboard,'home');
  d.querySelector('nav.app-nav [data-page=cards]').click();
  assert.equal(d.querySelector('[data-view=cards]').classList.contains('active'),true);
  assert.equal(d.querySelectorAll('.sa-payment-face').length,2);
  assert.equal(d.querySelector('[data-demo-card=visa] .sa-card-design-visa').textContent,'VISA');
  assert.equal(d.querySelector('[data-demo-card=mastercard] .sa-card-design-master')!==null,true);
  const visa=d.querySelector('[data-demo-card=visa]');
  assert.equal(visa.querySelector('.sa-card-design-holder').textContent,'AHMED MOHAMED');
  const designButtons=[...d.querySelectorAll('[data-demo-card-design]')] as HTMLButtonElement[];
  assert.equal(designButtons.length,5);
  for(const button of designButtons){
    button.click();
    assert.equal(visa.querySelector('.sa-card-design').dataset.cardDesign,button.dataset.demoCardDesign);
    assert.equal(button.getAttribute('aria-pressed'),'true');
    assert.equal(visa.querySelector('.sa-card-design-mask').textContent,'•••• •••• •••• 4587');
  }
  assert.equal(JSON.parse(w.sessionStorage.getItem('sapay_demo_card_ui_v1')).designs.visa,'silver');

  visa.querySelector('[data-card-details]').click();
  const numberButton=d.querySelector('[data-demo-card-reveal=number]');
  const securityButton=d.querySelector('[data-demo-card-reveal=security]');
  const numberValue=d.querySelector('[data-demo-card-value=number]');
  const securityValue=d.querySelector('[data-demo-card-value=security]');
  assert.equal(numberButton.disabled,false);assert.equal(securityButton.disabled,false);
  assert.equal(numberValue.textContent,'•••• •••• •••• 4587');
  assert.equal($('demoCardHolder').textContent,'AHMED MOHAMED');
  assert.equal($('demoCardExpiry').textContent,'12/29');
  numberButton.click();
  assert.equal(numberValue.textContent,'0000 0000 0000 4587');
  assert.equal(visa.querySelector('.sa-card-design-mask').textContent,'0000 0000 0000 4587');
  assert.equal(numberButton.getAttribute('aria-pressed'),'true');
  securityButton.click();assert.equal(securityValue.textContent,'000');
  securityButton.click();assert.equal(securityValue.textContent,'•••');
  numberButton.click();assert.equal(numberValue.textContent,'•••• •••• •••• 4587');
  visa.querySelector('[data-card-toggle]').click();
  assert.equal(visa.querySelector('[data-card-toggle]').getAttribute('aria-pressed'),'true');
  numberButton.click();
  const picker=$('previewCardModel');picker.value='mastercard';picker.dispatchEvent(new w.Event('change',{bubbles:true}));
  assert.equal(d.querySelector('[data-demo-card=mastercard]').hidden,false);
  assert.equal(visa.hidden,true);
  assert.equal(d.querySelector('[data-demo-card=mastercard] .sa-card-design').dataset.cardDesign,'onyx');
  d.querySelector('[data-demo-card-design=emerald]').click();
  assert.equal(d.querySelector('[data-demo-card=mastercard] .sa-card-design').dataset.cardDesign,'emerald');
  assert.equal(visa.querySelector('.sa-card-design').dataset.cardDesign,'silver');

  assert.equal(numberValue.textContent,'•••• •••• •••• 7788');
  assert.equal(numberButton.getAttribute('aria-pressed'),'false');
  assert.equal($('demoCardExpiry').textContent,'09/29');
  assert.equal(visa.querySelector('.sa-card-design-mask').textContent,'•••• •••• •••• 4587');
  numberButton.click();assert.equal(numberValue.textContent,'0000 0000 0000 7788');
  d.querySelector('[data-demo-card=mastercard] [data-card-details]').click();
  assert.equal($('demoCardDetails').hidden,true);
  assert.equal(d.querySelector('[data-demo-card=mastercard] .sa-card-design-mask').textContent,'•••• •••• •••• 7788');
  // Actual app route callbacks, with no external network.
  const home=d.querySelector('nav.app-nav [data-page=home]');home.click();
  const quick=d.querySelector('[data-view=home] [data-go=services]');
  if(quick) quick.click(); else d.querySelector('nav.app-nav [data-page=account]').click();
  const services=d.querySelector('[data-view=services]');
  const inst=d.querySelector('[data-institution="جامعة الجزيرة"]');
  assert.equal(inst.querySelector('img').getAttribute('src'),'/icons/providers/gezira.png');
  assert.ok(fs.existsSync(path.join(loc,'icons/providers/gezira.png')));
  assert.equal(d.querySelector('[data-govt="customs"] img').getAttribute('src'),'/icons/providers/customs.png');
  assert.ok(d.querySelector('[data-view=home] .cyan-card-art'));
  const homeLogo=d.querySelector('[data-view=home] .sa-logo--home img');
  assert.equal(homeLogo?.getAttribute('src'),'/icons/sapay-compact.png');
  assert.ok(fs.existsSync(path.join(loc,'icons/sapay-compact.png')));
  assert.equal($('authView').querySelector('.sa-logo--login img')?.getAttribute('src'),'/icons/sapay-handoff-circular.jpg');
  assert.equal(d.querySelector('[data-view=cards] .sa-card-design-brand img')?.getAttribute('src'),'/icons/sapay-compact.png');
  assert.equal(homeLogo?.getAttribute('alt'),'');
  assert.equal(d.querySelector('[data-view=home] .cyan-home-title h1')?.textContent,'SApay');
  assert.ok($('cyanPlot'));
  assert.ok(d.querySelector('[data-view=home] .sa-home-balance'));
  assert.equal(new Set([...d.querySelectorAll('[data-handoff-screen]')].map((e:any)=>e.dataset.handoffScreen)).size,20);
  d.querySelector('nav.app-nav [data-page=account]').click();
  assert.equal(d.querySelectorAll('[data-view=account] .sa-account-section').length,4);
  for (const route of ['customer-card','digital-id','profile-stats','statistics','market','offers','merchant-profile']) assert.ok(d.querySelector('[data-view=account] [data-go='+route+']'));
  assert.ok(d.querySelector('[data-view=account] [data-go=merchant-sale]'));
  d.querySelector('[data-view=account] [data-go=settings]').click();
  assert.ok(d.querySelector('[data-view=settings] .sa-spec-settings'));
  d.querySelector('[data-view=settings] [data-go=support]').click();
  assert.ok(d.querySelector('[data-view=support] .sa-support-faq'));
  assert.equal(d.querySelector('[data-view=support] .support-link').getAttribute('href'),'/support.html');
  d.querySelector('nav.app-nav [data-page=account]').click();
  d.querySelector('[data-view=account] [data-go=customer-card]').click();
  assert.ok(d.querySelector('[data-view=customer-card] .sa-customer-pass'));
  d.querySelector('[data-view=customer-card] [data-go=digital-id]').click();
  assert.ok(d.querySelector('[data-view=digital-id] .sa-id-visual'));
  $('logoutBtn').click();await sleep(50);
  assert.equal($('authView').hidden,false);assert.equal($('authPanel').hidden,true);
  assert.equal(d.documentElement.hasAttribute('data-sapay-dashboard'),false);
  assert.equal($('homeWalletStart').hidden,true);
  assert.equal(calls.filter(([m,p])=>m==='POST'&&p==='/api/auth/login').length,1);
  assert.equal(calls.filter(([m,p])=>m==='POST'&&p!=='/api/auth/login').length,0);
  console.log('PASS: Welcome, sign-in fixture, recovery navigation, Visa/Mastercard visuals and demo lock, logout; no payments.');
 } finally {w.close()}
}, 15000);

test('a funded demo wallet keeps its real balance; the empty-wallet link disappears',async()=>{
 const dom=new JSDOM(fs.readFileSync(path.join(__dirname,'..','public','index.html'),'utf8'),{url:'https://sapay.test/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window as any,d=w.document,$=(id:string)=>d.getElementById(id);
 const wallet='00000000-0000-4000-8000-000000000001';
 const writes:string[]=[];
 const loc=path.join(__dirname,'..','public');
 w.scrollTo=()=>{};
 w.fetch=async(input:string,opt:any={})=>{
  const p=new URL(input).pathname;
  if(opt.method==='POST')writes.push(p);
  const response=p==='/api/auth/login'?{accessToken:'fixture',user:{email:'fixture@example.invalid'}}:
    p==='/api/demo/wallets'?[{id:wallet}]:
    p==='/api/demo/wallets/'+wallet?{id:wallet,currency:'SDG',balanceMinor:'3584250',status:'ACTIVE'}:[];
  return {ok:true,status:200,json:async()=>response};
 };
 try {
  w.eval(fs.readFileSync(path.join(loc,'handoff-locale.js'),'utf8'));
  w.eval(fs.readFileSync(path.join(loc,'app.js'),'utf8'));
  $('startAuth').click();$('email').value='fixture@example.invalid';$('password').value='fixture-password';
  $('authForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
  await sleep(100);
  assert.match($('totalBalance').textContent,/3,584,250/);
  assert.match($('totalBalance').textContent,/SDG/);
  assert.equal($('homeWalletStart').hidden,true);
  assert.equal($('totalBalance').classList.contains('sa-balance-empty'),false);
  assert.deepEqual(writes,['/api/auth/login']);
 }finally{w.close()}
},15000);

test('registration then logout returns to a clean login form',async()=>{
 const loc=path.join(__dirname,'..','public');
 const dom=new JSDOM(fs.readFileSync(path.join(loc,'index.html'),'utf8'),{url:'https://sapay.test/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window as any,d=w.document,$=(id:string)=>d.getElementById(id);
 const posts:string[]=[];
 w.scrollTo=()=>{};
 w.fetch=async(input:string,opt:any={})=>{
  const p=new URL(input).pathname;
  if(opt.method==='POST')posts.push(p);
  return {ok:true,status:200,json:async()=>p==='/api/auth/register'?{accessToken:'register-fixture',user:{email:'fixture@example.invalid'}}:[]};
 };
 try{
  w.eval(fs.readFileSync(path.join(loc,'handoff-locale.js'),'utf8'));
  w.eval(fs.readFileSync(path.join(loc,'app.js'),'utf8'));
  $('startAuth').click();$('registerTab').click();
  $('email').value='fixture@example.invalid';$('password').value='fixture-password';
  $('authForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
  await sleep(100);
  assert.equal($('appView').hidden,false);
  $('logoutBtn').click();
  $('startAuth').click();
  assert.equal($('authTitle').textContent,'مرحبًا بعودتك');
  assert.equal($('authMessage').textContent,'');
  assert.equal($('password').value,'');
  assert.deepEqual(posts,['/api/auth/register']);
 }finally{w.close();}
},15000);
