import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const base = process.env.SCOTTY_TEST_URL;
assert.ok(base, 'Set SCOTTY_TEST_URL to an isolated demo server');
const browser = await chromium.launch();
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const nav = name => page.getByRole('button', { name, exact: true }).click();
  const heading = name => page.getByRole('heading', { name, exact: true }).waitFor();
  const project = async name => { await page.goto(`${base}/p/demo`); await heading(name); };
  const toggle = page.getByRole('switch', { name: 'Use Focus as the default view' });
  await project('Board');
  await page.evaluate(() => localStorage.setItem('bmus.view.demo', 'focus'));
  await project('Board'); // Old remembered-view storage is still ignored.
  await nav('Settings');
  assert.equal(await toggle.getAttribute('aria-checked'), 'false');
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-checked'), 'true');
  await page.reload();
  await heading('Settings'); // Explicit URLs override the default, including reload.
  await project('Focus');
  await nav('List');
  await page.reload();
  await heading('List');
  await project('Focus');
  await nav('Settings');
  assert.equal(await toggle.getAttribute('aria-checked'), 'true');
  await toggle.click();
  await project('Board');
  await nav('Focus');
  await page.reload();
  await heading('Focus');
  await project('Board'); // Visiting Focus does not opt into a different default.
  await nav('Settings');
  assert.equal(await toggle.getAttribute('aria-checked'), 'false');
  await toggle.click();
  const other = await browser.newContext();
  const otherPage = await other.newPage();
  await otherPage.goto(`${base}/p/demo`);
  await otherPage.getByRole('button', { name: 'Settings', exact: true }).click();
  assert.equal(await otherPage.getByRole('switch', { name: 'Use Focus as the default view' }).getAttribute('aria-checked'), 'false');

  // Next.js starts hearing native history writes in an effect a few milliseconds after hydration.
  // Its first history write marks the hydration commit, and a microtask after it runs before that
  // effect, so the click lands in the gap every time instead of once in thirty.
  const early = await browser.newContext();
  const earlyPage = await early.newPage();
  await earlyPage.addInitScript(() => {
    const write = History.prototype.replaceState;
    let armed = true;
    History.prototype.replaceState = function (...args) {
      const result = write.apply(this, args);
      if (!armed) return result;
      armed = false;
      queueMicrotask(() => {
        const settings = [...document.querySelectorAll('aside nav[aria-label="Board views"] button')]
          .find(button => button.textContent.trim() === 'Settings');
        window.__earlyClick = {
          found: Boolean(settings),
          routerListening: window.history.pushState !== History.prototype.pushState,
        };
        settings?.click();
      });
      return result;
    };
  });
  await earlyPage.goto(`${base}/p/demo`);
  await earlyPage.waitForFunction(() => window.__earlyClick);
  const earlyClick = await earlyPage.evaluate(() => window.__earlyClick);
  assert.ok(earlyClick.found, 'early click: the sidebar Settings button was not in the page at hydration');
  assert.equal(earlyClick.routerListening, false, 'early click: the router already heard history writes, so this case no longer forces the gap and proves nothing');
  await earlyPage.getByRole('heading', { name: 'Settings', exact: true }).waitFor({ timeout: 5000 })
    .catch(async () => assert.fail(`early click: the address is ${new URL(earlyPage.url()).search} but the page shows "${await earlyPage.locator('h1').first().textContent()}"`));
  console.log('PASS: Board default, explicit Focus opt-in, explicit view URLs and reloads, ignored legacy view preference, browser isolation, a view click before the router hears history writes');
} finally { await browser.close(); }
