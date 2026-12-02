import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const base=process.env.SCOTTY_TEST_URL;
assert.ok(base,'Set SCOTTY_TEST_URL to an isolated development server');
const browser=await chromium.launch();
try {
 const page=await browser.newPage();
 const errors=[];
 // During load a second, hidden toggle can be mounted briefly; act on the visible one.
 const themeToggle=()=>page.getByTitle('Toggle theme',{exact:true}).filter({visible:true});
 page.on('console',msg=>{if(msg.type()==='error') errors.push(msg.text());});
 page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>{
  if(!localStorage.getItem('theme-test-seeded')) {
   localStorage.setItem('bmus.theme.demo','dark');
   localStorage.setItem('theme-test-seeded','true');
  }
 });
  const expandFromRail = async () => {
    // The page starts on the rail, which holds no theme button: expand first.
    await page.getByRole("button", { name: "Expandir a navegação", exact: true }).click();
    await page.getByRole("button", { name: "Recolher", exact: true }).waitFor();
  };
  await page.goto(`${base}/p/demo?view=epics`);
  await expandFromRail();
  await themeToggle().waitFor();
  await page.waitForFunction(()=>document.documentElement.dataset.theme==='dark');
  await page.reload();
  await expandFromRail();
  await themeToggle().waitFor();
  await page.waitForFunction(()=>document.documentElement.dataset.theme==='dark');
  assert.deepEqual(errors,[], 'saved dark theme must hydrate without console errors');
  await themeToggle().click();
  await page.waitForFunction(()=>document.documentElement.dataset.theme==='light');
  await page.reload();
  await expandFromRail();
  await themeToggle().waitFor();
 await page.waitForFunction(()=>document.documentElement.dataset.theme==='light');
 assert.equal(await page.evaluate(()=>localStorage.getItem('bmus.theme.demo')),'light');
 assert.deepEqual(errors,[]);
 console.log('PASS: saved dark theme hydration, reload, toggle, and persistence');
} finally { await browser.close(); }
