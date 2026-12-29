/* 홈페이지 편집 화면
 * 로그인 → src/data.json을 GitHub에서 읽기 → 고치기 → 저장(data.json과 국문·영문 HTML을 한 커밋으로)
 * 저장은 GitHub Git Data API로 한다. 저장 직전에 그사이 다른 곳에서 data.json이 바뀌었는지 확인한다.
 */
(function () {
  'use strict';
  var C = window.AdminCommon;
  var R = window.SiteRender;
  var app = document.getElementById('app');
  var DRAFT_KEY = 'sjh-admin-draft-v1';
  var DATA_PATH = 'src/data.json';

  var S = {
    vault: null, cfg: null, gh: null,
    headSha: null, dataSha: null,
    data: null, savedText: null, savedParts: {},
    sel: 'profile', filter: '', focusSearch: null,
    open: new WeakSet(), undo: [], uploads: {},
    busy: false, asOfAuto: true, snapArmed: false,
    banner: null, flash: null, preview: null
  };

  /* ---------- 작은 도구 ---------- */
  function el(tag, props) {
    var e = document.createElement(tag);
    if (props) {
      Object.keys(props).forEach(function (k) {
        var v = props[k];
        if (v == null || v === false) return;
        if (k === 'class') e.className = v;
        else if (k === 'text') e.textContent = v;
        else if (k === 'on') Object.keys(v).forEach(function (ev) { e.addEventListener(ev, v[ev]); });
        else if (k === 'style') e.style.cssText = v;
        else if (/^(aria-|data-)/.test(k) || k === 'role' || k === 'for' || k === 'autocomplete' || k === 'inputmode') e.setAttribute(k, v === true ? '' : v);
        else e[k] = v;
      });
    }
    for (var i = 2; i < arguments.length; i++) put(e, arguments[i]);
    return e;
  }
  function put(parent, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { put(parent, x); }); return; }
    parent.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
  function btn(label, fn, x) {
    x = x || {};
    return el('button', { type: 'button', class: 'btn' + (x.class ? ' ' + x.class : ''), disabled: !!x.disabled, title: x.title || null, 'aria-label': x.aria || null, on: { click: fn } }, label);
  }
  function card() { var c = el('div', { class: 'card' }); for (var i = 0; i < arguments.length; i++) put(c, arguments[i]); return c; }

  function ko(v) { return v == null ? '' : typeof v === 'string' ? v : (v.ko || ''); }
  function en(v) { return v == null || typeof v === 'string' ? '' : (v.en || ''); }
  function pack(k, e) { if (!e.trim() || e === k) return k; return { ko: k, en: e }; }
  function plain(s) { return String(s || '').replace(/\*\*/g, '').replace(/\(\(|\)\)/g, ''); }
  function dump(d) { return JSON.stringify(d, null, 1) + '\n'; }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function today() { var d = new Date(); return d.getFullYear() + '.' + pad(d.getMonth() + 1) + '.' + pad(d.getDate()); }
  function stamp() { var d = new Date(); return '' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds()); }
  function groupsOf(b) { return b.type === 'group' ? [b] : b.type === 'panel' ? (b.groups || []) : []; }
  function move(list, i, dir) { var j = i + dir; if (j < 0 || j >= list.length) return; var t = list[i]; list[i] = list[j]; list[j] = t; }
  function blankRow() { return { d: '', t: '' }; }
  function autoGrow(t) { t.style.height = 'auto'; t.style.height = (t.scrollHeight + 2) + 'px'; }
  function isDirty() { return !!S.data && dump(S.data) !== S.savedText; }
  function assetUrl(p) { return S.uploads[p] ? S.uploads[p].url : '../' + p; }
  function downloadText(name, text, type) {
    var a = el('a', { href: URL.createObjectURL(new Blob([text], { type: type || 'application/json' })), download: name });
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  /* ---------- 바뀐 곳 표시·되돌리기·초안 ---------- */
  function parts(d) {
    var o = { profile: JSON.stringify([d.profile, d.page_title]), creds: JSON.stringify(d.credentials), site: JSON.stringify([d.footer, d.ui]) };
    (d.sections || []).forEach(function (s) { o[s.id] = JSON.stringify(s); });
    return o;
  }
  var NAMES = { profile: '기본 정보', creds: '자격 카드', site: '사이트 설정' };
  function partName(id) {
    if (NAMES[id]) return NAMES[id];
    var s = (S.data.sections || []).filter(function (x) { return x.id === id; })[0];
    return s ? ko(s.title) : id;
  }
  function changedParts(d) {
    var now = parts(d);
    return Object.keys(now).filter(function (k) { return now[k] !== S.savedParts[k]; }).map(partName);
  }

  function snap() { S.undo.push(JSON.stringify(S.data)); if (S.undo.length > 60) S.undo.shift(); }
  function arm() { if (S.snapArmed) { snap(); S.snapArmed = false; } }
  function undo() {
    if (!S.undo.length) return;
    S.data = JSON.parse(S.undo.pop());
    S.open = new WeakSet();
    S.snapArmed = false;
    renderSide(); renderMain(); changed();
    note('한 단계 되돌렸습니다.');
  }
  // 구조를 바꾸는 동작(추가·삭제·이동)
  function op(fn) { return function () { snap(); fn(); renderSide(); renderMain(); changed(); }; }

  var tStatus, tDraft, tPrev, tFlash;
  function changed() {
    clearTimeout(tStatus); tStatus = setTimeout(updateStatus, 200);
    clearTimeout(tDraft); tDraft = setTimeout(saveDraft, 900);
    if (S.preview) { clearTimeout(tPrev); tPrev = setTimeout(refreshPreview, 500); }
  }
  function note(text) {
    S.flash = text; updateStatus();
    clearTimeout(tFlash); tFlash = setTimeout(function () { S.flash = null; updateStatus(); }, 4000);
  }

  function saveDraft() {
    if (!S.data || !S.cfg) return;
    try {
      if (!isDirty()) { localStorage.removeItem(DRAFT_KEY); return; }
      var ups = {}, total = 0;
      Object.keys(S.uploads).forEach(function (p) { if (!S.uploads[p].done) { ups[p] = S.uploads[p].b64; total += ups[p].length; } });
      if (total > 2500000) ups = {};
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ repo: S.cfg.owner + '/' + S.cfg.repo, base: S.dataSha, at: Date.now(), text: dump(S.data), uploads: ups }));
    } catch (e) { /* 저장 공간이 가득 차면 초안은 건너뜀 */ }
  }
  function readDraft() {
    try {
      var d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
      if (!d || d.repo !== S.cfg.owner + '/' + S.cfg.repo || d.text === S.savedText) return null;
      return d;
    } catch (e) { return null; }
  }
  function mimeOf(p) { return /\.svg$/i.test(p) ? 'image/svg+xml' : /\.png$/i.test(p) ? 'image/png' : /\.webp$/i.test(p) ? 'image/webp' : 'image/jpeg'; }
  function offerDraft() {
    var d = readDraft();
    if (!d) return;
    var when = new Date(d.at);
    var whenText = when.getMonth() + 1 + '월 ' + when.getDate() + '일 ' + pad(when.getHours()) + ':' + pad(when.getMinutes());
    var stale = d.base !== S.dataSha;
    S.banner = {
      kind: stale ? 'warn' : 'info',
      text: '저장하지 않고 남겨 둔 고친 내용이 있습니다(' + whenText + ').' +
        (stale ? ' 그 뒤에 홈페이지 내용이 다른 곳에서 바뀌었습니다. 불러오면 그 바뀐 내용을 덮어쓸 수 있으니, 먼저 내려받아 비교해 보세요.' : ''),
      actions: [
        ['불러오기', function () {
          snap();
          S.data = JSON.parse(d.text);
          Object.keys(d.uploads || {}).forEach(function (p) {
            var bytes = C.b64ToBytes(d.uploads[p]);
            S.uploads[p] = { b64: d.uploads[p], url: URL.createObjectURL(new Blob([bytes], { type: mimeOf(p) })) };
          });
          S.banner = null; renderSide(); renderMain(); changed();
          note('남겨 둔 내용을 불러왔습니다. 확인한 뒤 저장하세요.');
        }],
        ['내려받기', function () { downloadText('홈페이지_초안_' + stamp() + '.json', d.text); }],
        ['버리기', function () { localStorage.removeItem(DRAFT_KEY); S.banner = null; renderMain(); }]
      ]
    };
    renderMain();
  }

  /* ---------- 입력 칸 ---------- */
  var uid = 0;
  function field(label, obj, key, opt) {
    opt = opt || {};
    var id = 'f' + (++uid);
    var box = el('div', { class: 'f' });
    box.appendChild(el('div', { class: 'fl' }, el('label', { htmlFor: id, text: label }), opt.hint ? el('span', { class: 'hint', text: opt.hint }) : null));
    function mk(val, lang, ph) {
      var inp = opt.multi ? el('textarea', { rows: 1 }) : el('input', { type: 'text' });
      inp.value = val;
      inp.placeholder = ph || '';
      inp.lang = lang;
      if (opt.multi) inp.addEventListener('input', function () { autoGrow(inp); });
      return inp;
    }
    function done(v) {
      arm();
      if (opt.drop && (v === '' || v == null)) delete obj[key]; else obj[key] = v;
      if (opt.onChange) opt.onChange();
      changed();
    }
    if (opt.mono) {
      var m = mk(obj[key] == null ? '' : String(obj[key]), 'ko', opt.placeholder);
      m.id = id;
      m.addEventListener('input', function () { done(m.value); });
      box.appendChild(el('div', { class: 'one' }, m));
    } else {
      var a = mk(ko(obj[key]), 'ko', opt.placeholder || '');
      var b = mk(en(obj[key]), 'en', '비우면 국문과 같음');
      a.id = id;
      b.setAttribute('aria-label', label + ' (영문)');
      var h = function () { done(pack(a.value, b.value)); };
      a.addEventListener('input', h);
      b.addEventListener('input', h);
      box.appendChild(el('div', { class: 'two' },
        el('div', { class: 'lc' }, el('span', { class: 'tag', text: '국문' }), a),
        el('div', { class: 'lc' }, el('span', { class: 'tag en', text: 'English' }), b)));
    }
    return box;
  }

  /* ---------- 그림 ---------- */
  async function shrink(file, maxW) {
    var bmp = await createImageBitmap(file);
    var w = Math.min(maxW, bmp.width), h = Math.round(bmp.height * w / bmp.width);
    var cv = el('canvas', { width: w, height: h });
    cv.getContext('2d').drawImage(bmp, 0, 0, w, h);
    return new Promise(function (res) { cv.toBlob(res, 'image/jpeg', 0.88); });
  }
  function imageEditor(obj, key, kind) {
    var wrap = el('div', { class: 'img-ed' });
    var cur = obj[key];
    wrap.appendChild(cur ? el('img', { src: assetUrl(cur), alt: '', class: kind === 'photo' ? 'thumb photo' : 'thumb logo' }) : el('div', { class: 'thumb none', text: '그림 없음' }));
    var inp = el('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/svg+xml', class: 'vh' });
    inp.addEventListener('change', async function () {
      var f = inp.files && inp.files[0];
      if (!f) return;
      try {
        var blob = f, ext;
        if (kind === 'photo' && f.type !== 'image/svg+xml') { blob = await shrink(f, 720); ext = 'jpg'; }
        else {
          if (f.size > 1500000) { note('그림 파일이 너무 큽니다(1.5MB 이하로 줄여 주세요).'); return; }
          ext = f.type === 'image/svg+xml' ? 'svg' : f.type === 'image/png' ? 'png' : f.type === 'image/webp' ? 'webp' : 'jpg';
        }
        var bytes = new Uint8Array(await blob.arrayBuffer());
        var path = 'assets/uploads/' + stamp() + '-' + (kind === 'photo' ? 'photo' : 'logo') + '.' + ext;
        S.uploads[path] = { b64: C.bytesToB64(bytes), url: URL.createObjectURL(blob) };
        snap();
        obj[key] = path;
        renderMain(); changed();
        note('그림을 바꿨습니다. 저장해야 홈페이지에 올라갑니다.');
      } catch (e) {
        note('그림을 읽지 못했습니다: ' + (e.message || e));
      }
    });
    var acts = el('div', { class: 'acts' }, el('label', { class: 'btn' }, kind === 'photo' ? '사진 바꾸기' : '로고 바꾸기', inp));
    if (kind !== 'photo' && cur) acts.appendChild(btn('로고 빼기', op(function () { obj[key] = ''; })));
    wrap.appendChild(acts);
    return wrap;
  }

  /* ---------- 목록 ---------- */
  function match(r) {
    if (!S.filter) return true;
    var q = S.filter.toLowerCase();
    return [r.d, r.t, r.s].some(function (v) { return (ko(v) + ' ' + en(v)).toLowerCase().indexOf(q) >= 0; });
  }
  function rowSummary(r) {
    return [
      el('span', { class: 'rd', text: ko(r.d) || '　' }),
      el('span', { class: 'rt' }, plain(ko(r.t)) || el('em', { text: '(빈 항목 — 눌러서 채우세요)' }),
        ko(r.s) ? el('span', { class: 'rs', text: plain(ko(r.s)) }) : null)
    ];
  }
  function toggle(r) { if (S.open.has(r)) S.open.delete(r); else S.open.add(r); renderMain(); }

  function rowItem(g, i, labels) {
    var r = g.rows[i];
    var isOpen = S.open.has(r);
    var li = el('li', { class: 'ri' + (isOpen ? ' open' : '') });
    var head = el('button', { type: 'button', class: 'rh', 'aria-expanded': String(isOpen), on: { click: function () { toggle(r); } } }, rowSummary(r));
    li.appendChild(head);
    if (isOpen) {
      var upd = function () { head.replaceChildren(); put(head, rowSummary(r)); };
      li.appendChild(el('div', { class: 'rb' },
        field(labels[0], r, 'd', { onChange: upd }),
        field(labels[1], r, 't', { multi: true, onChange: upd, hint: '**굵게** 쓰려면 별표 두 개로 감싸기' }),
        field(labels[2], r, 's', { multi: true, onChange: upd, drop: true, hint: labels[3] || '' }),
        el('div', { class: 'acts' },
          btn('↑ 위로', op(function () { move(g.rows, i, -1); }), { disabled: i === 0 || !!S.filter }),
          btn('↓ 아래로', op(function () { move(g.rows, i, 1); }), { disabled: i === g.rows.length - 1 || !!S.filter }),
          btn('+ 바로 아래에 새 항목', op(function () { var n = blankRow(); g.rows.splice(i + 1, 0, n); S.open.add(n); })),
          el('span', { class: 'sp' }),
          btn('접기', function () { toggle(r); }),
          btn('이 항목 삭제', op(function () { g.rows.splice(i, 1); note('항목을 지웠습니다. 잘못 지웠으면 위의 「되돌리기」를 누르세요.'); }), { class: 'danger' }))));
    }
    return li;
  }

  function newGroupLike(t) {
    var g = { head: '', rows: [] };
    if (t && t.count_unit) g.count_unit = JSON.parse(JSON.stringify(t.count_unit));
    return g;
  }

  function groupEditor(g, ctx) {
    var rows = g.rows || (g.rows = []);
    var vis = [];
    rows.forEach(function (r, i) { if (match(r)) vis.push(i); });
    if (S.filter && !vis.length) return null;
    var labels = g.table
      ? [ko(g.table[0].label) || '날짜', ko(g.table[1].label) || '내용', ko(g.table[2].label) || '설명', '표의 셋째 칸']
      : ['날짜·구분', '내용', '설명', '내용 아래 작은 회색 글씨(없으면 비움)'];
    var box = el('div', { class: 'grp' });
    var hd = el('div', { class: 'gh' });
    if ('title' in g) hd.appendChild(field('소제목', g, 'title'));
    if ('head' in g) hd.appendChild(field(g.count_unit ? '묶음 이름(예: 연도)' : '묶음 이름', g, 'head', { onChange: renderSide }));
    if ('head_note' in g) hd.appendChild(field('묶음 이름 옆 작은 글씨', g, 'head_note'));
    box.appendChild(hd);
    var meta = el('div', { class: 'gm' },
      el('span', { class: 'count', text: rows.length + '개 항목' + (S.filter ? ' 중 ' + vis.length + '개 찾음' : '') + (g.count_unit ? ' · 개수는 홈페이지에 저절로 표시됩니다' : '') }),
      el('span', { class: 'sp' }),
      !S.filter ? btn('+ 새 항목(맨 위)', op(function () { var n = blankRow(); rows.unshift(n); S.open.add(n); }), { class: 'primary-ghost' }) : null);
    if (ctx && !S.filter) {
      meta.appendChild(btn('묶음 ↑', op(function () { move(ctx.list, ctx.index, -1); }), { disabled: ctx.index === 0, aria: '묶음을 위로' }));
      meta.appendChild(btn('묶음 ↓', op(function () { move(ctx.list, ctx.index, 1); }), { disabled: ctx.index === ctx.list.length - 1, aria: '묶음을 아래로' }));
      meta.appendChild(btn('묶음 삭제', op(function () { ctx.list.splice(ctx.index, 1); note('묶음을 지웠습니다. 잘못 지웠으면 「되돌리기」를 누르세요.'); }), { class: 'danger' }));
    }
    box.appendChild(meta);
    if (g.table) box.appendChild(el('p', { class: 'tip', text: '이 표는 아래 「연도별 전체 목록」과 따로 들어 있습니다. 논문을 더하거나 고칠 때 두 곳을 같이 고쳐 주세요.' }));
    var ul = el('ul', { class: 'rows' });
    vis.forEach(function (i) { ul.appendChild(rowItem(g, i, labels)); });
    if (!rows.length) ul.appendChild(el('li', { class: 'empty', text: 'title' in g && !('head' in g) ? '제목만 있는 칸입니다. 항목을 넣으면 제목 아래에 나옵니다.' : '항목이 없습니다.' }));
    box.appendChild(ul);
    return box;
  }

  /* ---------- 화면별 내용 ---------- */
  function profileView() {
    var p = S.data.profile;
    var facts = p.facts || (p.facts = []);
    var fl = el('div', { class: 'stack' });
    facts.forEach(function (f, i) {
      fl.appendChild(el('div', { class: 'sub-card' },
        field('항목 이름', f, 'label'), field('내용', f, 'value', { multi: true }),
        el('div', { class: 'acts' },
          btn('↑', op(function () { move(facts, i, -1); }), { disabled: i === 0, aria: '위로' }),
          btn('↓', op(function () { move(facts, i, 1); }), { disabled: i === facts.length - 1, aria: '아래로' }),
          el('span', { class: 'sp' }),
          btn('삭제', op(function () { facts.splice(i, 1); }), { class: 'danger' }))));
    });
    return [
      el('h2', { text: '기본 정보' }),
      card(field('이름', p, 'name'), field('위 띠의 소속', p, 'brand_affil'), field('직함', p, 'position'),
        field('소개 글', p, 'intro', { multi: true })),
      card(el('h3', { text: '이름 아래 요약' }), fl, btn('+ 요약 항목 추가', op(function () { facts.push({ label: '', value: '' }); }), { class: 'primary-ghost' })),
      card(el('h3', { text: '사진' }), imageEditor(p, 'photo', 'photo'),
        el('p', { class: 'tip', text: '사진은 올릴 때 가로 720픽셀로 줄여 저장합니다. 세로로 긴(3:4) 사진이 잘 맞습니다.' }),
        field('사진 설명(화면을 못 보는 분께 읽어 주는 글)', p, 'photo_alt')),
      card(field('브라우저 탭에 뜨는 제목', S.data, 'page_title'))
    ];
  }

  function credsView() {
    var cs = S.data.credentials || (S.data.credentials = []);
    var list = el('div', { class: 'stack' });
    cs.forEach(function (c, i) {
      list.appendChild(card(
        el('div', { class: 'cred-row' }, imageEditor(c, 'logo', 'logo'),
          el('div', { class: 'grow' },
            el('div', { class: 'pair' }, field('약칭', c, 'code', { mono: true }), field('취득 연월', c, 'date', { mono: true, placeholder: '예: 2023.08' })),
            field('발급 기관', c, 'org'), field('자격 이름', c, 'name'), field('로고 설명', c, 'logo_alt'))),
        el('div', { class: 'acts' },
          btn('↑ 앞으로', op(function () { move(cs, i, -1); }), { disabled: i === 0 }),
          btn('↓ 뒤로', op(function () { move(cs, i, 1); }), { disabled: i === cs.length - 1 }),
          el('span', { class: 'sp' }),
          btn('이 자격 삭제', op(function () { cs.splice(i, 1); }), { class: 'danger' }))));
    });
    return [
      el('h2', { text: '자격 카드' }),
      el('p', { class: 'tip', text: '이름 아래에 로고와 함께 가로로 놓이는 국제 자격입니다.' }),
      list,
      btn('+ 자격 추가', op(function () { cs.push({ code: '', date: '', org: '', name: '', logo: '', logo_alt: '' }); }), { class: 'primary-ghost' })
    ];
  }

  function sectionView(sec) {
    var out = [el('h2', { text: ko(sec.title) })];
    out.push(card(el('div', { class: 'pair' }, field('절 제목', sec, 'title', { onChange: renderSide }), field('위 메뉴에 뜨는 이름', sec, 'nav'))));
    var search = el('input', {
      type: 'search', class: 'search', placeholder: '이 절에서 찾기(제목·학술지·연도 등)', value: S.filter, 'aria-label': '이 절에서 찾기',
      on: { input: function (e) { S.filter = e.target.value; S.focusSearch = e.target.selectionStart; renderMain(); } }
    });
    out.push(el('div', { class: 'searchbar' }, search, S.filter ? el('span', { class: 'hint', text: '찾는 동안에는 순서를 바꿀 수 없습니다.' }) : null));
    (sec.blocks || []).forEach(function (b) {
      if (b.type === 'p') {
        if (!S.filter) out.push(card(field('소개 문장', b, 'text', { multi: true, hint: b.text && /\{count\}/.test(ko(b.text) + en(b.text)) ? '{count} 자리에 항목 수가 저절로 들어갑니다' : '' })));
      } else if (b.type === 'group') {
        var ge = groupEditor(b, null);
        if (ge) out.push(ge);
      } else if (b.type === 'panel') {
        var pbox = el('div', { class: 'panel-ed' });
        if ('title' in b && !S.filter) pbox.appendChild(field('묶음들의 제목', b, 'title'));
        var heads = b.groups.some(function (g) { return 'head' in g; });
        if (heads && !S.filter) {
          pbox.appendChild(el('div', { class: 'gm' }, el('span', { class: 'sp' }),
            btn('+ 묶음 추가(맨 위)', op(function () { b.groups.unshift(newGroupLike(b.groups[0])); }), { class: 'primary-ghost', title: '예: 새 연도' })));
        }
        b.groups.forEach(function (g, gi) {
          var x = groupEditor(g, { list: b.groups, index: gi });
          if (x) pbox.appendChild(x);
        });
        out.push(pbox);
      }
    });
    if (S.filter && out.length <= 3) out.push(el('p', { class: 'empty', text: '「' + S.filter + '」이(가) 들어간 항목이 없습니다.' }));
    return out;
  }

  function siteView() {
    var d = S.data;
    var chk = el('input', { type: 'checkbox', checked: S.asOfAuto, id: 'asof-auto', on: { change: function (e) { S.asOfAuto = e.target.checked; changed(); } } });
    var acc = { id: '', pw: '', pw2: '' };
    var accOut = el('p', { class: 'tip', 'aria-live': 'polite' });
    var idI = el('input', { type: 'text', autocomplete: 'username', on: { input: function (e) { acc.id = e.target.value; } } });
    var pwI = el('input', { type: 'password', autocomplete: 'new-password', on: { input: function (e) { acc.pw = e.target.value; } } });
    var pw2I = el('input', { type: 'password', autocomplete: 'new-password', on: { input: function (e) { acc.pw2 = e.target.value; } } });
    var accBtn = btn('아이디·비밀번호 바꾸기', async function () {
      if (acc.id.trim().length < 3) { accOut.textContent = '아이디는 3자 이상으로 정해 주세요.'; return; }
      if (acc.pw.length < 10) { accOut.textContent = '비밀번호는 10자 이상으로 정해 주세요(길수록 안전합니다).'; return; }
      if (acc.pw !== acc.pw2) { accOut.textContent = '비밀번호 두 칸이 서로 다릅니다.'; return; }
      accBtn.disabled = true; accOut.textContent = '바꾸는 중…';
      try {
        var v = await C.seal(S.cfg, acc.id, acc.pw);
        var cur = await S.gh.file('admin/vault.json');
        await S.gh.putFile('admin/vault.json', JSON.stringify(v, null, 1) + '\n', '편집 화면 로그인 정보 변경', cur && cur.sha);
        S.vault = v;
        idI.value = pwI.value = pw2I.value = '';
        accOut.textContent = '바꿨습니다. 1~2분 뒤부터 새 아이디·비밀번호로 로그인합니다(그 전에는 예전 것이 통할 수 있습니다).';
      } catch (e) {
        accOut.textContent = '바꾸지 못했습니다: ' + C.explain(e);
      }
      accBtn.disabled = false;
    }, { class: 'primary' });

    var imp = el('input', { type: 'file', accept: 'application/json,.json', class: 'vh' });
    imp.addEventListener('change', async function () {
      var f = imp.files && imp.files[0];
      if (!f) return;
      try {
        var j = JSON.parse(await f.text());
        if (!j || !Array.isArray(j.sections) || !j.profile) throw new Error('홈페이지 내용 파일이 아닙니다.');
        snap(); S.data = j; S.open = new WeakSet(); renderSide(); renderMain(); changed();
        note('파일 내용을 불러왔습니다. 확인한 뒤 저장하세요.');
      } catch (e) { note('불러오지 못했습니다: ' + e.message); }
    });

    return [
      el('h2', { text: '사이트 설정·계정' }),
      card(el('h3', { text: '기준일과 바닥글' }),
        field('기준일', d, 'as_of', { mono: true, placeholder: '예: 2026.12.21' }),
        el('label', { class: 'check', for: 'asof-auto' }, chk, ' 저장할 때 기준일을 그날 날짜로 바꾸기'),
        field('바닥글', d, 'footer', { multi: true, hint: '{date} 자리에 기준일이 들어갑니다' })),
      card(el('h3', { text: '아이디·비밀번호 바꾸기' }),
        el('p', { class: 'tip', text: '다른 사람이 짐작하기 어려운 긴 비밀번호(12자 이상, 단어 여러 개)를 권합니다.' }),
        el('div', { class: 'form' },
          el('label', {}, '새 아이디', idI), el('label', {}, '새 비밀번호', pwI), el('label', {}, '새 비밀번호 한 번 더', pw2I)),
        el('div', { class: 'acts' }, accBtn), accOut),
      card(el('h3', { text: '백업' }),
        el('p', { class: 'tip', text: '지금 화면의 내용을 파일 하나로 받아 둘 수 있습니다. 받은 파일을 다시 불러오면 그 상태로 돌아갑니다(불러온 뒤 저장해야 홈페이지에 반영).' }),
        el('div', { class: 'acts' },
          btn('내용 파일 내려받기', function () { downloadText('홈페이지_내용_' + stamp() + '.json', dump(S.data)); }),
          el('label', { class: 'btn' }, '내용 파일 불러오기', imp))),
      card(el('h3', { text: '연결 정보' }),
        el('dl', { class: 'info' },
          el('dt', { text: '저장소' }), el('dd', { text: S.cfg.owner + '/' + S.cfg.repo + ' (' + (S.cfg.branch || 'main') + ')' }),
          el('dt', { text: '마지막으로 읽은 판' }), el('dd', { class: 'mono', text: (S.headSha || '').slice(0, 7) }),
          el('dt', { text: '토큰 바꾸기' }), el('dd', {}, '토큰이 만료되면 ', el('a', { href: 'setup.html', text: '설정 화면' }), '에서 새 토큰과 아이디·비밀번호를 다시 넣습니다.')))
    ];
  }

  /* ---------- 화면 틀 ---------- */
  function navList() {
    var items = [['profile', '기본 정보', null], ['creds', '자격 카드', (S.data.credentials || []).length]];
    (S.data.sections || []).forEach(function (s) { items.push([s.id, ko(s.title), R.countRows(s)]); });
    items.push(['site', '사이트 설정·계정', null]);
    return items;
  }
  function renderSide() {
    var side = document.getElementById('side');
    if (!side) return;
    var now = parts(S.data);
    side.replaceChildren();
    navList().forEach(function (it) {
      var dirty = now[it[0]] !== undefined && now[it[0]] !== S.savedParts[it[0]];
      side.appendChild(el('button', {
        type: 'button', class: 'nv' + (S.sel === it[0] ? ' on' : ''), 'aria-current': S.sel === it[0] ? 'page' : null,
        on: { click: function () { S.sel = it[0]; S.filter = ''; if (S.banner && S.banner.kind === 'ok') S.banner = null; renderSide(); renderMain(); window.scrollTo(0, 0); } }
      }, el('span', { class: 'nv-t', text: it[1] }),
        it[2] != null ? el('span', { class: 'nv-c', text: String(it[2]) }) : null,
        dirty ? el('span', { class: 'dot', title: '저장 안 한 변경', 'aria-label': '저장 안 한 변경' }) : null));
    });
  }

  function renderBanner() {
    if (!S.banner) return null;
    var b = S.banner;
    return el('div', { class: 'banner ' + (b.kind || 'info'), role: 'status' },
      el('p', { text: b.text }),
      b.link ? el('p', {}, el('a', { href: b.link[1], target: '_blank', rel: 'noopener', text: b.link[0] })) : null,
      el('div', { class: 'acts' }, (b.actions || []).map(function (a) { return btn(a[0], a[1]); }),
        btn('닫기', function () { S.banner = null; renderMain(); }, { class: 'ghost' })));
  }

  function renderMain() {
    var main = document.getElementById('main');
    if (!main) return;
    var content;
    if (S.sel === 'profile') content = profileView();
    else if (S.sel === 'creds') content = credsView();
    else if (S.sel === 'site') content = siteView();
    else {
      var sec = (S.data.sections || []).filter(function (s) { return s.id === S.sel; })[0];
      content = sec ? sectionView(sec) : [el('p', { text: '없는 절입니다.' })];
    }
    main.replaceChildren();
    put(main, renderBanner());
    put(main, content);
    requestAnimationFrame(function () {
      main.querySelectorAll('textarea').forEach(autoGrow);
      if (S.focusSearch != null) {
        var s = main.querySelector('.search');
        if (s) { s.focus(); try { s.setSelectionRange(S.focusSearch, S.focusSearch); } catch (e) { /* 무시 */ } }
        S.focusSearch = null;
      }
    });
  }

  function updateStatus() {
    var st = document.getElementById('status');
    if (!st) return;
    var dirty = isDirty();
    st.textContent = S.busy ? '저장하는 중…' : S.flash ? S.flash : dirty ? '저장하지 않은 변경이 있습니다' : '모두 저장됨';
    st.className = 'status' + (dirty && !S.busy && !S.flash ? ' dirty' : '');
    var sv = document.getElementById('save');
    if (sv) sv.disabled = S.busy || !dirty;
    var ud = document.getElementById('undo');
    if (ud) ud.disabled = S.busy || !S.undo.length;
    renderSide();
  }

  function renderShell() {
    app.replaceChildren(
      el('header', { class: 'bar' },
        el('div', { class: 'bar-l' }, el('strong', { class: 'logo', text: '홈페이지 편집' }), el('span', { id: 'status', class: 'status', 'aria-live': 'polite' })),
        el('div', { class: 'bar-r' },
          el('button', { type: 'button', id: 'undo', class: 'btn', on: { click: undo } }, '되돌리기'),
          btn('미리보기', function () { openPreview('ko'); }),
          el('button', { type: 'button', id: 'save', class: 'btn primary', on: { click: save } }, '저장하기'),
          el('a', { href: '../', target: '_blank', rel: 'noopener', class: 'btn ghost', text: '홈페이지 보기' }),
          btn('로그아웃', logout, { class: 'ghost' }))),
      el('div', { class: 'layout' }, el('nav', { id: 'side', class: 'side', 'aria-label': '편집할 곳' }), el('main', { id: 'main', class: 'main' })));
    app.addEventListener('focusin', function (e) { if (e.target.matches && e.target.matches('#main input[type=text], #main textarea')) S.snapArmed = true; });
    renderSide(); renderMain(); updateStatus();
  }

  /* ---------- 미리보기 ---------- */
  function previewData() { var d = JSON.parse(dump(S.data)); if (S.asOfAuto && isDirty()) d.as_of = today(); return d; }
  function openPreview(lang) {
    closePreview();
    S.preview = { lang: lang || 'ko' };
    var fr = el('iframe', { class: 'pv-frame', title: '홈페이지 미리보기' });
    var bk = btn('국문', function () { setLang('ko'); }), be = btn('English', function () { setLang('en'); });
    function setLang(l) { S.preview.lang = l; bk.className = 'btn' + (l === 'ko' ? ' on' : ''); be.className = 'btn' + (l === 'en' ? ' on' : ''); refreshPreview(true); }
    var ov = el('div', { class: 'pv', role: 'dialog', 'aria-modal': 'true', 'aria-label': '미리보기' },
      el('div', { class: 'pv-bar' }, el('strong', { text: '미리보기' }), el('span', { class: 'hint', text: '저장하기 전 모습입니다' }), bk, be, el('span', { class: 'sp' }), btn('닫기', closePreview, { class: 'primary' })),
      fr);
    S.preview.setLang = setLang;
    document.body.appendChild(ov);
    document.body.classList.add('noscroll');
    setLang(S.preview.lang);
    S.preview.esc = function (e) { if (e.key === 'Escape') closePreview(); };
    document.addEventListener('keydown', S.preview.esc);
  }
  function closePreview() {
    var ov = document.querySelector('.pv');
    if (ov) ov.remove();
    document.body.classList.remove('noscroll');
    if (S.preview && S.preview.esc) document.removeEventListener('keydown', S.preview.esc);
    S.preview = null;
  }
  function refreshPreview(top) {
    if (!S.preview) return;
    var fr = document.querySelector('.pv-frame');
    if (!fr) return;
    var y = 0;
    try { y = top ? 0 : fr.contentWindow.scrollY; } catch (e) { y = 0; }
    fr.onload = function () {
      try {
        var doc = fr.contentDocument;
        fr.contentWindow.scrollTo(0, y);
        doc.addEventListener('click', function (ev) {
          var a = ev.target.closest && ev.target.closest('a');
          if (!a) return;
          ev.preventDefault();
          var pl = a.getAttribute('data-preview-lang');
          var href = a.getAttribute('href') || '';
          if (pl) S.preview.setLang(pl);
          else if (href.charAt(0) === '#') { var t = doc.getElementById(href.slice(1)) || doc.body; t.scrollIntoView(); }
        });
      } catch (e) { /* 무시 */ }
    };
    fr.srcdoc = R.renderPage(previewData(), S.preview.lang, { root: '../', preview: true, asset: assetUrl });
  }

  /* ---------- 저장 ---------- */
  function cleaned() {
    var d = JSON.parse(dump(S.data));
    (d.sections || []).forEach(function (s) {
      (s.blocks || []).forEach(function (b) {
        groupsOf(b).forEach(function (g) {
          g.rows = (g.rows || []).filter(function (r) { return ko(r.d) || ko(r.t) || ko(r.s) || en(r.t) || en(r.d); });
          g.rows.forEach(function (r) { if (r.s === '') delete r.s; });
        });
      });
    });
    if (S.asOfAuto) d.as_of = today();
    return d;
  }

  async function commitFiles(files, message) {
    for (var attempt = 0; attempt < 3; attempt++) {
      var head = await S.gh.headSha();
      if (head !== S.headSha) {
        var cur = await S.gh.file(DATA_PATH, head);
        if (!cur || cur.sha !== S.dataSha) { var ce = new Error('conflict'); ce.conflict = true; throw ce; }
      }
      var c = await S.gh.commit(head);
      var tree = await S.gh.createTree(c.tree.sha, files.map(function (f) {
        return f.sha ? { path: f.path, mode: '100644', type: 'blob', sha: f.sha } : { path: f.path, mode: '100644', type: 'blob', content: f.content };
      }));
      var nc = await S.gh.createCommit(message, tree.sha, [head]);
      try {
        await S.gh.moveBranch(nc.sha);
        return nc.sha;
      } catch (e) {
        if (e.status === 422 || e.status === 409) continue; // 그사이 다른 커밋이 들어옴 → 다시
        throw e;
      }
    }
    throw new Error('다른 저장과 계속 겹쳤습니다. 잠시 뒤 다시 눌러 주세요.');
  }

  async function save() {
    if (S.busy || !isDirty()) return;
    var d = cleaned();
    var text = dump(d);
    S.busy = true; S.banner = null; renderMain(); updateStatus();
    try {
      var files = [
        { path: DATA_PATH, content: text },
        { path: 'index.html', content: R.renderPage(d, 'ko', { root: '' }) },
        { path: 'en/index.html', content: R.renderPage(d, 'en', { root: '../' }) }
      ];
      var ups = Object.keys(S.uploads).filter(function (p) { return !S.uploads[p].done && text.indexOf('"' + p + '"') >= 0; });
      for (var i = 0; i < ups.length; i++) {
        var b = await S.gh.createBlobB64(S.uploads[ups[i]].b64);
        files.push({ path: ups[i], sha: b.sha });
      }
      var what = changedParts(d);
      var newHead = await commitFiles(files, '편집 화면에서 수정: ' + (what.length ? what.join(', ') : '기준일'));
      S.headSha = newHead;
      S.dataSha = await C.gitBlobSha(text);
      ups.forEach(function (p) { S.uploads[p].done = true; });
      S.data = d;
      S.savedText = text;
      S.savedParts = parts(d);
      S.open = new WeakSet();
      try { localStorage.removeItem(DRAFT_KEY); } catch (e) { /* 무시 */ }
      S.banner = { kind: 'ok', text: '저장했습니다(' + (what.join(', ') || '기준일') + '). 홈페이지에는 1~2분 뒤에 반영됩니다. 바로 열어 보면 예전 모습이 보일 수 있으니 잠시 뒤 새로고침하세요.', link: ['홈페이지 열기', '../'] };
      S.busy = false;
      renderSide(); renderMain(); updateStatus();
      if (S.preview) refreshPreview();
    } catch (e) {
      S.busy = false;
      if (e.conflict) {
        S.banner = {
          kind: 'warn',
          text: '저장하지 못했습니다. 이 화면을 연 뒤에 다른 곳(다른 창이나 GitHub)에서 홈페이지 내용이 먼저 바뀌었습니다. 지금 고친 내용을 파일로 받아 둔 뒤 「새로 불러오기」를 눌러 최신 내용에서 다시 고쳐 주세요.',
          actions: [
            ['고친 내용 내려받기', function () { downloadText('홈페이지_고친내용_' + stamp() + '.json', dump(S.data)); }],
            ['새로 불러오기', reload]
          ]
        };
      } else {
        S.banner = { kind: 'warn', text: '저장하지 못했습니다: ' + C.explain(e) + ' 고친 내용은 이 브라우저에 남아 있습니다.' };
      }
      renderMain(); updateStatus();
    }
  }

  async function reload() {
    S.banner = null;
    try {
      await load();
      renderSide(); renderMain(); updateStatus();
      note('최신 내용을 불러왔습니다.');
    } catch (e) {
      S.banner = { kind: 'warn', text: '불러오지 못했습니다: ' + C.explain(e) };
      renderMain();
    }
  }

  /* ---------- 로그인 ---------- */
  async function load() {
    S.headSha = await S.gh.headSha();
    var f = await S.gh.file(DATA_PATH, S.headSha);
    if (!f) throw new Error('src/data.json 파일을 찾지 못했습니다.');
    S.dataSha = f.sha;
    S.data = JSON.parse(f.text);
    S.savedText = dump(S.data);
    S.savedParts = parts(S.data);
    S.undo = [];
    S.open = new WeakSet();
  }

  function logout() {
    saveDraft();
    closePreview();
    S.cfg = null; S.gh = null; S.data = null; S.savedText = null; S.undo = []; S.banner = null;
    showLogin('로그아웃했습니다. 저장하지 않은 내용은 이 브라우저에 남겨 두었습니다.', true);
  }

  async function startEditing(cfg) {
    S.cfg = cfg;
    S.gh = C.GitHub(cfg);
    app.replaceChildren(el('p', { class: 'boot', text: '홈페이지 내용을 불러오는 중…' }));
    try {
      await S.gh.repoInfo();
      await load();
    } catch (e) {
      S.cfg = null; S.gh = null;
      showLogin(C.explain(e));
      return;
    }
    S.sel = 'profile';
    renderShell();
    offerDraft();
  }

  async function showLogin(msg, calm) {
    if (!S.vault) {
      try {
        var r = await fetch('vault.json', { cache: 'no-store' });
        if (r.status === 404) {
          app.replaceChildren(el('div', { class: 'login' }, el('h1', { text: '홈페이지 편집' }),
            el('p', { text: '아직 로그인 설정이 되어 있지 않습니다.' }),
            el('p', {}, el('a', { class: 'btn primary', href: 'setup.html', text: '처음 설정하기' }))));
          return;
        }
        if (!r.ok) throw new Error('HTTP ' + r.status);
        S.vault = await r.json();
      } catch (e) {
        app.replaceChildren(el('div', { class: 'login' }, el('h1', { text: '홈페이지 편집' }), el('p', { class: 'err', text: '로그인 정보를 읽지 못했습니다: ' + (e.message || e) })));
        return;
      }
    }
    var out = el('p', { class: msg && !calm ? 'err' : 'tip', 'aria-live': 'polite', text: msg || '' });
    var idI = el('input', { type: 'text', name: 'username', autocomplete: 'username', required: true, autofocus: true });
    var pwI = el('input', { type: 'password', name: 'password', autocomplete: 'current-password', required: true });
    var go = el('button', { type: 'submit', class: 'btn primary wide' }, '로그인');
    var form = el('form', { class: 'login', on: {
      submit: async function (e) {
        e.preventDefault();
        go.disabled = true; out.className = 'tip'; out.textContent = '확인하는 중…';
        var cfg = null;
        try { cfg = await C.unseal(S.vault, idI.value, pwI.value); } catch (x) { out.className = 'err'; out.textContent = x.message || String(x); go.disabled = false; return; }
        if (!cfg) { out.className = 'err'; out.textContent = '아이디나 비밀번호가 맞지 않습니다.'; go.disabled = false; pwI.select(); return; }
        pwI.value = '';
        startEditing(cfg);
      }
    } },
      el('h1', { text: '홈페이지 편집' }),
      el('label', {}, '아이디', idI),
      el('label', {}, '비밀번호', pwI),
      go, out,
      el('p', { class: 'small' }, el('a', { href: '../', text: '← 홈페이지로' }), ' · ', el('a', { href: 'setup.html', text: '토큰·로그인 다시 설정' })));
    app.replaceChildren(form);
    idI.focus();
  }

  /* ---------- 시작 ---------- */
  window.addEventListener('beforeunload', function (e) {
    if (S.cfg && isDirty()) { saveDraft(); e.preventDefault(); e.returnValue = ''; }
  });
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S') && S.cfg) { e.preventDefault(); save(); }
  });
  showLogin('');
})();
