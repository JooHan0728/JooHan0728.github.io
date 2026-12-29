/* 홈페이지 렌더러: data.json → 완성된 HTML 한 장.
 * 같은 파일을 두 곳에서 쓴다.
 *   - src/build.js (Node, GitHub Actions): index.html, en/index.html을 만든다.
 *   - admin/ 편집 화면(브라우저): 저장 전 미리보기와 저장할 HTML을 만든다.
 * 글자 칸은 "문자열"(두 언어 같음) 또는 {"ko": "...", "en": "..."}이다. 영문이 비면 국문을 쓴다.
 * 본문 표기: **굵게**, ((회색 글씨)). {count}는 그 절의 항목 수, {date}는 기준일로 바뀐다.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SiteRender = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var LANGS = ['ko', 'en'];
  var FONTS = 'https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans+KR:wght@400;500;600&family=Noto+Serif+KR:wght@500;700&display=swap';

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // 언어별 글자 꺼내기
  function tx(v, lang) {
    if (v == null) return '';
    if (typeof v === 'string') return v;
    var s = v[lang];
    if (s != null && String(s).trim() !== '') return String(s);
    return v.ko != null ? String(v.ko) : '';
  }

  // 본문 표기 → HTML (먼저 이스케이프)
  function inl(s) {
    return esc(s)
      .replace(/\*\*([\s\S]+?)\*\*/g, '<strong>$1</strong>')
      // ((회색)) — 안쪽에 괄호 한 겹까지 허용: (((2인 공저))) → <span>(2인 공저)</span>
      .replace(/\(\(((?:[^()]|\([^()]*\))+)\)\)/g, '<span class="mut">$1</span>')
      .replace(/\n/g, '<br>');
  }

  function groupsOf(block) {
    if (block.type === 'group') return [block];
    if (block.type === 'panel') return block.groups || [];
    return [];
  }

  // 절의 항목 수(표는 목록과 겹치므로 뺀다)
  function countRows(section) {
    var n = 0;
    (section.blocks || []).forEach(function (b) {
      groupsOf(b).forEach(function (g) {
        if (!g.table) n += (g.rows || []).length;
      });
    });
    return n;
  }

  function countLabel(unit, n, lang) {
    if (lang === 'ko') return n + (unit.ko || '');
    var w = unit.en;
    if (Array.isArray(w)) w = n === 1 ? w[0] : w[1];
    return w ? n + ' ' + w : String(n);
  }

  function renderRow(r, lang) {
    var d = tx(r.d, lang);
    var cls = 'yr' + (/\s/.test(d) && d.length > 14 ? ' yrw' : '');
    var s = tx(r.s, lang);
    return '<div class="row"><span class="' + cls + '">' + esc(d) + '</span><div>' + inl(tx(r.t, lang)) +
      (s ? '<div class="sub">' + inl(s) + '</div>' : '') + '</div></div>';
  }

  function renderTable(g, lang) {
    var h = '<div class="tw"><table class="t"><thead><tr>';
    (g.table || []).forEach(function (c) {
      h += '<th scope="col"' + (c.width ? ' style="width:' + esc(c.width) + '"' : '') + '>' + esc(tx(c.label, lang)) + '</th>';
    });
    h += '</tr></thead><tbody>';
    (g.rows || []).forEach(function (r) {
      h += '<tr><td class="yr">' + esc(tx(r.d, lang)) + '</td><td>' + inl(tx(r.t, lang)) + '</td><td class="mut">' + inl(tx(r.s, lang)) + '</td></tr>';
    });
    return h + '</tbody></table></div>';
  }

  function renderGroup(g, lang) {
    var h = '<div>';
    var title = tx(g.title, lang);
    if (title) h += '<h3 class="h3">' + esc(title) + '</h3>';
    var head = tx(g.head, lang);
    if (head) {
      var note = '';
      if (g.count_unit) note = countLabel(g.count_unit, (g.rows || []).length, lang);
      else if (g.head_note) note = tx(g.head_note, lang);
      h += '<div class="yh">' + esc(head) + (note ? '<span class="mut">' + esc(note) + '</span>' : '') + '</div>';
    }
    if (g.table) h += renderTable(g, lang);
    else (g.rows || []).forEach(function (r) { h += renderRow(r, lang); });
    return h + '</div>';
  }

  function renderSection(sec, lang) {
    var n = countRows(sec);
    var h = '<section id="' + esc(sec.id) + '" class="sec"><h2>' + esc(tx(sec.title, lang)) + '</h2><div class="bd">';
    (sec.blocks || []).forEach(function (b) {
      if (b.type === 'p') {
        h += '<p class="lead">' + inl(tx(b.text, lang).replace(/\{count\}/g, String(n))) + '</p>';
      } else if (b.type === 'group') {
        h += renderGroup(b, lang);
      } else if (b.type === 'panel') {
        h += '<div class="panel' + (b.tight ? ' tight' : '') + '">';
        var pt = tx(b.title, lang);
        if (pt) h += '<h3 class="h3">' + esc(pt) + '</h3>';
        (b.groups || []).forEach(function (g) { h += renderGroup(g, lang); });
        h += '</div>';
      }
    });
    return h + '</div></section>';
  }

  /* opts.root: 이 페이지에서 사이트 맨 위까지의 상대경로('' 또는 '../')
   * opts.preview: 편집 화면 미리보기면 true(언어 단추에 표시를 달아 둔다)
   * opts.asset: 이미지 경로 → 주소 함수(편집 화면에서 아직 올리지 않은 그림을 보여 줄 때) */
  function renderPage(data, lang, opts) {
    opts = opts || {};
    var root = opts.root || '';
    var asset = opts.asset || function (p) { return root + p; };
    var p = data.profile || {};
    var other = lang === 'ko' ? 'en' : 'ko';
    var otherHref = lang === 'ko' ? root + 'en/' : root;
    var langBtn = lang === 'ko' ? 'English' : '한국어';
    var langAria = lang === 'ko' ? 'View this page in English' : '한국어로 보기';
    var name = tx(p.name, lang);
    var intro = tx(p.intro, lang);
    var lw = (p.facts_label_width && p.facts_label_width[lang]) || 80;

    var h = '<!doctype html>\n<html lang="' + lang + '">\n<head>\n<meta charset="utf-8">\n' +
      '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
      '<title>' + esc(tx(data.page_title, lang)) + '</title>\n' +
      '<meta name="description" content="' + esc(intro) + '">\n' +
      '<link rel="alternate" hreflang="' + other + '" href="' + esc(otherHref) + '">\n' +
      '<link rel="preconnect" href="https://fonts.googleapis.com">\n' +
      '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n' +
      '<link rel="stylesheet" href="' + FONTS + '">\n' +
      '<link rel="stylesheet" href="' + root + 'assets/style.css">\n' +
      '</head>\n<body>\n';

    h += '<div id="top" class="page">\n';
    // 위 띠
    h += '<div class="topbar"><div class="wrap topbar-in">' +
      '<a href="#top" class="brand"><span class="brand-name">' + esc(name) + '</span><span class="brand-affil">' + esc(tx(p.brand_affil, lang)) + '</span></a>' +
      '<div class="topbar-r"><nav aria-label="' + esc(tx(data.ui && data.ui.nav_aria, lang)) + '" class="nav">';
    (data.sections || []).forEach(function (s) {
      h += '<a href="#' + esc(s.id) + '">' + esc(tx(s.nav || s.title, lang)) + '</a>';
    });
    h += '</nav><div class="tb-btns"><a class="lang" href="' + esc(otherHref) + '" lang="' + other + '" hreflang="' + other + '" aria-label="' + esc(langAria) + '"' +
      (opts.preview ? ' data-preview-lang="' + other + '"' : '') + '>' + langBtn + '</a>' +
      '<a class="login" href="' + esc(root) + 'admin/" rel="nofollow">' + (lang === 'ko' ? '로그인' : 'Log in') + '</a></div></div></div></div>\n';

    h += '<div class="wrap">\n';
    // 머리
    h += '<header class="hero"><div class="hero-l">' +
      '<p class="position">' + esc(tx(p.position, lang)) + '</p>' +
      '<h1>' + esc(name) + '</h1>' +
      '<p class="intro">' + inl(intro) + '</p>' +
      '<dl class="facts" style="grid-template-columns:' + lw + 'px minmax(0,1fr)">';
    (p.facts || []).forEach(function (f) {
      h += '<dt>' + esc(tx(f.label, lang)) + '</dt><dd>' + inl(tx(f.value, lang)) + '</dd>';
    });
    h += '</dl></div>';
    if (p.photo) h += '<img class="photo" src="' + esc(asset(p.photo)) + '" alt="' + esc(tx(p.photo_alt, lang)) + '">';
    h += '</header>\n';

    // 자격 카드
    var cards = data.credentials || [];
    if (cards.length) {
      h += '<div class="creds">';
      cards.forEach(function (c) {
        h += '<div class="cred">' +
          (c.logo ? '<img src="' + esc(asset(c.logo)) + '" alt="' + esc(tx(c.logo_alt, lang)) + '">' : '') +
          '<span class="cred-code">' + esc(c.code) + '</span>' +
          '<span class="cred-meta">' + esc([tx(c.date, lang), tx(c.org, lang)].filter(Boolean).join(' · ')) + '</span>' +
          '<span class="cred-name">' + esc(tx(c.name, lang)) + '</span></div>';
      });
      h += '</div>\n';
    }

    (data.sections || []).forEach(function (s) { h += renderSection(s, lang) + '\n'; });

    var foot = tx(data.footer, lang).replace(/\{date\}/g, data.as_of || '');
    h += '<footer class="foot">' + inl(foot) + '</footer>\n';
    h += '</div>\n</div>\n</body>\n</html>\n';
    return h;
  }

  return { LANGS: LANGS, tx: tx, inl: inl, esc: esc, countRows: countRows, renderPage: renderPage };
});
