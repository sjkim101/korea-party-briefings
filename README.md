# 정당 논평 비교

대한민국 7개 정당이 공식 게시판에 올린 논평·성명·브리핑을 같은 이슈별로 읽는 개인 프로젝트입니다. 정당과 독립적으로 운영합니다.

[공개 비교 화면 열기](https://sjkim101.github.io/korea-party-briefings/)

## 공개 화면

**이슈별 비교**에서 주제를 고르고 비교할 정당을 선택하세요. **최신 발표**에서 날짜와 발언자를 확인하고 제목을 누르면 공식 원문이 열립니다. **정당 조직**에서는 시·도당과 지역위원회·당원협의회를 지역명으로 찾을 수 있습니다. 개별 홈페이지, 공식 명부, 당이 낸 공고를 구분해 표시합니다.

GitHub Pages에는 수집 시각, 발표 제목·게시일·발언자, 원문 링크와 이슈별 묶음을 공개합니다. 본문과 발췌문은 공개 배포 파일에서 제외합니다. 이슈 묶음은 제목과 수집 가능한 발췌문의 공통 표현으로 생성하므로 같은 사안의 발표가 빠지거나 별개의 사안이 함께 표시될 수 있습니다. 해당 정당의 입장은 연결된 원문에서 확인할 수 있습니다.

**업데이트**를 누르면 방문자는 가장 최근에 배포된 자료를 다시 읽습니다. 운영자가 정당 게시판에서 새 자료를 수집하려면 **운영자 수집**을 열어 GitHub Actions의 **Run workflow**를 실행합니다. 수집과 배포가 끝나면 공개 화면에 반영됩니다. 저장소에서 처음 배포할 때는 **Settings → Pages → Source**에서 **GitHub Actions**를 선택하세요.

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
