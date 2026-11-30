// Smoke test: Start -> Analyze -> Resolve -> Explore, with screenshots.
import puppeteer from 'puppeteer-core';

const [, , url, outDir, sample = ''] = process.argv;
const browser = await puppeteer.launch({ browser: 'firefox', executablePath: '/usr/bin/firefox', headless: true });
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 900 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warn') errors.push(`${m.type()}: ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));

const shot = async (name) => { await page.screenshot({ path: `${outDir}/${name}.png` }); console.log('shot', name); };
const noOverlay = () => page.waitForFunction(() => !document.querySelector('.loading-overlay'), { timeout: 30000 });

await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => (document.querySelector('textarea.paste')?.value.length ?? 0) > 1000, { timeout: 15000 });
if (sample) {
  await page.select('#sample', sample);
  await page.waitForFunction(() => !document.querySelector('.loading-overlay') && document.querySelector('textarea.paste').value.length > 1000);
}
await shot('01-start');

await page.$$eval('button.primary', (bs) => bs.find((b) => b.textContent.startsWith('Analyze')).click());
await page.waitForSelector('.resolve', { timeout: 30000 });
await shot('02-resolve');
const summary = await page.$eval('.summary', (e) => e.innerText);
console.log('--- summary ---\n' + summary);

await page.$$eval('button.primary', (bs) => bs.find((b) => b.textContent.startsWith('Explore')).click());
await page.waitForSelector('.explore', { timeout: 30000 });
await new Promise((r) => setTimeout(r, 300));
await noOverlay();
await new Promise((r) => setTimeout(r, 500));
await shot('03-explore-default');
console.log('toolbar:', await page.$eval('.canvas-toolbar', (e) => e.innerText.replace(/\s+/g, ' ')));

// Show all tables (hairball mode)
await page.$$eval('.canvas-toolbar label', (ls) => ls.find((l) => l.textContent.includes('Show all')).querySelector('input').click());
await new Promise((r) => setTimeout(r, 300));
await noOverlay();
await new Promise((r) => setTimeout(r, 500));
await shot('04-explore-all');

console.log('--- console errors/warnings ---\n' + (errors.join('\n') || '(none)'));
await browser.close();
