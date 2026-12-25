// Opens the built film in headless Chromium, ready to be driven frame by frame.
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const dist = path.join(__dirname, '../dist');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

/** Value of a --name option on the command line. */
exports.arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? fallback : process.argv[i + 1];
};

exports.openFilm = async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  page.setDefaultTimeout(0);
  page.on('console', (m) => { if (!/GPU stall/.test(m.text())) console.log(`[page] ${m.text()}`); });
  page.on('pageerror', (e) => { console.error(e); process.exit(1); });
  // Serve the build straight from disk, so parallel runs need no ports.
  await page.route('https://film.test/**', (route) => {
    const name = new URL(route.request().url()).pathname;
    const file = path.join(dist, name === '/' ? 'index.html' : name);
    if (!fs.existsSync(file)) return route.fulfill({ status: 404 });
    return route.fulfill({ body: fs.readFileSync(file), contentType: TYPES[path.extname(file)] });
  });
  await page.goto('https://film.test/');
  await page.waitForFunction(() => window.film);
  await page.evaluate(() => { window.film.takeOver(); window.film.renderer.setHeight(1080); });
  return { browser, page };
};
