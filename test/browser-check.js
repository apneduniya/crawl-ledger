// Headless smoke test: loads the page, checks for JS errors, exercises the main interactions, takes screenshots.
// Usage: PLAYWRIGHT_CORE=/path/to/playwright-core CHROME=/path/to/chrome node test/browser-check.js [outdir]
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const path = require('path');
const out = process.argv[2] || '/tmp';
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME });
  const errors = [];
  const url = 'file://' + path.resolve(__dirname, '../public/index.html');
  for (const [name, vp, scheme] of [['desktop-light', { width: 1280, height: 900 }, 'light'], ['phone-dark', { width: 390, height: 844 }, 'dark']]) {
    const page = await browser.newPage({ viewport: vp, colorScheme: scheme });
    page.on('pageerror', e => errors.push(name + ': ' + e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(name + ' console: ' + m.text()); });
    await page.goto(url);
    await page.waitForSelector('#main:not([hidden])', { timeout: 30000 });
    console.log(name, 'status:', await page.textContent('#parseStatus'));
    console.log(name, 'kpis:', (await page.$$eval('.kpi', ks => ks.map(k => k.innerText.replace(/\n/g, ' | ')))).join('  //  '));
    await page.screenshot({ path: `${out}/${name}-full.png`, fullPage: true });
    if (name === 'phone-dark') { await page.locator('#agentsTable').scrollIntoViewIfNeeded(); await page.screenshot({ path: `${out}/${name}-table.png` }); }
    if (name === 'desktop-light') {
      await page.hover('#chart .hit:nth-of-type(10)');
      await page.screenshot({ path: `${out}/${name}-tooltip.png`, clip: { x: 0, y: 380, width: 1280, height: 520 } });
      await page.click('[data-metric="requests"]');
      await page.click('#policySeg button[data-policy="no-ai"]');
      console.log('no-ai savings:', await page.textContent('#savings'));
      await page.click('#fmtTabs [data-fmt="robots"]');
      console.log('robots head:', (await page.textContent('#codeOut')).split('\n').slice(0, 8).join(' / '));
      await page.selectOption('#agentsTable tbody tr:nth-child(4) select', 'block').catch(e => console.log('select skipped', e.message));
      await page.click('#agentsTable tbody tr:first-child');
      await page.waitForSelector('#detail[open]');
      await page.screenshot({ path: `${out}/${name}-detail.png` });
      await page.keyboard.press('Escape');
      await page.click('#tab-paste');
      await page.fill('#pasteBox', '203.0.113.9 - - [26/Oct/2026:10:15:32 +0000] "GET /a HTTP/1.1" 200 48211 "-" "Mozilla/5.0 (compatible; AhrefsBot/7.0)"\n{"ts":1793000000,"request":{"remote_ip":"192.0.2.5","method":"GET","uri":"/x","headers":{"User-Agent":["GPTBot/1.2"]}},"status":200,"size":1000}\ngarbage line');
      await page.click('#analyzePaste');
      await page.waitForFunction(() => document.querySelector('#parseStatus').textContent.startsWith('Pasted'));
      console.log('paste status:', await page.textContent('#parseStatus'));
      console.log('paste agents:', await page.$$eval('#agentsTable tbody tr', rs => rs.map(r => r.cells[0].innerText.split('\n')[0]).join(', ')));
    }
    await page.close();
  }
  await browser.close();
  console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'No JS errors');
})();
