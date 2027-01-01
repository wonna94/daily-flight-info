# ✈️ 비행편 특이사항 (daily-flight-info)

인천공항 안내데스크 **데일리인포(Daily Irr FLT Info)** 게시글 사진을 올리면
굵은 글씨 + 파스텔 배지 카드 이미지로 정리해 주는 웹앱이에요.

- 웹앱(프론트): https://wonna94.github.io/daily-flight-info/
- 인식 프록시(Vercel): `https://daily-flight-info.vercel.app/api/parse`
- 허브: https://wonna94.github.io/icn-info-desk/ (맨 위 로고를 누르면 이 앱으로 이동)

## 만든 규칙

- 제목: 사진 맨 위에 날짜가 있으면 그 날짜, 없으면 오늘 날짜(KST) → `YYYY년 M월 D일 (요일) 비행편 특이사항`
  - 기준 시간 필(`06:30` / `13:00` / `21:30`)을 고르면 뒤에 ` (06:30 기준)` 이 붙어요.
- 위쪽 메타데이터·`출국/입국/총계` 통계·점선(`-----`) 사이 안내문은 무시
- `HD` → `H/D`, `헨들링` → `핸들링` 자동 교정
- **취소선 그어진 줄은 지우지 않고** 같은 자리에 두고 흐린 회색으로 표시 (줄 전체가 회색)
- 파스텔 배지: 섹션 종류마다 다른 색 — `출발편 H/D` 연초록 / `출발편 지연` 연살구 / `출발편 결항` 연분홍 / `출발편 회항` 연장미 / `도착편 H/D` 연보라 / `도착편 지연` 연민트 / `도착편 결항` 연파랑 / `도착편 회항` 연라일락 / 그 외(기타) 연노랑. 같은 색이 이미 쓰였으면(같은 종류가 두 번, 사용자 지정 제목 등) 팔레트에서 아직 안 쓴 첫 파스텔 색으로 자동 배정하고, 색 피커(파스텔 11색)로 직접 고른 색은 그대로 둠. `자동 색` 누르면 자동 배정으로 복귀
- 결과는 아래에서 직접 수정 가능 (줄별 `검정↔회색` · `하위` · 삭제 · 추가, 텍스트 붙여넣기 파서 포함)
- `이미지 공유`(사진첩 저장 없이 공유 시트) · `텍스트 복사`

## 파일

| 파일 | 설명 |
| --- | --- |
| `index.html` | 웹앱 전체 (GitHub Pages에서 그대로 서빙) |
| `api/parse.js` | Vercel Serverless Function — Gemini Vision 호출 프록시 (키 숨김) |
| `vercel.json` | 서울 리전(`icn1`) · `api/parse.js` `maxDuration: 30` |
| `package.json` | 의존성 없음 (Node 20+ 내장 fetch 사용) |
| `vercel.json`·`README.md`·아이콘·`manifest.webmanifest` | 배포/홈화면 추가용 |

## 셋업 (3단계)

### 1) GitHub 저장소 + Pages

1. `wonna94/daily-flight-info` (Public) 저장소가 이미 있어요.
2. **Settings → Pages → Build and deployment** 에서 Branch `main` / `/ (root)` 로 저장.
3. 이 폴더를 `main` 브랜치로 push 하면 https://wonna94.github.io/daily-flight-info/ 에 바로 뜹니다.

### 2) 무료 Gemini API 키 발급

1. https://aistudio.google.com/apikey 접속 → **Create API key** 로 키 하나 발급.
2. 키는 채팅에 붙여넣지 말고 복사만 해 둬요 (Vercel 환경변수에 직접 넣을 거예요).
3. 무료 티어 기준 Flash-Lite는 하루 수백 장 수준이라 안내데스크 3교대에서 쓰기 충분해요.
   (무료 티어는 업로드한 사진이 구글 학습에 활용될 수 있다는 점만 기억해 주세요. 하루 몇 장 안 되는 지연·결항 공지뿐이에요.)

### 3) Vercel 배포 + 환경변수

1. https://vercel.com → **Add New → Project** → `wonna94/daily-flight-info` 저장소 Import.
2. Framework Preset: **Other**, Root Directory: `./` (그대로 두면 됨), Build Command 없음.
3. **Environment Variables** 에 추가:
   - `GEMINI_API_KEY` = 2단계에서 발급한 키 (필수)
   - `GEMINI_MODEL` = `gemini-3.5-flash-lite` (선택, 비워 두면 기본값이 이 모델)
4. Deploy → 주소가 `https://daily-flight-info.vercel.app` 이면 웹앱의 기본 API 주소와 바로 맞아요.
   - 다른 주소가 나오면 웹앱 오른쪽 위 **⚙️ → API 주소 설정** 에서 `https://<배포주소>/api/parse` 로 바꿔 저장하면 돼요.
   - ⚙️ 안의 **연결 테스트** 버튼으로 서버·키 상태를 바로 확인할 수 있어요.
5. (CLI로 배포할 때) `vercel --prod` 후 `vercel env add GEMINI_API_KEY` 로 키 등록.

## 동작 메모

- 사진은 올리기 전에 브라우저에서 긴 변 1600px·JPEG 88% 로 줄여 다시 저장하고(EXIF 제거) 그 사진만 프록시로 보내요. 입력·편집 내용은 서버에 저장되지 않아요.
- 프록시는 `GEMINI_API_KEY` 를 Vercel 환경변수에서만 읽어요. CORS는 `https://wonna94.github.io`, `http://localhost:*`, `http://127.0.0.1:*` 만 허용해요.
- 요청 형식: `POST /api/parse` `{ "imageBase64": "...", "mimeType": "image/jpeg" }`
  → `{ "ok": true, "data": { "headerDate": "2026-12-29", "sections": [{ "title": "12/29 도착편 H/D", "lines": [{ "text": "...", "isSub": false, "isGray": true }] }] } }`
- `GET /api/parse` 는 연결 테스트용 (`hasKey`, `model` 반환).
- 무료 한도 초과(429)면 "오늘 무료 사용 한도를 초과했어요" 안내가 떠요. (태평양 시간 자정에 초기화)
- 사진 인식이 실패하거나 사진이 없을 때는 **텍스트 붙여넣기**로 게시글 내용을 그대로 붙여넣어도 같은 결과를 만들 수 있어요.

## 허브 로고 링크 (허브에서)

`wonna94/icn-info-desk` 의 `index.html` 맨 위 로고 영역을 이렇게 바꾸면 로고를 눌러 이 앱으로 들어올 수 있어요:

```html
<!-- before -->
<div class="logo-box">
  <img src="icon-192.png?v=1" alt="ICN 안내데스크" />
</div>

<!-- after -->
<a class="logo-box" href="https://wonna94.github.io/daily-flight-info/" aria-label="비행편 특이사항으로 이동" title="비행편 특이사항">
  <img src="icon-192.png?v=1" alt="ICN 안내데스크" />
</a>
```

(`.logo-box` 에 `display:block;` 이 필요하면 한 줄 추가. `a` 태그에 `text-decoration:none` 도 함께.)
