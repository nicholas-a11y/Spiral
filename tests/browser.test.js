'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { createServer } = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const assets = {
  '/SpiralToolpath/': ['index.html', 'text/html; charset=utf-8'],
  '/SpiralToolpath/spiral-engine.js': ['spiral-engine.js', 'text/javascript; charset=utf-8'],
};
let server, browser, baseUrl;

test.before(async () => {
  server = createServer(async (req, res) => {
    const asset = assets[new URL(req.url, 'http://localhost').pathname];
    if (!asset) {
      res.writeHead(404).end('Not found');
      return;
    }
    try {
      const content = await readFile(path.join(__dirname, '..', 'site', asset[0]));
      res.writeHead(200, { 'Content-Type': asset[1] }).end(content);
    } catch (error) {
      res.writeHead(500).end(error.message);
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}/SpiralToolpath/`;
  browser = await chromium.launch();
});

test.after(async () => {
  if (browser) await browser.close();
  if (server && server.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
});

async function openSite(t) {
  const context = await browser.newContext({ acceptDownloads: true });
  t.after(() => context.close());
  const page = await context.newPage();
  await page.route('https://fonts.googleapis.com/**', route => route.abort());
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const response = await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  assert.equal(response.status(), 200);
  return { page, errors };
}

async function readSvg(page, download) {
  const text = await readFile(await download.path(), 'utf8');
  return page.evaluate(source => {
    const doc = new DOMParser().parseFromString(source, 'image/svg+xml');
    const root = doc.documentElement;
    return {
      valid: root.localName === 'svg' && !doc.querySelector('parsererror'),
      width: root.getAttribute('width'),
      height: root.getAttribute('height'),
      paths: Array.from(root.querySelectorAll('path'), p => ({
        id: p.getAttribute('id'),
        color: p.getAttribute('stroke'),
        data: p.getAttribute('d'),
      })),
    };
  }, text);
}

function assertSvg(svg) {
  assert.ok(svg.valid, 'download must be a valid SVG document');
  for (const dimension of [svg.width, svg.height]) {
    assert.match(dimension, /^\d+(?:\.\d+)?mm$/);
    assert.ok(parseFloat(dimension) > 0);
  }
  for (const item of svg.paths) assert.doesNotMatch(item.data, /NaN|Infinity/);
}

test('site renders previews and restores changed settings from its URL', async t => {
  const { page, errors } = await openSite(t);
  assert.equal(await page.locator('.card').count(), 9);
  assert.equal(await page.locator('.card .preview path.sp').count(), 9);

  const card = page.getByRole('article', { name: 'Archimedean' });
  const turns = card.getByRole('spinbutton', { name: 'Turns', exact: true });
  await turns.fill('2');
  await turns.press('Tab');
  await page.waitForFunction(() => location.hash.length > 1);
  await page.reload({ waitUntil: 'domcontentloaded' });
  assert.equal(await turns.inputValue(), '2.00');

  await page.getByRole('button', { name: 'Hide all' }).click();
  assert.ok(await page.locator('#empty').isVisible());
  assert.ok(await page.getByRole('button', { name: 'Download all shown' }).isDisabled());
  await page.getByRole('navigation').getByRole('button', { name: 'Archimedean', exact: true }).click();
  assert.ok(await card.isVisible());
  assert.deepEqual(errors, []);
});

test('individual and combined downloads are valid, sized SVGs', async t => {
  const { page, errors } = await openSite(t);
  const card = page.getByRole('article', { name: 'Archimedean' });
  await card.getByRole('combobox', { name: 'Built from' }).selectOption('arcs');
  const singleDownload = page.waitForEvent('download');
  await card.getByRole('button', { name: 'Download SVG' }).click();
  const single = await singleDownload;
  assert.equal(single.suggestedFilename(), 'spiral-archimedean.svg');
  const singleSvg = await readSvg(page, single);
  assertSvg(singleSvg);
  assert.equal(singleSvg.paths.length, 1);
  assert.equal(singleSvg.paths[0].id, 'archimedean');
  assert.match(singleSvg.paths[0].data, / A/);

  const allDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download all shown' }).click();
  const all = await allDownload;
  assert.equal(all.suggestedFilename(), 'spirals.svg');
  const allSvg = await readSvg(page, all);
  assertSvg(allSvg);
  assert.equal(allSvg.paths.length, 9);
  assert.equal(new Set(allSvg.paths.map(item => item.id)).size, 9);
  assert.equal(new Set(allSvg.paths.map(item => item.color)).size, 9);
  assert.deepEqual(errors, []);
});

test('oversized geometry shows an error and recovers on reset', async t => {
  const { page, errors } = await openSite(t);
  const card = page.getByRole('article', { name: 'Logarithmic' });
  for (const [label, value] of [['Turns', '20'], ['Start radius', '50'], ['Growth per turn', '5']]) {
    const input = card.getByRole('spinbutton', { name: label });
    await input.fill(value);
    await input.press('Tab');
  }
  const alert = card.getByRole('alert');
  await alert.waitFor({ state: 'visible', timeout: 5000 });
  assert.match(await alert.textContent(), /too large|too complex/i);
  await card.getByRole('button', { name: 'Reset' }).click();
  await alert.waitFor({ state: 'hidden', timeout: 5000 });
  assert.deepEqual(errors, []);
});
