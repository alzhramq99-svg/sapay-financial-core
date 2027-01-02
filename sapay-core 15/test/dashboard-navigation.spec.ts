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
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

function loadRealDom() {
  const publicDir = join(__dirname, '..', 'public');
  const html = readFileSync(join(publicDir, 'index.html'), 'utf8');
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://sapay.test/' });
  dom.window.scrollTo = () => undefined;
  const appJs = readFileSync(join(publicDir, 'app.js'), 'utf8');
  dom.window.eval(appJs);
  return dom;
}

describe('public/app.js multi-page installer on a real DOM (issue #58)', () => {
  it('builds every nav page without throwing (detached DOM lookups)', () => {
    expect(() => loadRealDom()).not.toThrow();
  });

  it('attaches every page under #appView and lets nav and in-page links activate it', () => {
    const dom = loadRealDom();
    const { document } = dom.window;
    const appView = document.getElementById('appView')!;
    // Every page the installer builds, in its current distribution. The
    // bottom nav only carries home/history/cards/account (plus the brand
    // button back to home); the rest are reached through in-page
    // [data-go] links, so the test must not look for them in .app-nav.
    const pageKeys = [
      'home', 'cards', 'history', 'notifications', 'services', 'account',
      'transfers', 'government', 'profile-stats', 'market', 'settings',
      'offers', 'support', 'monthly-stats', 'customer-card', 'digital-id',
      'statistics', 'wallets', 'bill-detail', 'government-detail',
    ];
    for (const key of pageKeys) {
      const page = appView.querySelector(`[data-view="${key}"]`);
      expect(page).not.toBeNull();
      expect(appView.contains(page)).toBe(true);
    }

    const nav = document.querySelector('.app-nav')!;
    const navKeys = ['home', 'cards', 'history', 'account'];
    expect(
      Array.from(nav.querySelectorAll('[data-page]:not(.sa-nav-brand)'))
        .map((button) => (button as HTMLElement).dataset.page),
    ).toEqual(navKeys);
    for (const key of navKeys) {
      const button = nav.querySelector(`[data-page="${key}"]:not(.sa-nav-brand)`)!;
      expect(button).not.toBeNull();
      button.dispatchEvent(new dom.window.Event('click', { bubbles: true }));
      const page = appView.querySelector(`[data-view="${key}"]`)!;
      expect(page.classList.contains('active')).toBe(true);
      expect(appView.dataset.currentPage).toBe(key);
    }

    // Pages outside the bottom nav stay reachable through in-page links.
    for (const key of ['wallets', 'transfers', 'services', 'support', 'settings']) {
      const link = appView.querySelector(`[data-go="${key}"]`);
      expect(link).not.toBeNull();
      link!.dispatchEvent(new dom.window.Event('click', { bubbles: true }));
      const page = appView.querySelector(`[data-view="${key}"]`)!;
      expect(page.classList.contains('active')).toBe(true);
      expect(appView.dataset.currentPage).toBe(key);
    }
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
});

describe('SApay back navigation follows the screen that opened it', () => {
  function routes() {
    const dom = loadRealDom();
    const root = dom.window.document.getElementById('appView')!;
    const click = (selector: string) => {
      const target = root.querySelector(selector) as HTMLElement;
      expect(target).not.toBeNull();
      target.click();
    };
    const tab = (key: string) => click(`.app-nav [data-page="${key}"]:not(.sa-nav-brand)`);
    const link = (key: string) => click(`.page-view.active [data-go="${key}"]:not(.sa-ref-head button)`);
    const back = () => click('.page-view.active .sa-ref-head button');
    const at = (key: string) => {
      expect(root.dataset.currentPage).toBe(key);
      expect(root.querySelectorAll('.page-view.active')).toHaveLength(1);
    };
    return { dom, click, tab, link, back, at };
  }

  it('returns from account cards and account notifications to account, not home', () => {
    const { tab, link, back, at } = routes();
    tab('account');
    link('cards'); at('cards'); back(); at('account');
    link('notifications'); at('notifications'); back(); at('account');
  });

  it('returns from wallets to either home or account', () => {
    const { tab, link, back, at } = routes();
    tab('home'); link('wallets'); at('wallets'); back(); at('home');
    tab('account'); link('wallets'); at('wallets'); back(); at('account');
  });

  it('returns through bill and government categories to the account entry point', () => {
    const { tab, link, click, back, at } = routes();
    tab('account');
    link('services'); at('services');
    click('.page-view.active [data-bill="electricity"]');
    at('bill-detail'); back(); at('services');
    link('government'); at('government');
    click('.page-view.active [data-govt]');
    at('government-detail'); back(); at('government');
    back(); at('services'); back(); at('account');
  });

  it('preserves hierarchy from market, profile and merchant routes', () => {
    const { tab, link, back, at } = routes();
    tab('account');
    link('offers'); back(); at('account');
    link('market'); link('offers'); back(); at('market'); back(); at('account');
    link('profile-stats'); link('monthly-stats'); back(); at('profile-stats'); back(); at('account');
    link('merchant-sale'); link('merchant-statement'); back(); at('merchant-sale'); back(); at('account');
  });

  it('does not trap users in loops between mutually linked screens', () => {
    const { tab, link, back, at } = routes();
    tab('account');
    link('customer-card'); link('digital-id'); link('customer-card');
    at('customer-card'); back(); at('account');
    link('statistics'); link('monthly-stats'); link('statistics');
    at('statistics'); back(); at('account');
  });

  it('starts a new navigation path for bottom tabs and logout', () => {
    const { dom, tab, link, back, at } = routes();
    tab('account'); link('cards'); tab('cards'); back(); at('home');
    tab('account'); link('services');
    dom.window.document.getElementById('appView')!.dispatchEvent(new dom.window.Event('sapay:logout'));
    at('home'); tab('cards'); back(); at('home');
  });
});
