# 내 주식 노트 — 클로드코드 작업 안내
> 이 프로젝트는 지인의 stock-note 를 바탕으로 만든 사용자용 복사본이다. 지인의 개인 자료(보유 종목·평단, Claude 평가 기록, 에이전트 분석 기록, 토스 수급)는 빼고 시작했다. 관심종목·섹터 목록은 당분간 지인 것을 그대로 쓴다.


사용자는 파이썬 초보이고 한국어로 쉽게 설명해야 한다. 이 프로젝트는 **API 요금 없이** 돈다:
자료는 GitHub Actions가 `collect.py`로 무료로 모으고, 토스 수급은 집 PC에서 `flows.py`로 받고,
요약·평가는 클로드코드(구독)가 직접 읽고 써서 `data/claude/날짜.json`에 넣는다. 화면은 GitHub Pages.

## 규칙 (사용자가 정한 것)
- 설치·실행·시스템 변경(작업 스케줄러 등) 전에 무엇을 왜 하는지 말하고 허락받기
- 주문 기능은 만들지 않기 (토스 API는 조회 전용 `toss.py`의 GET 주소만)
- API 키·비밀번호를 채팅으로 요구하지 않기. `.env` 값은 읽거나 출력하지 않기 (이름만 확인)
- `.env`, `.toss_token.json`은 절대 GitHub에 올리지 않기 (공개 저장소)
- 데이터를 못 받으면 가짜 값을 넣지 말고 알려주기
- 평가는 투자 권유가 아닌 실험 기록이다. 다만 답할 때 "결정은 직접 하세요·투자 권유 아님" 같은 문구는 붙이지 않는다 (사용자 요청)

## 누가 어떤 파일을 쓰나 (충돌 방지 — 꼭 지키기)
| 파일 | 쓰는 곳 |
|---|---|
| `data/latest.json`, `data/briefs/`, `data/score.json`, `data/index.json`, `data/charts.json`, `data/logos/` | GitHub Actions만 |
| `data/flows.json` (토스 수급) | 집 PC만 (`flows.py`, 토스에 등록한 IP라서) |
| `data/game.json` (맞추기 놀이 예측) | 예측 추가는 클로드코드, 채점은 GitHub Actions |
| `data/holdings.json` (내 보유: 평단·수량 — 공개 저장소라 **사용자가 공개를 허락할 때만** 만든다. 지금은 없음) | 집 PC 클로드코드만 |
| `data/claude/날짜.json` (요약·평가), `data/agents/` (단타 분석 에이전트, `score.json` 채점) | 집 PC 클로드코드만 |

집 PC에서는 **항상 먼저 `git pull`**, 끝나면 `data/claude/`·`data/flows.json`만 `git add` → commit → push.
집 PC에서 `collect.py`를 돌렸다면 그 결과는 올리지 말고 `git checkout -- data/latest.json data/briefs data/score.json data/index.json data/charts.json`로 되돌린다.
(git이 PATH에 없으면 `C:\Program Files\Git\cmd\git.exe`, gh는 `C:\Program Files\GitHub CLI\gh.exe`)

## 실행
- 클라우드 자동 수집: `.github/workflows/collect.yml` — 한국 07:00 월~토, 장중 09:07~15:47 20분마다(뉴스는 :47에만)·18:00 월~금 (몇 분~수십 분 늦을 수 있음)
  - 지금 바로 한 번: `gh workflow run collect -f slot=close` (us/mid/close) → 1~3분 뒤 `git pull`
- 수급(집 PC): `$env:PYTHONIOENCODING='utf-8'; .\.venv\Scripts\python.exe flows.py`
- 로컬로 확인만: `collect.py` (관심종목 + 지금 시간대), `collect.py us|mid|close` (시간대만), `collect.py all close`
- 화면: GitHub Pages 주소의 `/web/`. 집에서 미리보기는 `.\.venv\Scripts\python.exe -m http.server 8502` → http://localhost:8502/web/
- 관심종목 바꾸기: `watchlist.py` / 섹터·종목 설명 바꾸기: `sectors.py` (고친 뒤 commit·push 해야 클라우드에 반영)
  - 섹터 종목 설명(`ABOUT`)은 사업 내용만, 주가 전망은 쓰지 않는다. 시총 순위는 화면이 자동 계산
- Claude 평가는 관심종목(`watchlist.py`)만 한다. 섹터 종목은 사용자가 따로 말할 때만

## "실시간 점검" (장중, 집 PC)
- `$env:PYTHONIOENCODING='utf-8'; .\.venv\Scripts\python.exe live.py` (조회만). 확인선은 `notes/live.json` (로컬, 안 올림), 점검 기록은 `notes/live_코드.csv`
- 사용자가 `/loop 10m 파수AI 실시간 점검`을 켜면 매번 live.py 결과를 2~4줄로: 가격·확인선 위치, 직전 대비, 오늘 수급(외국인·기관), 사용자가 정한 조건에 닿았는지. 매도·매수 지시는 하지 않고 조건만 알린다
- 장중 수급은 잠정치라 늦거나 없을 수 있다 → 없으면 "아직 없음"이라고 말한다

## "수급 업데이트해줘"
1. `git pull`
2. `flows.py` 실행. 실패(키 없음·IP 미등록 등)면 이유를 알려주고 끝 (flows.json은 그대로 둠)
3. `git add data/flows.json` → commit "수급 날짜" → push

## "브리핑 정리해줘" / "OO 정리해줘"
1. `git pull` 후 `data/briefs/오늘.json`의 `slots.<slot>` (뉴스 제목, 지수, 주도 업종·종목, 핫종목)을 읽는다
   - 그 시간대 자료가 아직 없으면 `gh workflow run collect -f slot=<slot>`로 클라우드에 모으게 하고 끝나면 다시 pull
2. `data/claude/오늘.json`의 `briefs.<slot>`에 쓴다 (파일이 있으면 다른 내용은 그대로 두고 이 칸만 갱신):
   `{"headline": "한 줄 제목", "points": ["3~5개, 각 1문장"], "written_at": "YYYY-MM-DDTHH:MM"}`
   - 자료에 있는 숫자·뉴스만 쓴다. 뉴스 제목만으로 확실하지 않은 건 "~라는 보도" 식으로 쓴다
3. `git add data/claude` → commit → push

## "오늘 평가 업데이트해줘"
1. `git pull` (최신 시세·뉴스), 집 PC면 수급도 갱신 (위 "수급 업데이트" 1~2)
2. `data/latest.json`의 각 종목 `stats`(박스권은 `stats.box`, 이평선 분류는 `stats.ma`), `news`와 `data/flows.json`의 `stocks[ticker]`(`signals`, `watch`)를 읽는다 (필요하면 뉴스 원문 링크를 열어 확인)
3. 기준: **단기 추세매매 — 사서 2~3거래일 안에 수익 내고 파는 관점**
   - 추천: 추세·거래량·수급·재료가 같은 방향으로 받쳐 주고, 손절 기준이 가까운 경우
   - 보류: 신호가 섞였거나 확인이 더 필요한 경우 (급락 직후 반등 확인 전 등)
   - 비추천: 단기 추세가 꺾였거나 악재·매도 수급이 이어지는 경우
   - 자료가 부족하면(시세 없음 등) 평가하지 않고 빼거나 보류 + 이유
4. `data/claude/오늘.json`의 `evals`에 종목별로 쓴다 (키는 ticker):
   ```
   "009150": {"name": "삼성전기", "rating": "추천|보류|비추천", "direction": "오름|내림",
              "summary": "목록에 보일 한 줄 (25자 안팎)",
              "reasons": ["근거 2~4개, 숫자는 자료에 있는 것만"],
              "entry": "들어가려면 확인할 것 (가격·조건)", "invalid": "이렇게 되면 생각을 바꿈",
              "news_summary": "최근 뉴스 한두 줄", "ref_date": "stats.date 그대로", "ref_price": stats.price}
   ```
   - `direction`은 **보류까지 모든 종목에 꼭** 쓴다: 3거래일 뒤 종가가 기준 종가보다 오를지(오름) 내릴지(내림). 애매해도 더 가능성 높은 쪽을 고른다 (사용자가 "오를지 내릴지" 적중률을 보려고 함)
   파일 맨 위에 `"date": "오늘", "written_at": "..."`. `ref_date`는 채점 기준(그날 종가 → 3거래일 뒤 종가)이라 꼭 `stats.date`를 쓴다.
5. `git add data/claude data/flows.json` → commit → push. 채점(`score.json`)은 다음 클라우드 수집 때 자동 갱신된다
6. 사용자에게 결과를 짧게 알려준다 (추천·비추천 종목과 이유 한 줄씩)

## "오늘치 실행해줘" (퇴근 뒤 하루치 전부)
1. `git pull` → **뉴스 브리핑**(아래 "브리핑 정리" 절차로 그날 us·mid·close 중 `data/claude/오늘.json`에 비어 있는 칸 전부, 전날 빠진 칸도) → 수급 업데이트 → 오늘 평가
   - close 자료가 아직 없으면 `gh workflow run collect -f slot=close` 후 pull. 지수·업종 표가 mid와 똑같으면(멈춘 자료) 지수는 네이버 마감 시세로, 내용은 마감 뉴스 제목으로 쓰고 그렇다고 적는다
2. 기존 단타팀 재분석 (`agents.py start --team 단타팀 …` 아래 절차), 사용자가 새 팀을 말하면 **추가로** 같이 (예: 보안TFT팀 = 안랩(대장)·파수AI·지니언스·라온시큐어·샌즈랩 + 섹터 담당 `sector`, `prompts/sector-analyst.md`)
3. **채점**: `score_signals.py` → 끝난 신호 중 손절·마이너스 마감이 나오면 반장이 **원인 분석**:
   그 종목 deep·뉴스·수급(그날 누가 팔았나, 시장 전체, 갭, 재료 소멸, 에이전트 cautions가 맞았나)을 보고
   `score_signals.py note <id> "원인 한두 문장"`. 같은 원인이 반복되면 진입법·규칙 수정을 사용자에게 제안
4. `git add data/agents data/claude data/flows.json` → commit → push
5. 보고: 판정·주인공·들어갈 조건·볼 것 (사용자가 보유하지 않은 종목은 손절가 생략), 성적표 요약

## "OO 판단해줘" / "OO 어때" / "OO 오를까" (오름 확률 — 사용자가 일일이 말하지 않아도 한 번에 전부)
사용자가 종목만 말해도 아래를 **전부** 하고 **3거래일 뒤 종가가 기준 종가보다 오를 확률 하나**를 숫자로 답한다.
1. `git pull`, 장중이면 지금 시각과 그날 종가 확정 여부를 먼저 말한다 (기준 = 정규장 15:30 종가, 미국은 정규장 종가)
   - 네이버 일봉·`latest.json`의 국내 종가는 야간 거래(넥스트레이드, ~20:00) 가격이 섞인다. 정규장 종가는 `predict.py`/`closes.py` 값을 쓴다
2. `python predict.py 코드` (S&P 500은 `US500`) — 캔들·지표·과거 기록·섹터·수급, **밤사이 미국장 반응**, '기계 계산 확률'
   - 확률을 실제로 움직이는 것은 밤사이 미국장과 최근 5일 급락 여부뿐이다. 지표·이평선 배열·과거 기록 표는 검증 결과 예측력이 거의 없어서 참고로만 말한다
     (2018~2026년 75종목 방향 적중: 새 방법 54.1%, 밤사이를 모르면 52.1%, 기본 51.5%, 예전 방법 51.0%)
   - **3거래일 안에 배당락일이 있는지 꼭 확인한다** (연말은 보통 마지막 거래일의 전날). 있으면 예상 배당률을 검색해 `--div 배당률`로 다시 계산한다
3. 뉴스·재료: `data/latest.json`의 news + 웹 검색(오늘 그 종목 기사, 업종 이슈, 해외 경쟁사·미국장)
4. 수급: flows.json이 장중에 받은 거면 마지막 날은 **잠정치**라고 말하고, 사용자가 토스 화면을 보여 주면 그 숫자를 쓴다
5. 최종 확률 = 기계 계산 확률에서 **±3%p 안에서만** 뉴스·수급으로 조정. 계산이 스스로 55%를 넘지 않는데 말로 55% 넘게 올리지 않는다
   (12/18에 60%라고 한 두 개가 모두 틀림). 이 확률은 기준 종가 대비라서, 아침에 시가로 사면 밤사이 몫의 이점은 없다고 알려 준다
6. 답 형식: 첫 줄에 **오름 확률 XX%**, 그 아래 (+)/(−) 근거를 숫자로, 확률을 바꿀 조건(가격·수급) 한두 개.
   "결정은 직접", "투자 권유 아님" 같은 문구는 붙이지 않는다 (사용자 요청). 확신이 없으면 확률로 말한다
- 같은 섹터 종목들은 최근 상관이 0.8~0.9로 같이 움직일 때가 많다 → 여러 종목을 판단하면 "사실상 같은 내기"인지 말해 준다
- 기준 종가 뒤로 가격이 이미 움직였으면(장전·장중) **지금 가격 기준 확률을 먼저** 말한다. 어제 종가 대비 확률만 말하면 이미 오른 몫 때문에 오해하게 된다 (사용자 지적)
- **확신 예측**(`auto.py`, group=확신)은 GitHub이 평일 18시 수집 때 그날 종가 기준으로 자동으로 적는다: 섹터별 170종목(`pool.py`) 중 확신이 큰 것만 섹터마다 1개, 하루 최대 10개를 골라 **1일~5일(일주일) 뒤를 하루씩** 적는다(`h`, 문턱 넘은 날 `star`). 과거 검증 적중 56~60%, 10일에 7일쯤 나온다. 사용자가 물은 종목도 1일부터 5일까지 하루씩 답하고 기록한다. 더 먼 날을 물으면 **1일 뒤부터 그날까지 빠짐없이** 보여 준다. 답할 때는 **'언제 얼마일 때 예측했고, 하루마다 얼마로 보는지'**(`game.forecast`의 pred와 70% 범위 lo~hi)를 가격으로 말한다(`auto.predict(X, h)`). 화면의 섹터 5종목(`sectors.py`)은 사용자가 '많으면 버겁다'고 해서 그대로 둔다. 미국 개별 종목은 '무조건 오름'보다 못해서 안 하고, 미국 섹터 ETF·지수는 한 달(20거래일) 예측을 따로 적는다(group=미국섹터, 전체 성적에 안 섞음). 12/24의 5개만 아침 가격 방식(장 초반 57%, 10시엔 52%)으로 만든 것. 결과가 나빠도 지우거나 기준을 뒤늦게 바꾸지 않는다. 방법을 바꾸면 검증 숫자와 바꾼 날짜를 남긴다
- **틀린 이유 검토**(`review.py`)는 GitHub이 07시·18시 수집 때 자동으로 한다: 예측 뒤 등락을 시장·섹터·종목 몫으로 나누고 유형별 성적을 말한 확률과 비교한다 (`game.json`의 `review`)
  - 채점 결과를 알려줄 때는 크게 빗나간 것(7%↑)의 원인을 꼭 같이 말하고, 뉴스로 재료를 확인한다
  - **한두 건으로 방법을 바꾸지 않는다.** 유형에 `alert`가 뜨면(20건·예측일 5일 이상인데 뚜렷이 못 맞힘) 2018~23년으로 고칠 방법을 고르고 2024년~로 확인해서, 둘 다 나아질 때만 `auto.py`에 넣고 날짜·숫자를 남긴다
- **장중에 물어보면** 지금 가격을 '오늘 종가'로 보고 `auto.features(…, 오늘)` → 거래량(volr)은 비우고 clv=0 → `auto.predict`로 계산한다 (2026-12-29 검증, 2025~26년 10시 가격 170종목: 전체 52%, 50%에서 5%p↑ 54%, 8%p↑ 57~59%, 12%p↑ 60~62%). 5일 새 반토막 난 종목처럼 회사 사정이 있는 급락은 계산이 '오름'이어도 뺀다
- 예측을 말할 때는 **예측일과 채점일을 꼭 같이** 적는다 (사용자가 가장 중요하게 봄). 휴장일은 `game.py`의 HOLIDAYS에 있다
- 답한 예측은 `data/game.json`의 `picks`에 추가한다 (made_at, ticker, name, direction, prob_up, ref_date, ref_price, target_date, why). collect.py가 자동 채점, 성적은 `python game.py`
- 사용자의 보유(평단·수량)는 대화에서만 쓰고 저장소에 올리지 않는다

## "OO, OO 단타 분석해줘" (에이전트 분업 — 사용자가 말한 국내 종목만)
1. `git pull`. 종목 이름 → 코드는 `data/latest.json`이나 `sectors.py`에서 찾는다 (없으면 사용자에게 확인)
2. 작업실 화면: 집 미리보기 서버가 꺼져 있으면 켜고(`python -m http.server 8502`, 백그라운드) http://localhost:8502/web/agents.html 를 알려 준다
3. `agents.py start 코드…` → 분석 번호(RUN). `agents.py log RUN boss 자료 "…"`로 반장 진행도 남긴다
4. `deep.py 코드…` (토스 기관별 1년(250거래일)·공매도·시세·뉴스·공시 → `data/deep/코드.json`). 실패한 종목은 이유를 알려 주고 뺀다
5. 종목마다 에이전트를 **동시에** 띄운다 (Agent 도구, 한 메시지에 여러 개, general-purpose):
   프롬프트 = "`prompts/danta-analyst.md`를 읽고 그대로 해. RUN=…, CODE=…, 종목=…"
   - 판정은 `agents.py card`가 신호대로 기계적으로 정한다 (통한 진입법의 오늘신호 → 진입 조건 충족). 에이전트 의견은 agent_verdict·cautions
6. 다 끝나면 카드들을 읽고 확인(숫자가 deep 파일과 맞는지) → `agents.py finish RUN "총평 한 줄 (40자 안팎, 종목별 내용은 화면이 카드에서 자동으로 번호 목록을 만든다)"`
7. `git add data/agents` → commit → push (휴대폰 다시보기용). `data/deep/`, `notes/`는 올리지 않는다 (.gitignore)
8. 사용자에게 종목별 판정·주된 주체·핵심 조건을 짧게
- 사용자 종목 메모는 `notes/코드.md` (예: `notes/126340.md`). 메모의 "에이전트에게 요청"도 따른다
- 공시는 `.env`의 `DART_API_KEY`가 있어야 받는다 (값은 읽지 않기)
