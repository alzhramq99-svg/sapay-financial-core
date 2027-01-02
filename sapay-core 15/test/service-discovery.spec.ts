import { JSDOM, VirtualConsole } from 'jsdom';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const read=(f:string)=>readFileSync(join(__dirname,'..','public',f),'utf8');
const wait=async(f:()=>boolean)=>{for(let i=0;i<100;i++){if(f())return;await new Promise(r=>setTimeout(r,10));}throw Error('UI did not load');};
const A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
test.each(['ar','en'])('all three service entrances are visible and preserve demo-only boundaries (%s)', async lang=>{
 const errors:Error[]=[]; const vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e));
 const dom=new JSDOM(read('index.html'),{url:'https://fixture.invalid',runScripts:'outside-only',virtualConsole:vc});
 const w=dom.window,d=w.document,$=(id:string)=>d.getElementById(id)!;let posts=0;
 try{
  w.scrollTo=()=>{};w.localStorage.setItem('sapay_ui_locale',lang);
  w.fetch=async(url,opt)=>{const p=new URL(String(url)).pathname;const response=(x:unknown)=>new Response(JSON.stringify(x),{status:200});
   if(p==='/api/auth/login')return response({accessToken:'test',user:{email:'fixture@example.invalid'}});
   if(opt?.method==='POST')posts++;
   if(p==='/api/demo/wallets')return response([{id:A}]);
   if(p==='/api/demo/wallets/'+A)return response({id:A,currency:'SDG',status:'ACTIVE',balanceMinor:'1000'});
   if(p==='/api/ledger/journals')return response([]);throw Error('Unexpected '+p);
  };
  w.eval(read('handoff-locale.js'));w.eval(read('app.js'));
  ($('email') as HTMLInputElement).value='test@example.invalid';($('password') as HTMLInputElement).value='fixture-pass';
  $('authForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
  await wait(()=>$('totalBalance').textContent!.includes('1,000'));
  const click=(selector:string)=>{const el=d.querySelector<HTMLButtonElement>(selector);expect(el).not.toBeNull();el!.click();};
  const active=(key:string)=>expect($('appView').dataset.currentPage).toBe(key);
  const home=()=>click('.app-nav [data-page="home"]');
  click('[data-view="home"] [data-home-service="education"]');active('bill-detail');
  const directory=d.querySelector<HTMLDetailsElement>('[data-view="bill-detail"] .sa-ref-directory')!;
  expect(directory.open).toBe(true);expect(directory.hidden).toBe(false);
  expect(d.querySelectorAll('#publicInstitutions button')).toHaveLength(29);expect(d.querySelectorAll('#privateInstitutions button')).toHaveLength(50);
  click('#publicInstitutions [data-institution="جامعة الجزيرة"]');expect(($('simProvider') as HTMLSelectElement).value).toBe('جامعة الجزيرة');
  // Unsupported institutions must respond with a persistent local preview, not blank the selector.
  click('#publicInstitutions [data-institution="جامعة البحر الأحمر"]');
  expect(($('simProvider') as HTMLSelectElement).value).toBe('جامعة البحر الأحمر');
  expect(($('simWallet') as HTMLSelectElement).disabled).toBe(true);
  expect($('simSelectionStatus').hidden).toBe(false);
  await wait(()=>(lang==='ar'?/^دون خصم$/:/^No debit$/).test($('simSelectionStatus').textContent||''));
  expect($('simNotice').hidden).toBe(true);expect($('simSelectionStatus').textContent).not.toContain('يمكنك تجربة مبلغ');
  const localizedAmount=$('simAmount') as HTMLInputElement;
  localizedAmount.value=lang==='ar'?'١٢٥':'۱۲۵';
  localizedAmount.dispatchEvent(new w.Event('input',{bubbles:true}));
  expect(localizedAmount.checkValidity()).toBe(true);
  expect(localizedAmount.value).toBe('125');
  click('#serviceSimulation button[type="submit"]');
  expect($('simReview').textContent).toContain('125');
  click('#simReview button.primary');
  expect($('simReview').textContent).toMatch(/DEMO-PREVIEW-/);
  expect(posts).toBe(0);expect($('totalBalance').textContent).toContain('1,000');
  for(const button of d.querySelectorAll<HTMLButtonElement>('[data-view=bill-detail] [data-institution]')){
    button.click();
    const name=button.dataset.institution!;
    expect(($('simProvider') as HTMLSelectElement).value).toBe(name);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    const ledger=['جامعة الجزيرة','جامعة الخرطوم','جامعة السودان للعلوم والتكنولوجيا'].includes(name);
    expect(($('simWallet') as HTMLSelectElement).disabled).toBe(!ledger);
  }

  click('#publicInstitutions [data-institution="جامعة الجزيرة"]');
  expect(($('simProvider') as HTMLSelectElement).value).toBe('جامعة الجزيرة');
  expect(($('simWallet') as HTMLSelectElement).disabled).toBe(false);
  expect($('simReview').textContent).toBe('');

  home();click('[data-view="home"] [data-go="government"]');active('government');
  expect(d.querySelectorAll('[data-view="government"] [data-govt]')).toHaveLength(9);
  click('[data-view="government"] [data-govt="passports"]');active('government-detail');
  expect(($('simProvider') as HTMLSelectElement).value).toBe('الجوازات');
  expect(d.querySelector<HTMLDetailsElement>('[data-view="government-detail"] details')!.open).toBe(true);
  const govtDirectory=d.querySelector('[data-directory="government"]')!;
  const govButtons=[...govtDirectory.querySelectorAll<HTMLButtonElement>('button[data-directory-provider]')];
  expect(govButtons).toHaveLength(6);
  for(const button of govButtons){
    button.click();
    const provider=button.dataset.directoryProvider!;
    expect(($('simProvider') as HTMLSelectElement).value).toBe(provider);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect($('simTitle').textContent).toBeTruthy();
    const local=['الأراضي والتسجيلات','المحليات والولايات'].includes(provider);
    expect(($('simWallet') as HTMLSelectElement).disabled).toBe(local);
    if(local){
      ($('simAmount') as HTMLInputElement).value='125';
      click('#serviceSimulation button[type="submit"]');
      expect($('simReview').textContent).toContain('125');
      click('#simReview button.primary');
      expect($('simReview').textContent).toMatch(/DEMO-PREVIEW-/);
      expect(posts).toBe(0);
    }
  }
  home();click('[data-view="home"] .sa-home-services [data-go="services"]');
  for(const kind of ['telecom','internet']){
    if(kind==='internet'){home();click('[data-view="home"] .sa-home-services [data-go="services"]');}
    click('[data-view="services"] [data-bill="'+kind+'"]');active('bill-detail');
    const panel=d.querySelector('[data-directory="telecom"]')!;
    const buttons=[...panel.querySelectorAll<HTMLButtonElement>('button[data-directory-provider]')];
    expect(buttons).toHaveLength(4);
    for(const b of buttons){
      b.click();
      expect(($('simProvider') as HTMLSelectElement).value).toBe(b.dataset.directoryProvider);
      expect(($('simType') as HTMLSelectElement).value).toBe(kind);
      expect(b.getAttribute('aria-pressed')).toBe('true');
    }
  }
  click('.app-nav [data-page="cards"]');active('cards');
  expect(d.querySelector('.sa-card-design-type')).toBeNull();
  expect(d.querySelector('.cyan-demo-banner')!.textContent).toBeTruthy();
  home();click('[data-view="home"] .sa-home-services [data-cyan-bank]');active('transfers');
  const banks=d.querySelector<HTMLDetailsElement>('[data-view="transfers"] .sa-ref-directory')!;
  expect(banks.hidden).toBe(false);expect(banks.open).toBe(true);
  expect(banks.querySelectorAll('[data-bank-provider]')).toHaveLength(7);
  click('[data-bank-provider="بنك الخرطوم"]');expect(($('simProvider') as HTMLSelectElement).value).toBe('بنك الخرطوم');
  home();click('[data-view="home"] .sa-home-services [data-go="services"]');active('services');
  expect(d.querySelector('[data-view="services"] [data-cyan-bank]')).not.toBeNull();
  click('[data-view="services"] [data-bill="education"]');active('bill-detail');expect(directory.open).toBe(true);
  expect(posts).toBe(0);expect(errors).toEqual([]);
 }finally{w.close();}
},30000);
