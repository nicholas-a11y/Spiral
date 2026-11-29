'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { createServer } = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');
const { SPIRALS } = require('../site/spiral-engine.js');
const translations = require('../site/translations.js');
const { buildPage } = require('../scripts/build-site.js');

const assets = {
  '/Spiral/': ['index.html', 'text/html; charset=utf-8'],
  '/Spiral/spiral-engine.js': ['spiral-engine.js', 'text/javascript; charset=utf-8'],
  '/Spiral/translations.js': ['translations.js', 'text/javascript; charset=utf-8'],
};
let server, browser, baseUrl, builtPage;

test.before(async () => {
  builtPage = await buildPage();
  server = createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname === '/built/Spiral/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(builtPage);
      return;
    }
    const asset = assets[pathname];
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
  baseUrl = `http://127.0.0.1:${server.address().port}/Spiral/`;
  browser = await chromium.launch();
});

test.after(async () => {
  if (browser) await browser.close();
  if (server && server.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
});

async function openSite(t, { locale = 'en-US', lang = 'en', built = false } = {}) {
  const context = await browser.newContext({ acceptDownloads: true, locale });
  t.after(() => context.close());
  const page = await context.newPage();
  await page.route('https://fonts.googleapis.com/**', route => route.abort());
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const url = built ? baseUrl.replace('/Spiral/', '/built/Spiral/') : baseUrl;
  const response = await page.goto(url + (lang ? `?lang=${encodeURIComponent(lang)}` : ''), { waitUntil: 'domcontentloaded' });
  assert.equal(response.status(), 200);
  return { page, errors };
}

test('every supported locale has complete interface, spiral, option, and error translations', () => {
  const expectedLocales = ['en', 'es-ES', 'es-419', 'de', 'fr', 'pt-BR', 'pt-PT', 'it', 'nl'];
  const uiKeys = [
    'language', 'settings', 'direction', 'rotation', 'curveAccuracy', 'within', 'showNodes', 'showGrid', 'maxSize',
    'downloadAll', 'chooseSpirals', 'showAll', 'hideAll', 'empty', 'lede', 'note', 'size', 'madeOf',
    'accuracy', 'geometry', 'exact', 'preview', 'hide', 'hideTitle', 'reset', 'downloadSvg', 'ccw', 'cw',
  ];
  const fieldKeys = [
    'builtFrom', 'turns', 'turnsPerArm', 'spacing', 'startRadius', 'arcCentres', 'growthPerTurn',
    'outerRadius', 'arms', 'scaleC', 'startAngle', 'growth', 'ratio', 'sides', 'cornerRadius', 'scaleA', 'ends',
  ];
  const optionKeys = ['bezier', 'arcs', 'bothArms', 'oneArm', 'golden', 'fibonacci', 'custom', 'oneEnd', 'bothEnds'];
  assert.deepEqual(Object.keys(translations), expectedLocales);
  for (const locale of Object.values(translations)) {
    for (const key of uiKeys) assert.ok(locale.ui[key], `${locale.locale} missing ui.${key}`);
    for (const key of fieldKeys) assert.ok(locale.fields[key], `${locale.locale} missing fields.${key}`);
    for (const key of optionKeys) assert.ok(locale.options[key], `${locale.locale} missing options.${key}`);
    for (const key of ['tooLarge', 'tooComplex', 'accuracy']) assert.ok(locale.errors[key], `${locale.locale} missing errors.${key}`);
    for (const type of ['curve', 'arc', 'line']) {
      assert.ok(locale.segments[type].one && locale.segments[type].other, `${locale.locale} missing segment forms for ${type}`);
    }
    for (const sp of SPIRALS) {
      const message = locale.spirals[sp.id];
      assert.ok(message && message.name && message.formula && message.blurb, `${locale.locale} missing ${sp.id}`);
    }
  }
});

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

// The maximum-size limit keeps real settings computable, so simulate an engine limit to test error handling.
async function failGeometryAtTurns(page, spiralId, turns, code) {
  await page.evaluate(([id, at, errorCode]) => {
    const sp = SPIRALS.find(item => item.id === id);
    const gen = sp.gen;
    sp.gen = (p, tol) => {
      if (p.turns === at) throw new GeometryLimitError('Simulated limit', errorCode);
      return gen.call(sp, p, tol);
    };
  }, [spiralId, turns, code]);
}

const nextFrame = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));

test('site renders previews and restores changed settings from its URL', async t => {
  const { page, errors } = await openSite(t);
  assert.equal(await page.locator('.card').count(), 9);
  assert.equal(await page.locator('.card:not([hidden])').count(), 6);
  assert.equal(await page.locator('.card .preview path.sp').count(), 6);
  for (const name of ['Hyperbolic', 'Lituus', 'Euler / clothoid']) {
    assert.ok(await page.getByRole('article', { name, includeHidden: true }).isHidden(), `${name} should start hidden`);
  }

  const card = page.getByRole('article', { name: 'Archimedean' });
  const turns = card.getByRole('spinbutton', { name: 'Turns', exact: true });
  await turns.fill('2');
  await turns.press('Tab');
  await page.waitForFunction(() => location.hash.length > 1);
  await page.getByRole('button', { name: 'Show all' }).click();
  await page.reload({ waitUntil: 'domcontentloaded' });
  assert.equal(await turns.inputValue(), '2.00');
  assert.equal(await page.locator('.card .preview path.sp').count(), 9);

  await page.getByRole('button', { name: 'Hide all' }).click();
  assert.ok(await page.locator('#empty').isVisible());
  assert.ok(await page.getByRole('button', { name: 'Download all shown' }).isDisabled());
  await page.getByRole('navigation').getByRole('button', { name: 'Archimedean', exact: true }).click();
  assert.ok(await card.isVisible());
  assert.deepEqual(errors, []);
});

test('detects the browser language and maps Latin American Spanish separately', async t => {
  const { page } = await openSite(t, { locale: 'fr-FR', lang: null });
  assert.equal(await page.locator('html').getAttribute('lang'), 'fr');
  assert.equal(await page.locator('#languageSelect').inputValue(), 'fr');
  await page.close();

  const { page: spanishPage } = await openSite(t, { locale: 'es-MX', lang: null });
  assert.equal(await spanishPage.locator('html').getAttribute('lang'), 'es-419');
  assert.equal(await spanishPage.locator('#languageSelect').inputValue(), 'es-419');

  const { page: genericSpanishPage } = await openSite(t, { locale: 'es', lang: null });
  assert.equal(await genericSpanishPage.locator('html').getAttribute('lang'), 'es-ES');
});

test('all supported locales render without missing control labels or options', async t => {
  const { page } = await openSite(t);
  for (const localeId of Object.keys(translations)) {
    await page.locator('#languageSelect').selectOption(localeId);
    assert.equal(await page.locator('html').getAttribute('lang'), translations[localeId].locale);
    assert.equal(await page.locator('.card').count(), SPIRALS.length);
    const labels = await page.locator('#globalBar label, .card label').allTextContents();
    assert.ok(labels.length > 0 && labels.every(label => label.trim()), `${localeId} has an empty control label`);
    const optionTexts = await page.locator('select option').allTextContents();
    assert.ok(optionTexts.every(text => text.trim() && text !== 'undefined'), `${localeId} has a missing option label`);
  }
});

test('geometry-limit errors are translated in every supported locale', async t => {
  const { page } = await openSite(t);
  for (const [index, [localeId, locale]] of Object.entries(translations).entries()) {
    await page.locator('#languageSelect').selectOption(localeId);
    const card = page.getByRole('article', { name: locale.spirals.logarithmic.name });
    if (index === 0) {
      await failGeometryAtTurns(page, 'logarithmic', 7, 'tooLarge');
      const input = card.getByRole('spinbutton', { name: 'Turns', exact: true });
      await input.fill('7');
      await input.press('Tab');
    }
    const alert = card.getByRole('alert');
    await alert.waitFor({ state: 'visible', timeout: 5000 });
    assert.ok(Object.values(locale.errors).includes(await alert.textContent()), `${localeId} geometry error was not translated`);
  }
});

test('manual language choice persists in the URL without losing shared settings', async t => {
  const { page, errors } = await openSite(t);
  const card = page.getByRole('article', { name: 'Archimedean' });
  const turns = card.getByRole('spinbutton', { name: 'Turns', exact: true });
  await turns.fill('2');
  await turns.press('Tab');
  await page.waitForFunction(() => location.hash.length > 1);
  const sharedHash = await page.evaluate(() => location.hash);

  await page.locator('#languageSelect').selectOption('pt-BR');
  assert.equal(await page.locator('html').getAttribute('lang'), 'pt-BR');
  assert.equal(await page.locator('#pageTitle').textContent(), 'Gerador de espirais');
  assert.equal(await page.locator('#languageSelect').inputValue(), 'pt-BR');
  await page.waitForFunction(() => new URLSearchParams(location.search).get('lang') === 'pt-BR');
  assert.equal(await page.evaluate(() => location.hash), sharedHash);
  await page.reload({ waitUntil: 'domcontentloaded' });
  assert.equal(await page.locator('html').getAttribute('lang'), 'pt-BR');
  assert.equal(await page.getByRole('article', { name: 'Arquimediana' }).getByRole('spinbutton', { name: 'Voltas', exact: true }).inputValue(), '2.00');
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
  await page.getByRole('button', { name: 'Show all' }).click();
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
  await failGeometryAtTurns(page, 'logarithmic', 7, 'tooComplex');
  const input = card.getByRole('spinbutton', { name: 'Turns', exact: true });
  await input.fill('7');
  await input.press('Tab');
  const alert = card.getByRole('alert');
  await alert.waitFor({ state: 'visible', timeout: 5000 });
  assert.match(await alert.textContent(), /too complex/i);
  await card.getByRole('button', { name: 'Reset' }).click();
  await alert.waitFor({ state: 'hidden', timeout: 5000 });
  assert.deepEqual(errors, []);
});

test('turn limits follow the maximum size and previews stay centred on the spiral', async t => {
  const { page, errors } = await openSite(t);
  const card = page.getByRole('article', { name: 'Archimedean' });
  const turns = card.getByRole('spinbutton', { name: 'Turns', exact: true });
  const slider = card.getByRole('slider', { name: 'Turns', exact: true });
  assert.equal(await slider.getAttribute('max'), '40');

  const maxSize = page.locator('#globalBar').getByRole('spinbutton', { name: 'Maximum size' });
  await maxSize.fill('50');
  await maxSize.press('Tab');
  assert.equal(await slider.getAttribute('max'), '5');
  assert.equal(await turns.inputValue(), '5.00');

  for (const value of ['2', '2.25', '3.5', '5']) {
    await turns.fill(value);
    await turns.press('Tab');
    await nextFrame(page);
    const box = await card.locator('.preview svg').evaluate(svg => {
      const b = svg.viewBox.baseVal;
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    });
    assert.ok(Math.hypot(box.x, box.y) < 1e-3, `turns ${value}: preview centre moved to ${box.x}, ${box.y}`);
  }

  // At the limit the whole work area shows, with its edge, the spiral inside it, and a margin.
  const view = await card.locator('.preview svg').evaluate(svg => {
    const b = svg.viewBox.baseVal, area = svg.querySelector('rect.wa').getBBox(), path = svg.querySelector('path.sp').getBBox();
    return { b: [b.x, b.y, b.width, b.height], area: [area.x, area.y, area.width, area.height], path: [path.x, path.y, path.width, path.height] };
  });
  assert.deepEqual(view.area, [-25, -25, 50, 50]);
  assert.ok(view.b[0] < -25 && view.b[2] > 50 && view.b[2] < 56, `view ${view.b}`);
  const e = 1e-3;
  assert.ok(view.path[0] >= -25 - e && view.path[1] >= -25 - e && view.path[0] + view.path[2] <= 25 + e && view.path[1] + view.path[3] <= 25 + e, `path ${view.path}`);
  assert.deepEqual(errors, []);
});

test('the built, minified page works on its own', async t => {
  assert.ok(!/<script src=/.test(builtPage), 'scripts should be inlined');
  const { page, errors } = await openSite(t, { built: true, lang: 'de' });
  assert.equal(await page.locator('html').getAttribute('lang'), 'de');
  assert.equal(await page.locator('.card .preview path.sp').count(), 6);
  const card = page.getByRole('article', { name: 'Archimedisch' });
  const slider = card.getByRole('slider', { name: 'Umdrehungen', exact: true });
  assert.equal(await slider.getAttribute('max'), '40');
  const download = page.waitForEvent('download');
  await card.getByRole('button', { name: 'SVG herunterladen' }).click();
  assertSvg(await readSvg(page, await download));
  assert.deepEqual(errors, []);
});
