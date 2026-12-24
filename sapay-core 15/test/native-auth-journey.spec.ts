import { JSDOM } from 'jsdom';
import * as fs from 'node:fs';
import * as path from 'node:path';

const loc = path.join(__dirname, '..', 'public');
const read = (name: string) => fs.readFileSync(path.join(loc, name), 'utf8');
const settle = (ms = 100) => new Promise(resolve => setTimeout(resolve, ms));

describe('SApay native iOS authentication journey (isolated fixture)', () => {
  it.each(['ar', 'en'])('handles retry, native-origin routing and Face ID in %s', async language => {
    const dom = new JSDOM(read('index.html'), {
      url: 'https://localhost/', runScripts: 'outside-only', pretendToBeVisual: true,
    });
    const w = dom.window as any;
    const d = w.document;
    const $ = (id: string) => d.getElementById(id);
    const calls: Array<{url: string; method: string}> = [];
    let failFirst = true;
    const origin = 'https://sapay-api.onrender.com';
    w.Capacitor = {isNativePlatform: () => true};
    w.SAPAY_CONFIG = Object.freeze({apiBaseUrl: origin});
    w.SApayBiometric = {
      isNative: true, isAvailable: async () => true, hasCredentials: async () => true,
      getCredentials: async () => ({username: 'qa@example.invalid', password: 'fixture-secret'}),
      clearCredentials: async () => undefined,
    };
    w.confirm = () => false;
    w.scrollTo = () => {};
    w.fetch = async (input: string, options: RequestInit = {}) => {
      const url = new URL(input);
      const method = String(options.method || 'GET');
      calls.push({url: url.href, method});
      expect(url.origin).toBe(origin);
      if (url.pathname === '/api/auth/login') {
        expect(method).toBe('POST');
        if (failFirst) {failFirst = false; return {ok:false,status:401,json:async()=>({message:'بيانات تسجيل الدخول غير صحيحة.'})};}
        return {ok:true,status:200,json:async()=>({accessToken:'fixture-token',user:{email:'qa@example.invalid'}})};
      }
      expect(method).toBe('GET');
      return {ok:true,status:200,json:async()=>[]};
    };
    try {
      w.eval(read('handoff-locale.js'));
      w.eval(read('app.js'));
      $('loginLanguage').value = language;
      $('loginLanguage').dispatchEvent(new w.Event('change', {bubbles:true}));
      await settle();
      expect(d.documentElement.dir).toBe(language === 'en' ? 'ltr' : 'rtl');
      expect($('authPanel').hidden).toBe(true);
      $('startAuth').click();
      expect($('authPanel').hidden).toBe(false);
      expect($('faceIdLogin').hidden).toBe(false);
      $('email').value = 'qa@example.invalid';
      $('password').value = 'fixture-secret';
      $('authForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
      await settle();
      expect($('authView').hidden).toBe(false);
      expect($('authSubmit').disabled).toBe(false);
      expect($('authMessage').textContent.trim()).not.toBe('');
      $('faceIdLogin').click();
      await settle();
      expect($('appView').hidden).toBe(false);
      expect($('authView').hidden).toBe(true);
      expect(calls.filter(c=>c.method==='POST')).toEqual([
        {url:origin+'/api/auth/login',method:'POST'},{url:origin+'/api/auth/login',method:'POST'}
      ]);
      $('logoutBtn').click();
      await settle();
      expect($('authPanel').hidden).toBe(true);
      expect($('password').value).toBe('');
      expect(w.sessionStorage.getItem('sapay_access_token')).toBeNull();
    } finally { w.close(); }
  }, 15000);
});
