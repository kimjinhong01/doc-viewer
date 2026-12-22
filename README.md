# 문서 뷰어

광고 없는 문서 뷰어. 편집 기능 없이 **보기만** 한다. 파일은 기기 안에서만 열리고 어디에도 올라가지 않는다.

| 형식 | 사용 엔진 | 비고 |
|---|---|---|
| 한글 HWP / HWPX | [@rhwp/core](https://github.com/edwardkim/rhwp) (Rust + WASM) | 표·그림·글맵시·누름틀·암호 문서까지. 엔진이 틀리는 부분은 `src/core/hwp-fixups.js` 가 열기 전에 손질 |
| PDF | pdf.js | 텍스트 선택·복사, 암호 PDF |
| 워드 DOCX / DOC / ODT | [@silurus/ooxml](https://github.com/yukiyokotani/office-open-xml-viewer) (Rust + WASM) | 워드처럼 쪽 나눔. 암호 문서. 예비 엔진 docx-preview |
| 워드 RTF | 직접 만든 변환기(`src/core/rtf-to-docx.js`) + 위 엔진 | 표·그림·글상자·머리말·각주 |
| 엑셀 XLSX / XLS / ODS | @silurus/ooxml | 차트·조건부 서식·그림·암호. 계산 결과가 저장되지 않은 수식은 `src/core/formulas.js` 가 계산한다. 예비 엔진 ExcelJS |
| 엑셀 XLSB / CSV / TSV | SheetJS 로 바꿔서 같은 엔진 | XLSB 는 값·숫자 서식만(색·테두리 없음). CSV 는 CP949 자동 인식 |
| 속이 웹 표인 XLS, 웹 보관 파일 | 직접 만든 변환기(`src/core/html-sheet.js`, `mhtml.js`) + 같은 엔진 | 관공서·쇼핑몰에서 내려받는 엑셀. 색·테두리·병합까지 |
| 파워포인트 PPTX / PPT / ODP | @silurus/ooxml | 표·차트·스마트아트·암호. 예비 엔진 [@aiden0z/pptx-renderer](https://github.com/aiden0z/pptx-renderer) |
| 이미지 | 브라우저 기본 | JPG·PNG·GIF·WEBP·BMP·SVG·AVIF |
| HEIC / TIFF / PSD | @discourse/heic(libheif) / utif2 / ag-psd | 여러 쪽 TIFF, PSD 는 합쳐진 그림 |
| WMF / EMF, 카메라 RAW | 직접 구현 | RAW 는 파일 안에 든 큰 미리보기 사진 |
| 압축 ZIP·7Z·RAR·TAR·GZ·XZ·ISO·CAB, 만화책 CBZ·CBR | 직접 구현(`src/core/zip.js`) + [7z-wasm](https://github.com/use-strict/7z-wasm) | 풀지 않고 안의 파일을 바로 본다. 암호, 한글 이름(CP949) |
| 메일 EML / MSG | postal-mime / 직접 구현(`src/core/msg.js`) | 첨부 파일도 바로 연다. 인터넷 그림은 불러오지 않는다 |
| 전자책 EPUB, HTML·MHT, 마크다운, 주피터 노트북 | markdown-it, highlight.js + 스크립트를 막은 틀(`src/core/html-frame.js`) | |
| 도면 DXF / DWG | 직접 구현(`src/viewers/cad.js`) | DWG 는 파일 안의 미리보기 그림만 |
| 3D STL·OBJ·PLY·GLB·GLTF·3MF·FBX | three.js | 돌려 보기, 크기 표시 |
| 글꼴 TTF·OTF·TTC·WOFF | 직접 구현 | 글꼴 견본 |
| 동영상·소리 | 브라우저 기본 | 기기가 지원하는 코덱만 |
| 애플 Pages / Numbers / Keynote | 파일 안의 미리보기 | 본문 형식이 공개돼 있지 않아 첫 쪽만 |
| 텍스트·코드 | 직접 구현 + highlight.js | UTF-8 / CP949 자동 인식, JSON 자동 정렬, 줄 번호 |

문서에 쓰인 글꼴(함초롬바탕, 맑은 고딕 등)이 기기에 없으면 앱에 들어 있는 무료 글꼴로 대신 보여 준다.
명조 계열은 **나눔명조**, 고딕 계열은 **Noto Sans KR** (둘 다 SIL OFL, `public/fonts/LICENSE-*.txt`).
윈도우에서는 브라우저가 이름으로 못 찾는 설치 글꼴(HY헤드라인M, HY신명조 등)도 찾아서 연결한다 (`src/core/local-fonts.js`).
앱 화면(단추·메뉴·첫 화면) 글꼴은 **Pretendard** (SIL OFL). 문서 글꼴과 섞이지 않게 `DV UI` 라는 이름으로만 쓴다.
휴대폰에는 명조 계열 한글 글꼴이 없어서, 이게 없으면 모든 문서가 휴대폰 기본 글꼴로 바뀌어 보인다.

## 사용법

- **열기**: `열기` 버튼, `Ctrl+O`, 또는 창에 파일을 끌어다 놓기. 첫 화면에서 최근 파일을 다시 연다
- **찾기**: `Ctrl+F` (띄어쓰기가 달라도 찾는다). `F3` 다음, `Shift+F3` 이전
- **쪽 미리보기·목차**: 도구 모음의 옆 칸 버튼
- **발표 보기**: `F5`. **인쇄**: `Ctrl+P` (엑셀은 지금 보는 시트를 A4 로 나눈다)
- **확대/축소**: `+`/`−` 버튼, `Ctrl + 휠`, 모바일은 두 손가락이나 두 번 두드리기. `Ctrl 0` 화면에 맞춤
- **쪽 이동**: 쪽 번호 입력 후 Enter, `←`/`→`, PageUp/PageDown. 사진은 같은 폴더의 이전·다음 사진
- **이어보기**: 전에 보던 쪽부터 보여 준다. 최근 파일·이어보기는 `앱 정보·설정`에서 끌 수 있다
- 전체 단축키는 `F1`

## Windows 앱

```powershell
npm install
npm run dist:win      # release\DocViewer-Setup-<버전>.exe 생성
```

- 설치 후 한글/PDF/오피스 파일을 오른쪽 클릭 → **연결 프로그램** → **문서 뷰어** 선택
  (항상 이 앱으로 열기를 체크하면 더블클릭으로 바로 열린다).
- 코드 서명을 하지 않아서 처음 설치할 때 "Windows의 PC 보호" 창이 뜰 수 있다 → `추가 정보` → `실행`.
- 문서를 보는 중에 다른 파일을 열면 새 창에서 열린다.
- 설치해도 원래 쓰던 기본 프로그램은 바뀌지 않는다. 모든 형식이 **연결 프로그램** 목록에만 오른다 (`build/installer.nsh`).
- 설치 없이 바로 실행: `npm run app`

## 안드로이드 앱 (APK)

```powershell
npm run apk           # release\DocViewer-<버전>.apk 생성
```

- 같은 웹 코드를 Capacitor 로 감싼 앱. 한글 엔진까지 앱 안에 들어 있어 처음부터 오프라인으로 열린다.
- 파일 관리자·카카오톡에서 한글/PDF/워드/엑셀/PPT 파일을 누르면 "연결 프로그램" 목록에 뜬다
  (`android/app/src/main/AndroidManifest.xml` 의 intent-filter, `DocIntentPlugin.java`).
- **업데이트**: 앱을 켤 때 GitHub 릴리스(`releases/latest`)에 더 높은 버전의 APK 가 있으면 화면 아래에
  알림이 뜨고, [업데이트]를 누르면 앱 안에서 받아 설치 화면을 연다 (`src/update.js`, `AppUpdatePlugin.java`).
  처음 한 번은 "이 출처의 앱 설치 허용"을 켜야 한다.
  새 버전을 낼 때는 `package.json` 의 version 과 `android/app/build.gradle` 의 versionCode/versionName 을 올리고,
  `npm run apk` 로 만든 APK 를 `v<버전>` 태그의 릴리스에 올린다. 서명 키가 같아야 업데이트로 설치된다.
- 빌드 도구(JDK 21, Android SDK)는 프로젝트 폴더 옆 `../.toolchain` 에 둔다.
- 서명 키는 `../.secrets` 에 처음 한 번 만들어진다. **이 키를 잃어버리면 같은 앱으로 업데이트할 수 없으니 백업해 둘 것.**
  저장소에는 올라가지 않는다.

## 모바일 웹앱 (안드로이드 / 아이폰)

**주소: https://kimjinhong01.github.io/doc-viewer/**

같은 코드를 웹앱(PWA)으로 GitHub Pages 에 배포한다. `main` 브랜치에 올리면
`.github/workflows/pages.yml` 이 자동으로 빌드해서 1~2분 뒤 위 주소에 반영된다.

- 안드로이드 크롬: 주소 접속 → 메뉴 → **홈 화면에 추가(앱 설치)**.
  설치하면 카카오톡·파일 앱에서 **공유 → 문서 뷰어** 로 바로 열 수 있다.
- 아이폰 사파리: 공유 버튼 → **홈 화면에 추가**. 앱 안의 `열기`로 파일을 고른다.
- 한 번 연 뒤에는 오프라인에서도 동작한다 (한글·오피스 엔진은 그 형식을 처음 열 때 내려받아 보관).

## 개발

```powershell
npm run dev           # http://localhost:5178
```

- `src/main.js` — 화면, 툴바, 확대/축소, 파일 받기 (드래그앤드롭 / Windows 연결 프로그램 / PWA 공유)
- `src/ui/*.js` — 찾기, 옆 칸, 메뉴, 발표 보기, 인쇄, 최근 파일, 설정, 화면 색
- `src/core/source.js` — 어디서 온 파일이든 같은 모양으로 다루는 묶음
- `src/detect.js` — 확장자 + 파일 내용으로 형식 판별, 텍스트 인코딩 판별
- `src/core/paged.js` — 쪽 단위 문서(PDF·한글)의 지연 렌더링
- `src/core/fonts.js` — 문서 글꼴 목록 뒤에 대체 한글 글꼴 붙이기 (`public/fonts` 는 `scripts/copy-assets.mjs` 가 만든다)
- `src/core/office-fonts.js` — 오피스 엔진에 넘기는 대체 글꼴 표
- `src/core/font-demand.js`, `sheet-find.js` — 칸이 수십만 개인 엑셀을 여는 시간과 찾기를 줄인다
- `src/core/metafile.js` — 브라우저가 못 그리는 WMF/EMF 그림을 PNG 로
- `vite.config.js` 의 `ENGINE_FIXES` — 오피스 엔진이 꼬리말을 본문 위에 그리는 문제를 빌드할 때 고친다. 엔진을 올렸을 때 안 맞으면 빌드가 멈춘다
- `src/viewers/*.js` — 형식별 뷰어 (필요할 때만 불러온다). 한 엔진이 실패하면 `main.js` 의 `engines` 순서대로 다음 엔진이 연다
- `electron/` — Windows 앱 (앱 안에서만 통하는 주소 `https://doc-viewer.invalid`, 실제 인터넷 요청은 차단, 파일 연결, 여러 창). 화면은 경로를 모르고 표(`/__file/<id>`)로만 파일을 읽는다 (`files.cjs`)
- `src/sw.js` — 오프라인 캐시, 안드로이드 공유 받기
- `test-samples/` — 테스트용 파일 (한글/PDF 샘플은 rhwp 저장소의 공개 샘플)

자동 점검: `DOCVIEWER_SMOKE_OUT=결과.png` 환경 변수를 주고 Windows 앱을 실행하면
파일을 연 화면을 PNG 로 저장하고 종료한다 (`결과.png.log` 에 콘솔 로그).
`DOCVIEWER_SMOKE_JS` 로 화면에서 실행할 코드를, `DOCVIEWER_SMOKE_PDF=1` 로 인쇄 결과 PDF 를 함께 남길 수 있다.
**엔진이나 Electron 쪽을 바꾸면 개발 화면만 보지 말고 이 점검을 꼭 돌릴 것** (주소·보안 정책이 달라서 배포본에서만 깨지는 일이 있다).

## 라이선스

들어 있는 라이브러리는 대부분 MIT / Apache-2.0 / ISC, 글꼴은 SIL OFL 이다. 조건이 다른 것은 세 가지다.

- `7z-wasm` (7-Zip) — LGPL-2.1, RAR 풀기 부분은 unRAR 제한(RAR 압축 프로그램을 만드는 데 쓸 수 없음). 따로 불러오는 WASM 파일
- `@discourse/heic` 안의 libheif / libde265 — LGPL-3.0 (HEIC 사진용, 따로 불러오는 WASM 파일)
- `@aiden0z/pptx-renderer` 안의 mtx-decompressor — MPL-2.0 (파워포인트 예비 엔진)
