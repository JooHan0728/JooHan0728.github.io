/* 편집 화면·설정 화면 공통 코드
 *
 * 로그인 방식: 저장소에 쓸 수 있는 GitHub 토큰을 아이디+비밀번호에서 뽑은 열쇠로 암호화해
 * admin/vault.json에 둔다(PBKDF2-SHA256 60만 회 → AES-GCM 256). 아이디·비밀번호가 맞아야
 * 토큰이 풀리고, 풀린 토큰은 이 탭의 메모리에만 있다(새로고침·탭 닫기면 사라짐).
 * 서버가 따로 없는 GitHub Pages에서 쓰는 방식이라, 비밀번호는 길게 정해야 한다.
 */
(function (root) {
  'use strict';

  var ITER = 600000;
  var enc = new TextEncoder();
  var dec = new TextDecoder();

  function bytesToB64(u8) {
    var s = '';
    for (var i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function b64ToBytes(b64) {
    var s = atob(String(b64).replace(/\s+/g, ''));
    var u = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    return u;
  }
  function textToB64(t) { return bytesToB64(enc.encode(t)); }
  function b64ToText(b) { return dec.decode(b64ToBytes(b)); }

  function hex(buf) {
    return Array.prototype.map.call(new Uint8Array(buf), function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
  }
  // git이 파일에 붙이는 번호(blob sha)를 브라우저에서 계산
  async function gitBlobSha(bytes) {
    if (typeof bytes === 'string') bytes = enc.encode(bytes);
    var head = enc.encode('blob ' + bytes.length + '\0');
    var all = new Uint8Array(head.length + bytes.length);
    all.set(head, 0); all.set(bytes, head.length);
    return hex(await crypto.subtle.digest('SHA-1', all));
  }

  function needSecure() {
    if (!(root.crypto && crypto.subtle)) {
      throw new Error('이 브라우저 창에서는 암호 기능을 쓸 수 없습니다. https 주소(또는 내 컴퓨터의 localhost)로 열어 주세요.');
    }
  }

  async function deriveKey(id, pw, salt, iter) {
    needSecure();
    var material = enc.encode(String(id).trim().normalize('NFC') + '\u0000' + String(pw).normalize('NFC'));
    var base = await crypto.subtle.importKey('raw', material, 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt, iterations: iter },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  // secret(객체) → vault.json 내용(객체)
  async function seal(secret, id, pw) {
    var salt = crypto.getRandomValues(new Uint8Array(16));
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var key = await deriveKey(id, pw, salt, ITER);
    var ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, enc.encode(JSON.stringify(secret)));
    return {
      v: 1,
      note: '홈페이지 편집 화면 로그인 정보(암호문). 지우거나 고치면 로그인이 안 됩니다.',
      kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: ITER, salt: bytesToB64(salt) },
      cipher: 'AES-GCM',
      iv: bytesToB64(iv),
      ct: bytesToB64(new Uint8Array(ct)),
      made: new Date().toISOString().slice(0, 10)
    };
  }

  // 틀리면 null
  async function unseal(vault, id, pw) {
    var key = await deriveKey(id, pw, b64ToBytes(vault.kdf.salt), vault.kdf.iterations);
    try {
      var pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBytes(vault.iv) }, key, b64ToBytes(vault.ct));
      return JSON.parse(dec.decode(pt));
    } catch (e) {
      return null;
    }
  }

  /* GitHub REST API (필요한 것만). cfg: {token, owner, repo, branch, api} */
  function GitHub(cfg) {
    var base = (cfg.api || 'https://api.github.com').replace(/\/+$/, '');
    var branch = cfg.branch || 'main';
    var R = '/repos/' + encodeURIComponent(cfg.owner) + '/' + encodeURIComponent(cfg.repo);

    async function req(method, path, body) {
      var headers = {
        'Authorization': 'Bearer ' + cfg.token,
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28'
      };
      if (body) headers['Content-Type'] = 'application/json';
      var r;
      try {
        r = await fetch(base + path, { method: method, headers: headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
      } catch (e) {
        var ne = new Error('GitHub에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.');
        ne.status = 0;
        throw ne;
      }
      var t = await r.text();
      var j = null;
      try { j = t ? JSON.parse(t) : null; } catch (e) { j = null; }
      if (!r.ok) {
        var err = new Error((j && j.message) || ('HTTP ' + r.status));
        err.status = r.status;
        err.body = j;
        throw err;
      }
      return j;
    }
    function encPath(p) { return p.split('/').map(encodeURIComponent).join('/'); }

    return {
      cfg: cfg,
      branch: branch,
      repoInfo: function () { return req('GET', R); },
      headSha: async function () { return (await req('GET', R + '/git/ref/heads/' + encodeURIComponent(branch))).object.sha; },
      commit: function (sha) { return req('GET', R + '/git/commits/' + sha); },
      // 파일 하나(없으면 null): {sha, text, b64}
      file: async function (path, ref) {
        try {
          var j = await req('GET', R + '/contents/' + encPath(path) + '?ref=' + encodeURIComponent(ref || branch));
          var b64 = j.content;
          if (!b64 && j.encoding === 'none') {
            var blob = await req('GET', R + '/git/blobs/' + j.sha);
            b64 = blob.content;
          }
          return { sha: j.sha, b64: b64, text: b64ToText(b64) };
        } catch (e) {
          if (e.status === 404) return null;
          throw e;
        }
      },
      putFile: function (path, text, message, sha) {
        var body = { message: message, content: textToB64(text), branch: branch };
        if (sha) body.sha = sha;
        return req('PUT', R + '/contents/' + encPath(path), body);
      },
      createBlobB64: function (b64) { return req('POST', R + '/git/blobs', { content: b64, encoding: 'base64' }); },
      createTree: function (baseTree, entries) { return req('POST', R + '/git/trees', { base_tree: baseTree, tree: entries }); },
      createCommit: function (message, tree, parents) { return req('POST', R + '/git/commits', { message: message, tree: tree, parents: parents }); },
      moveBranch: function (sha) { return req('PATCH', R + '/git/refs/heads/' + encodeURIComponent(branch), { sha: sha, force: false }); }
    };
  }

  // 사람이 읽을 오류 문장
  function explain(e) {
    if (!e) return '알 수 없는 오류';
    if (e.status === 401) return '토큰이 만료되었거나 취소되었습니다. 설정 화면(setup.html)에서 새 토큰을 넣어 주세요.';
    if (e.status === 403) return '토큰에 이 저장소를 고칠 권한이 없습니다(Contents: Read and write 필요). ' + (e.message || '');
    if (e.status === 404) return '저장소나 파일을 찾지 못했습니다. 저장소 이름과 토큰의 저장소 범위를 확인해 주세요.';
    return e.message || String(e);
  }

  // GitHub Pages 주소에서 계정·저장소 이름 짐작
  function guessRepo(loc) {
    loc = loc || root.location;
    var host = loc.hostname || '';
    var m = host.match(/^([^.]+)\.github\.io$/i);
    if (!m) return { owner: '', repo: '' };
    var owner = m[1];
    var seg = (loc.pathname || '/').split('/').filter(Boolean)[0] || '';
    var repo = (seg && seg !== 'admin') ? seg : owner + '.github.io';
    return { owner: owner, repo: repo };
  }

  root.AdminCommon = {
    ITER: ITER, seal: seal, unseal: unseal, GitHub: GitHub, explain: explain, guessRepo: guessRepo,
    bytesToB64: bytesToB64, b64ToBytes: b64ToBytes, textToB64: textToB64, b64ToText: b64ToText, gitBlobSha: gitBlobSha
  };
})(typeof self !== 'undefined' ? self : this);
