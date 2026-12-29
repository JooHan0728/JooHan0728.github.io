/* 편집 화면 설정: 토큰 확인 → 아이디·비밀번호로 암호화 → admin/vault.json 저장 */
(function () {
  'use strict';
  var C = window.AdminCommon;
  function $(id) { return document.getElementById(id); }
  var out = $('out');
  var g = C.guessRepo();
  if (g.owner) { $('owner').value = g.owner; $('repo').value = g.repo; }

  function say(text, bad) { out.textContent = text; out.className = bad ? 'err' : 'tip'; }

  function read() {
    var v = {
      owner: $('owner').value.trim(), repo: $('repo').value.trim(), branch: $('branch').value.trim() || 'main',
      token: $('token').value.trim(), id: $('uid').value, pw: $('pw').value, pw2: $('pw2').value,
      api: $('api').value.trim() || 'https://api.github.com'
    };
    if (!v.owner || !v.repo) throw new Error('GitHub 계정 이름과 저장소 이름을 넣어 주세요.');
    if (!v.token) throw new Error('GitHub 토큰을 넣어 주세요.');
    if (v.id.trim().length < 3) throw new Error('아이디는 3자 이상으로 정해 주세요.');
    if (v.pw.length < 10) throw new Error('비밀번호는 10자 이상으로 정해 주세요.');
    if (v.pw !== v.pw2) throw new Error('비밀번호 두 칸이 서로 다릅니다.');
    return v;
  }
  async function makeVault(v) {
    var secret = { token: v.token, owner: v.owner, repo: v.repo, branch: v.branch };
    if (v.api !== 'https://api.github.com') secret.api = v.api;
    return C.seal(secret, v.id, v.pw);
  }

  $('f').addEventListener('submit', async function (e) {
    e.preventDefault();
    var v;
    try { v = read(); } catch (x) { say(x.message, true); return; }
    $('go').disabled = true;
    try {
      say('토큰을 확인하는 중…');
      var gh = C.GitHub({ token: v.token, owner: v.owner, repo: v.repo, branch: v.branch, api: v.api });
      await gh.repoInfo();
      var data = await gh.file('src/data.json');
      if (!data) throw new Error('이 저장소에 src/data.json이 없습니다. 홈페이지 저장소가 맞는지 확인해 주세요.');
      say('암호화하는 중…');
      var vault = await makeVault(v);
      var cur = await gh.file('admin/vault.json');
      say('저장소에 올리는 중…');
      await gh.putFile('admin/vault.json', JSON.stringify(vault, null, 1) + '\n', '편집 화면 로그인 정보 ' + (cur ? '변경' : '설정'), cur && cur.sha);
      $('token').value = $('pw').value = $('pw2').value = '';
      say('설정을 마쳤습니다. GitHub가 홈페이지를 다시 올리는 1~2분 뒤에 편집 화면에서 새 아이디·비밀번호로 로그인하세요.');
    } catch (x) {
      say('저장하지 못했습니다: ' + C.explain(x), true);
    }
    $('go').disabled = false;
  });

  $('dl').addEventListener('click', async function () {
    var v;
    try { v = read(); } catch (x) { say(x.message, true); return; }
    try {
      var vault = await makeVault(v);
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(vault, null, 1) + '\n'], { type: 'application/json' }));
      a.download = 'vault.json';
      document.body.appendChild(a); a.click(); a.remove();
      say('vault.json을 받았습니다. 저장소의 admin 폴더에 넣으면 됩니다(토큰은 확인하지 않았습니다).');
    } catch (x) { say(x.message || String(x), true); }
  });
})();
