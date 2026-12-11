# 정당 논평 비교

대한민국 7개 정당이 공식 게시판에 올린 논평·성명·브리핑을 같은 이슈별로 읽는 개인 프로젝트입니다. 정당과 독립적으로 운영합니다.

[공개 비교 화면 열기](https://sjkim101.github.io/korea-party-briefings/)

## 공개 화면

**이슈별 비교**에서 주제를 고르고 비교할 정당을 선택하세요. **최신 발표**에서 날짜와 발언자를 확인하고 제목을 누르면 공식 원문이 열립니다. **정당 조직**에서는 시·도당과 지역위원회·당원협의회를 지역명으로 찾을 수 있습니다. 개별 홈페이지, 공식 명부, 당이 낸 공고를 구분해 표시합니다.

**발표 비교 분석**에서 같은 사건에 대한 각 발표의 평가, 발표자가 제시한 근거, 강조한 가치를 읽을 수 있습니다. 해설마다 작성 주체, 게시일, 짧은 원문 인용과 출처를 붙였습니다. 새로 묶인 이슈도 비교할 수 있으며, 검토한 해설이 없는 글에는 그 상태를 표시합니다. 직접 쓴 분석 메모는 이용자 브라우저에만 저장합니다.

공개 화면의 **업데이트**는 로그인 없이 7개 정당의 공식 게시판을 확인합니다. 여러 방문자가 동시에 요청하면 한 번 수집하고 모두 같은 결과를 봅니다. 수집 직후 1분간은 직전 결과를 돌려줍니다. **수집 현황**에서 정당별 성공 시각과 실패 여부를 확인할 수 있습니다. 새 글의 제목·날짜·발언자·원문 링크를 30일간 보관합니다. 같은 사건을 다룬 두 정당 이상의 발표에서 공통 표현을 찾아 묶으므로 관련 글이 빠지거나 다른 사건이 섞일 수 있습니다.

화면과 정적 공개본은 GitHub Pages에, 방문자 수집기는 Cloudflare Workers Free와 SQLite Durable Objects에 배포합니다. 유료 AI API는 사용하지 않습니다. 수집기 연결이 끊기면 화면은 마지막 정적 공개본을 엽니다. 운영자가 GitHub Actions에서 수동 배포하면 정적 공개본도 갱신됩니다.

### 공개 배포 설정

1. Cloudflare Workers Free 계정에서 `npx wrangler deploy --config refresh-worker/wrangler.jsonc`로 수집기를 배포합니다. 다른 계정으로 포크할 때는 수집기의 `origin`과 `baselineUrl`도 해당 Pages 주소에 맞춥니다.
2. GitHub 저장소 변수 `BRIEFING_API_URL`에 배포된 Worker의 HTTPS 주소를 넣고, **Settings → Pages → Source**에서 **GitHub Actions**를 선택합니다.
3. 기본 브랜치에 푸시하면 화면을 배포합니다. 수집기 주소가 없는 빌드는 저장된 공개본을 제공합니다.

## 내 컴퓨터에서 실행

Python 3.10 이상이 필요합니다. macOS나 Linux에서 저장소 폴더를 열고 실행하세요.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python server.py --open
```

실행하면 브라우저에서 [로컬 화면](http://127.0.0.1:8768/)이 열립니다. 다음부터 macOS에서는 `정당 논평 열기.command`를 더블클릭해도 됩니다. 실행 창에서 `Ctrl+C`를 누르면 종료됩니다.

페이지를 열면 마지막으로 저장한 결과를 표시합니다. **업데이트**를 눌렀을 때 정당 게시판을 확인해 새 글과 발췌문을 가져옵니다. **수집 현황**에서 각 게시판을 마지막으로 확인한 시각과 오류를 볼 수 있습니다. 로컬 데이터베이스는 `data/`에 저장하며 Git에서 제외합니다.

## 공식 출처

- [더불어민주당 논평브리핑](https://theminjoo.kr/main/sub/news/list.php?brd=11)
- [국민의힘 대변인](https://www.peoplepowerparty.kr/news/comment/BBSDD0001)
- [조국혁신당 논평브리핑](https://rebuildingkoreaparty.kr/news/commentary-briefing)
- [진보당 논평](https://www.jinboparty.com/pages/?p=15&b=B_1_2)
- [개혁신당 논평·브리핑](https://reformparty.kr/news/briefing)
- [기본소득당 논평·보도자료](https://www.basicincomeparty.kr/bikr/press)
- [사회민주당 브리핑](https://www.samindang.kr/news/briefing)

정당 조직 링크는 각 당이 공개한 홈페이지·조직 명부·공고에서 확인한 범위를 담습니다. 조직 개편과 게시판 변경에 따라 경로가 달라질 수 있습니다.
