'use strict';

// Builds the published site. The scripts are minified and inlined, so the page and its code are
// one file that browsers can never mix up between deployments.
const fs = require('node:fs/promises');
const path = require('node:path');
const { minify } = require('terser');

const SITE = path.join(__dirname, '..', 'site');
const EXTERNAL = ['spiral-engine.js', 'translations.js'];

async function minifyScript(code, name) {
  // Top-level names stay unmangled because the page's scripts share them as globals.
  const result = await minify(code, { compress: true, mangle: true, format: { comments: false } });
  if (!result.code) throw new Error(`${name} produced no code`);
  if (/<\/script|<!--/i.test(result.code)) throw new Error(`${name} cannot be inlined safely`);
  return result.code;
}

async function buildPage(siteDir = SITE) {
  let html = await fs.readFile(path.join(siteDir, 'index.html'), 'utf8');
  for (const name of EXTERNAL) {
    const tag = `<script src="${name}"></script>`;
    if (!html.includes(tag)) throw new Error(`missing ${tag}`);
    const code = await minifyScript(await fs.readFile(path.join(siteDir, name), 'utf8'), name);
    html = html.replace(tag, () => `<script>${code}</script>`);
  }
  if (/<script src=/.test(html)) throw new Error('unexpected external script left in page');

  const inline = /<script>\r?\n([\s\S]*?)\r?\n<\/script>/.exec(html);
  if (!inline) throw new Error('missing page script');
  const code = await minifyScript(inline[1], 'page script');
  return html.slice(0, inline.index) + `<script>${code}</script>` + html.slice(inline.index + inline[0].length);
}

async function main() {
  const out = path.resolve(process.argv[2] || '_site');
  await fs.rm(out, { recursive: true, force: true });
  await fs.cp(SITE, out, { recursive: true, filter: src => !EXTERNAL.includes(path.basename(src)) });
  const html = await buildPage();
  await fs.writeFile(path.join(out, 'index.html'), html);
  console.log(`Built ${path.join(out, 'index.html')} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KiB)`);
}

if (require.main === module) main().catch(error => { console.error(error); process.exit(1); });

module.exports = { buildPage };
