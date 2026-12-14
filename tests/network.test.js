const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'assets/css/styles.css'), 'utf8');
const pages = fs.readdirSync(root).filter((file) => file.endsWith('.html')).map((file) => fs.readFileSync(path.join(root, file), 'utf8'));

test('runtime pages and styles do not load external fonts or media', () => {
  assert.doesNotMatch(css, /@import\s+url\(['"]https?:/i);
  for (const html of pages) assert.doesNotMatch(html, /https?:\/\//i);
});
