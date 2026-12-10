// Regression test for issue #58: public/app.js wires up several controls
// (the inline transfer form, the service-simulation form) by calling
// document.getElementById on elements that only exist inside detached
// <section> page containers at that point in installMultiPageExperience(),
// before those containers are appended to the document. document.getElementById
// cannot find a detached element, so those lookups returned null and the
// first one to call a method on it (.addEventListener) threw, aborting the
// rest of the installer -- on every real page load, in every browser.
// This is the same defect class fixed once before for the cards tab
// (PR #26, "restore iPhone dashboard broken by detached card lookups"); it
// needs a real DOM (not the stub in helpers/browser-harness.ts, which never
// models detachment and so cannot catch this) to reproduce.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

function loadRealDom(setup = '') {
  const publicDir = join(__dirname, '..', 'public');
  const html = readFileSync(join(publicDir, 'index.html'), 'utf8');
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://sapay.test/' });
  dom.window.scrollTo = () => undefined;
  Object.defineProperty(dom.window,'TextEncoder',{value:TextEncoder});
  Object.defineProperty(dom.window.crypto,'subtle',{value:{digest:async (_:string,data:Uint8Array)=>
    new Uint8Array(createHash('sha256').update(data).digest()).buffer}});
  const appJs = readFileSync(join(publicDir, 'app.js'), 'utf8');
  dom.window.eval(appJs + '\n' + setup);
  return dom;
}

describe('public/app.js multi-page installer on a real DOM (issue #58)', () => {
  it('builds every nav page without throwing (detached DOM lookups)', () => {
    expect(() => loadRealDom()).not.toThrow();
  });

  it('keeps all twenty screens and routes through the five-button navigation and page links', () => {
    const dom = loadRealDom();
    const { document } = dom.window;
    const appView = document.getElementById('appView')!;
    for (let n=1;n<=20;n++) {
      expect(document.querySelectorAll(`[data-handoff-screen="${String(n).padStart(2,'0')}"]`)).toHaveLength(1);
    }
    const nav = appView.querySelector('.app-nav')!;
    const buttons=Array.from(nav.querySelectorAll<HTMLElement>('button[data-page]'));
    expect(buttons.map(button=>button.dataset.page)).toEqual(['home','history','home','cards','account']);
    const activate=(button: Element | null | undefined, key: string) => {
      expect(button).toBeTruthy();
      button!.dispatchEvent(new dom.window.Event('click', { bubbles: true }));
      expect(appView.dataset.currentPage).toBe(key);
      expect(appView.querySelector('.page-view.active')?.getAttribute('data-view')).toBe(key);
      expect(appView.querySelectorAll('.page-view.active')).toHaveLength(1);
    };
    buttons.forEach((button, index) => {
      if (index===2) activate(buttons[1], 'history'); // logo must return from a different page
      activate(button, button.dataset.page!);
    });
    for (const key of ['wallets','settings','support','services','merchant-sale']) {
      activate(buttons[4], 'account');
      activate(appView.querySelector(`[data-view="account"] [data-go="${key}"]`), key);
    }
    activate(buttons[0], 'home');
    activate(appView.querySelector('[data-view="home"] [data-go="transfers"]'), 'transfers');
    dom.window.close();
  });

  it('wires the inline transfer form and the service-simulation form live in the document', () => {
    const dom = loadRealDom();
    const { document } = dom.window;
    const inlineTransfer = document.getElementById('inlineTransfer');
    const serviceSimulation = document.getElementById('serviceSimulation');
    expect(inlineTransfer).not.toBeNull();
    expect(serviceSimulation).not.toBeNull();
    expect(document.getElementById('simProvider')!.children.length).toBeGreaterThan(0);
  });

  it('labels transfers between owned wallets and shows a copyable six-character statement reference', async () => {
    const ref='transfer-12345678-ABCDEF';
    const dom=loadRealDom(`
      document.querySelector('.app-nav [data-page="history"]').click();
      state.token='demo-fixture';
      state.wallets=[{id:'own-a-1001',currency:'SDG',balanceMinor:'875'},{id:'own-b-2002',currency:'SDG',balanceMinor:'125'}];
      journalRows=[{id:'${ref}',type:'TRANSFER',status:'POSTED',createdAt:'2026-12-08T22:01:00Z',
        metadata:{fromWalletId:'own-a-1001',toWalletId:'own-b-2002'},
        postings:[{side:'CREDIT',amountMinor:'125',currency:'SDG'},{side:'DEBIT',amountMinor:'125',currency:'SDG'}]}];
      journalPending=false;
      renderHistory();
      document.getElementById('appView').dispatchEvent(new Event('sapay:data'));
      window.copied=[];
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async ref=>{if(window.blockClipboard)throw Error('Clipboard blocked');window.copied.push(ref);}}});
    `);
    const d=dom.window.document;
    const history=d.querySelector('#history .history-item')!;
    expect(history.textContent).toContain('تحويل بين محافظك');
    expect(history.textContent).toContain('مكتمل');
    expect(history.textContent).not.toContain('POSTED');
    expect(history.querySelector('.history-amount')?.className).not.toMatch(/debit|credit/);
    const dispatch=(el:Element,type:string)=>el.dispatchEvent(new dom.window.Event(type,{bubbles:true,cancelable:true}));
    const form=d.querySelector('.sa-statement-form')!;
    const from=d.getElementById('statementFrom') as HTMLInputElement;
    const to=d.getElementById('statementTo') as HTMLInputElement;
    from.value='2026-12-09';
    to.value='2026-12-09';
    dispatch(form,'submit');
    const results=d.getElementById('statementResults')!;
    expect(results.querySelector('.history-amount.debit')?.textContent).toContain('125 SDG');
    expect(results.querySelector('.history-meta')?.textContent).toContain('09/12/2026');
    expect(results.querySelector('details summary')?.textContent).toBe('…ABCDEF');
    const copy=results.querySelector('[data-copy-wallet-ref]')!;
    dispatch(copy,'click');
    await Promise.resolve();
    expect((dom.window as any).copied).toEqual([ref]);
    (dom.window as any).blockClipboard=true;
    dispatch(copy,'click');
    await Promise.resolve();
    expect(results.querySelector('details')?.open).toBe(true);
    expect(results.querySelector('details')?.textContent).toContain(ref);
    const previous=results.innerHTML;
    from.value='2026-12-10';
    dispatch(from,'change');
    dispatch(form,'submit');
    expect(d.getElementById('statementError')?.textContent).toContain('تاريخ البداية');
    expect(results.innerHTML).toBe(previous);
    const wallet=d.getElementById('statementWallet') as HTMLSelectElement;
    wallet.value='own-b-2002';
    dispatch(wallet,'change');
    expect(results.querySelector('.history-item')).toBeNull();
    from.value='2026-12-09';
    dispatch(form,'submit');
    expect(results.querySelector('.history-amount.credit')?.textContent).toContain('125 SDG');
    expect(results.querySelectorAll('.history-item')).toHaveLength(1);
    dom.window.close();
  });

  it('opens a paid demo bill receipt from the existing Operations tab in a real DOM', async () => {
    const dom=loadRealDom(`
      state.token='demo-fixture';
      const wallet={id:'owned-1234',currency:'SDG',status:'ACTIVE',balanceMinor:'10000'};
      state.wallets=[wallet];
      let row;
      window.requests=[];
      window.fetch=async (url,init)=>{
        window.requests.push([url,init.method || 'GET']);
        const ok=(body,status=200)=>({ok:true,status,json:async()=>body});
        if(url.endsWith('/demo/payments')){
          const m=JSON.parse(init.body);
          row={id:'bill-posted-fixture',type:'DEMO_BILL',status:'POSTED',createdAt:'2026-12-09T19:00:00Z',
            metadata:{...m,remainingMinor:'9875'},postings:[{side:'CREDIT',amountMinor:'125',currency:'SDG'}]};
          return ok({status:'COMPLETED',journalEntryId:row.id,amountMinor:'125',remainingMinor:'9875',createdAt:row.createdAt},201);
        }
        if(url.endsWith('/demo/wallets'))return ok([wallet]);
        if(url.endsWith('/demo/wallets/owned-1234'))return ok({...wallet,balanceMinor:row?'9875':'10000'});
        if(url.endsWith('/ledger/journals'))return ok(row?[row]:[]);
        return {ok:false,status:503,json:async()=>({})};
      };
    `);
    const d=dom.window.document;
    const click=(selector:string)=>{const button=d.querySelector<HTMLElement>(selector);expect(button).not.toBeNull();button!.click();};
    click('.app-nav [data-page="account"]');
    click('[data-view="account"] [data-go="services"]');
    click('[data-bill="telecom"]');
    (d.getElementById('simPhone') as HTMLInputElement).value='0900004321';
    (d.getElementById('simAmount') as HTMLInputElement).value='125';
    d.getElementById('serviceSimulation')!.dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));
    await new Promise<void>(resolve=>setImmediate(resolve));
    click('#simReview button.primary');
    await new Promise<void>(resolve=>setImmediate(resolve));
    const ref='bill-posted-fixture';
    expect(d.getElementById('simReview')!.textContent).toContain(ref);
    click('.app-nav [data-page="history"]');
    click('[data-history-filter="bill"]');
    await new Promise<void>(resolve=>setImmediate(resolve));
    expect(d.querySelector('[data-history-filter="bill"]')!.getAttribute('aria-pressed')).toBe('true');
    const receipt=d.querySelector<HTMLDetailsElement>('#history details')!;
    expect(receipt).not.toBeNull();
    expect(receipt.open).toBe(false);
    click('#history details summary');
    expect(receipt.open).toBe(true);
    expect(receipt.textContent).toContain(ref);
    expect(receipt.textContent).toContain('125 SDG');
    expect(receipt.textContent).not.toContain('0900004321');
    expect((dom.window as any).requests.filter(([,method]:[string,string])=>method==='POST')).toHaveLength(1);
    dom.window.close();
  });

  it('preserves bill and government navigation with browser Back/Forward and clears abandoned drafts', async () => {
    const dom=loadRealDom("state.token='demo-navigation';state.wallets=[{id:'owned-1234',currency:'SDG',status:'ACTIVE',balanceMinor:'10000'}];");
    const d=dom.window.document;
    const current=()=>d.getElementById('appView')!.dataset.currentPage;
    const click=(selector:string)=>{const el=d.querySelector<HTMLElement>(selector);expect(el).not.toBeNull();el!.click();};
    const history=dom.window.history;
    const traverse=async (step:()=>void)=>{
      await new Promise<void>((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error('history did not navigate')),600);
        dom.window.addEventListener('popstate',()=>{clearTimeout(timer);resolve();},{once:true});
        step();
      });
    };
    click('.app-nav [data-page="account"]');
    click('[data-view="account"] [data-go="services"]');
    click('[data-bill="telecom"]');
    expect(current()).toBe('bill-detail');
    const phone=d.getElementById('simPhone') as HTMLInputElement;
    const amount=d.getElementById('simAmount') as HTMLInputElement;
    phone.value='0900004321';amount.value='125';
    d.getElementById('serviceSimulation')!.dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));
    await new Promise<void>(resolve=>setImmediate(resolve));
    const stale=d.querySelector<HTMLElement>('#simReview button.primary')!;
    expect(stale).not.toBeNull();
    expect(JSON.stringify(history.state)).not.toContain("0900004321");
    expect(JSON.stringify(history.state)).not.toContain('"125"');
    await traverse(()=>history.back());
    expect(current()).toBe('services');
    expect(phone.value).toBe('');
    expect(amount.value).toBe('');
    await traverse(()=>history.forward());
    expect(current()).toBe('bill-detail');
    expect((d.getElementById('simType') as HTMLSelectElement).value).toBe('telecom');
    expect(phone.value).toBe('');
    expect(amount.value).toBe('');
    stale.click();
    expect(d.getElementById('simReview')!.textContent).not.toContain('BILL-DEMO-');
    expect(d.getElementById('billSimulationBalance')!.textContent).toContain('10,000');
    await traverse(()=>{
      click('[data-view="bill-detail"] .sa-ref-head button');
      click('[data-view="bill-detail"] .sa-ref-head button');
    });
    await new Promise<void>(resolve=>setTimeout(resolve,30));
    expect(current()).toBe('services');
    click('[data-view="services"] [data-go="government"]');
    click('[data-govt="customs"]');
    expect(current()).toBe('government-detail');
    amount.value='250';
    await traverse(()=>history.back());
    expect(current()).toBe('government');
    await traverse(()=>history.forward());
    expect(current()).toBe('government-detail');
    expect((d.getElementById('simProvider') as HTMLSelectElement).value).toBe('الجمارك');
    expect(amount.value).toBe('');
    click('.app-nav .sa-nav-brand');
    expect(current()).toBe('home');
    expect(d.querySelectorAll('.page-view.active')).toHaveLength(1);
    dom.window.close();
  });

  it('requests recovery generically and submits a valid code without persisting credentials', async () => {
    const dom=loadRealDom(`
      window.recoveryRequests=[];
      window.fetch=async (url,init)=>{
        window.recoveryRequests.push({url,method:init.method,data:JSON.parse(init.body),auth:init.headers.Authorization});
        return {ok:true,status:url.endsWith('/request')?202:200,json:async ()=>url.endsWith('/request')?({accepted:true}):({reset:true})};
      };
    `);
    const d=dom.window.document;
    const input=(id:string)=>d.getElementById(id) as HTMLInputElement;
    const click=(id:string)=>{const button=d.getElementById(id);expect(button).not.toBeNull();button!.click();};
    const submit=(id:string)=>d.getElementById(id)!.dispatchEvent(new dom.window.Event('submit',{cancelable:true,bubbles:true}));
    const flush=()=>new Promise<void>(resolve=>setImmediate(resolve));
    click('registerTab');
    expect(d.getElementById('forgotPasswordButton')!.hidden).toBe(true);
    click('loginTab');
    input('email').value='example@example.test';
    click('forgotPasswordButton');
    expect(input('recoveryEmail').value).toBe('example@example.test');
    expect(d.getElementById('authForm')!.hidden).toBe(true);
    submit('forgotPasswordForm');
    submit('forgotPasswordForm');
    await flush();
    expect(d.getElementById('forgotPasswordStatus')!.textContent).toContain('هذا لا يؤكد وصول البريد');
    const requests=(dom.window as any).recoveryRequests;
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({url:'https://sapay.test/api/auth/password-reset/request',method:'POST',data:{email:'example@example.test'},auth:undefined});
    click('recoveryHasCode');
    const code='d'.repeat(43);
    const password='demo-password-123';
    input('recoveryCode').value=code;
    input('newRecoveryPassword').value=password;
    input('confirmRecoveryPassword').value='mismatch-value';
    submit('resetPasswordForm');
    expect(requests).toHaveLength(1);
    input('confirmRecoveryPassword').value=password;
    submit('resetPasswordForm');
    await flush();
    expect(requests[1]).toMatchObject({url:'https://sapay.test/api/auth/password-reset/confirm',method:'POST',data:{token:code,password},auth:undefined});
    expect(d.getElementById('authForm')!.hidden).toBe(false);
    expect(d.getElementById('authMessage')!.textContent).toContain('تم تعيين كلمة المرور الجديدة');
    expect(input('recoveryCode').value).toBe('');
    expect(input('newRecoveryPassword').value).toBe('');
    expect(dom.window.location.hash).toBe('');
    expect(dom.window.sessionStorage.length).toBe(0);
    expect(dom.window.localStorage.length).toBe(0);
    dom.window.close();
  });

  it('reports recovery transport failure honestly and does not retry a throttled request', async () => {
    const dom=loadRealDom(`
      window.recoveryCount=0;
      window.fetch=async ()=>{
        window.recoveryCount++;
        return {ok:false,status:window.recoveryCount===1?503:429,json:async ()=>({})};
      };
    `);
    const d=dom.window.document;
    d.getElementById('forgotPasswordButton')!.click();
    (d.getElementById('recoveryEmail') as HTMLInputElement).value='example@example.test';
    const submit=()=>d.getElementById('forgotPasswordForm')!.dispatchEvent(new dom.window.Event('submit',{cancelable:true,bubbles:true}));
    const flush=()=>new Promise<void>(resolve=>setImmediate(resolve));
    submit();
    await flush();
    const status=d.getElementById('forgotPasswordStatus')!;
    expect(status.textContent).toContain('تعذّر إكمال الاستعادة');
    expect(status.classList.contains('success')).toBe(false);
    submit();
    await flush();
    expect(status.textContent).toContain('انتظر دقيقة');
    submit();
    await flush();
    expect((dom.window as any).recoveryCount).toBe(2);
    d.getElementById('forgotPasswordBack')!.click();
    expect((d.getElementById('recoveryEmail') as HTMLInputElement).value).toBe('');
    expect(d.getElementById('authForm')!.hidden).toBe(false);
    dom.window.close();
  });
});
