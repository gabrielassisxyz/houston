// How many copies of an element a page has held at once, from the first byte of
// each document it loads.
//
// A count taken at one instant misses a copy that lives for a few frames: a
// server-rendered copy of a page that the browser keeps in a hidden element
// while React renders a second, visible copy on the client. Playwright's strict
// locators only see it when a poll lands inside that window, which reads as a
// failure that comes and goes. The observer below sees every DOM change, so a
// load that ever held two copies fails the assertion every time.
import assert from "node:assert/strict";

// Start counting. Call once per page, before the first navigation; the count
// starts again with every document the page loads (goto, reload, a hard
// navigation) and carries across client-side navigations within one document.
export async function countCopies(page, selectors) {
  await page.addInitScript((list) => {
    const most = Object.fromEntries(list.map((selector) => [selector, 0]));
    window.__mostCopies = most;
    const scan = () => {
      for (const selector of list) {
        const now = document.querySelectorAll(selector).length;
        if (now > most[selector]) most[selector] = now;
      }
    };
    new MutationObserver(scan).observe(document, { childList: true, subtree: true });
  }, selectors);
}

// Wait until a visible copy of the element is on the page, then assert the
// document has never held more than that one copy.
export async function expectOneCopy(page, selector, message) {
  await page.waitForFunction(
    (wanted) => [...document.querySelectorAll(wanted)].some((element) => element.checkVisibility()),
    selector,
  );
  const most = await page.evaluate((wanted) => window.__mostCopies?.[wanted], selector);
  assert.equal(most, 1, `${message}: the page held ${most} copies of ${selector} at once`);
}
