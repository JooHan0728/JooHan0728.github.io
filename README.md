# 성주한 교수 홈페이지

창신대학교 부동산경영학과 성주한 교수의 학술 홈페이지입니다. GitHub Pages로 공개합니다.

- 국문: `index.html`
- 영문: `en/index.html`
- 편집 화면: `admin/` (아이디·비밀번호로 로그인)

## 내용 고치는 법

### 1. 편집 화면에서 (보통은 이쪽)

1. 홈페이지 주소 뒤에 `admin/`을 붙여 엽니다.
2. 아이디와 비밀번호로 로그인합니다.
3. 왼쪽 목록에서 고칠 곳(기본 정보, 논문, 학술발표 …)을 고릅니다. 항목을 누르면 국문·영문 칸이 열립니다.
   - 영문 칸을 비워 두면 영문 페이지에도 국문이 그대로 나옵니다.
   - `**굵게**`처럼 별표 두 개로 감싸면 굵은 글씨가 됩니다.
   - `((회색 글씨))`처럼 괄호 두 겹으로 감싸면 흐린 글씨가 됩니다.
   - 묶음 제목의 `{count}`는 그 묶음의 항목 수로 바뀌고, 꼬리말의 `{date}`는 기준일로 바뀝니다.
4. **미리보기**로 국문·영문 모양을 확인합니다.
5. **저장하기**(Ctrl+S)를 누릅니다. 1~2분 뒤 홈페이지에 반영됩니다.

저장하지 않고 창을 닫아도 고친 내용은 그 브라우저에 남아 있다가, 다음 로그인 때 불러올지 묻습니다.
다른 곳에서 먼저 내용이 바뀐 경우에는 덮어쓰지 않고 멈춘 뒤 알려 줍니다.

### 2. GitHub에서 직접

`src/data.json`을 고치고 커밋하면 GitHub Actions(`.github/workflows/build.yml`)가 국문·영문 페이지를 다시 만듭니다.

### 3. 내 컴퓨터에서

```
node src/build.js
```

`src/data.json`을 읽어 `index.html`, `en/index.html`을 만듭니다. 편집 화면도 같은 `src/render.js`를 쓰므로 결과가 똑같습니다.

## 처음 설정과 토큰 갱신

편집 화면은 서버 없이 동작합니다. 저장할 때 GitHub 토큰으로 이 저장소에 직접 커밋합니다.
토큰은 아이디·비밀번호로 암호화해 `admin/vault.json`에 넣어 둡니다(PBKDF2 60만 회 + AES-GCM).
아이디나 비밀번호가 틀리면 풀리지 않습니다.

1. GitHub → Settings → Developer settings → Fine-grained personal access tokens → Generate new token
   - Repository access: **Only select repositories**에서 이 저장소 하나만
   - Permissions → Repository permissions → **Contents: Read and write**
   - 만료일: 1년 이내
2. `admin/setup.html`을 열어 저장소 주인·이름·토큰·아이디·비밀번호를 넣고 **토큰 확인하고 저장소에 저장**을 누릅니다.

토큰이 만료되면 저장할 때 "토큰이 만료되었거나 취소되었습니다"라고 나옵니다. 새 토큰을 만들어 2번을 다시 하면 됩니다.
아이디·비밀번호만 바꿀 때는 편집 화면의 **사이트 설정·계정**에서 바꿉니다.
바꾼 뒤 1~2분은 홈페이지가 다시 올라가는 시간이라, 그동안은 예전 것이 통하고 새 것은 안 될 수 있습니다.

### 주의

- `admin/vault.json`은 공개 저장소에 그대로 올라갑니다. 암호문이긴 하지만 누구나 내려받아 비밀번호를 맞춰 볼 수 있으니,
  **비밀번호는 길게**(단어 서너 개를 이은 12자 이상) 정하고 토큰은 이 저장소 하나·만료일 있는 것으로만 만듭니다.
- 비밀번호가 새었다고 생각되면 GitHub에서 그 토큰을 바로 삭제(Revoke)하고 1~2번을 다시 합니다.

## 파일 구성

| 경로 | 내용 |
|---|---|
| `src/data.json` | 홈페이지 내용 전부(국문·영문) |
| `src/render.js` | 내용 → HTML 변환(빌드·편집 화면 공용) |
| `src/build.js` | Node로 `index.html`, `en/index.html` 만들기 |
| `assets/` | 꾸밈(`style.css`), 사진, 자격 로고 |
| `assets/uploads/` | 편집 화면에서 올린 사진·로고 |
| `admin/` | 편집 화면(`index.html`)과 처음 설정(`setup.html`) |
| `.github/workflows/build.yml` | `src/` 바뀌면 페이지 다시 만들기 |
