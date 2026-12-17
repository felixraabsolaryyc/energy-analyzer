const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch(); const pg = await b.newPage({ viewport: { width: 1400, height: 1000 } });
  const errs = []; pg.on('pageerror', e => errs.push('pageerror: ' + e.message)); pg.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  await pg.goto('file://' + process.argv[2]); await pg.waitForTimeout(2500);
  const tabs = await pg.$$eval('[data-act="tab"]', a => [...new Set(a.map(x => x.dataset.tab))]); console.log('tabs:', tabs.join(', '));
  await pg.evaluate('st.tab = "whatsnew"; render();'); await pg.waitForTimeout(800);
  const has = await pg.evaluate(() => [...document.querySelectorAll('h2')].map(h => h.textContent)); console.log('headings:', has.join(' | '));
  const cl = await pg.$('h2:text("Change log")'); if (cl) { await cl.scrollIntoViewIfNeeded(); await pg.screenshot({ path: process.argv[3], fullPage: false }); }
  console.log(errs.length ? errs.join('\n') : 'no page errors'); await b.close();
})();
