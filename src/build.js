// src/data.json → index.html(국문), en/index.html(영문)
// 실행: node src/build.js   (GitHub Actions도 이 명령을 쓴다)
'use strict';
const fs = require('fs');
const path = require('path');
const R = require('./render.js');

const ROOT = path.resolve(__dirname, '..');
const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data.json'), 'utf8'));

const out = [
  ['index.html', R.renderPage(data, 'ko', { root: '' })],
  [path.join('en', 'index.html'), R.renderPage(data, 'en', { root: '../' })],
];
for (const [rel, html] of out) {
  const file = path.join(ROOT, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  if (old !== html) {
    fs.writeFileSync(file, html, 'utf8');
    console.log('wrote', rel, html.length);
  } else {
    console.log('same ', rel);
  }
}
