# 집 PC 설정 (Windows) — 토스 수급 받기

수급(외국인·기관·개인 매매, 공매도)은 토스에 등록한 IP에서만 받을 수 있어서 집 PC에서 받는다.
한 번 설정하면 이후에는 장 마감 뒤 **5번·6번만** 하면 된다.

> 토스 키는 주문까지 할 수 있는 키다. 채팅·메신저에 붙여넣지 말고 `.env` 파일에만 넣는다.
> `.env`는 `.gitignore`에 들어 있어서 GitHub에 올라가지 않는다.

## 0. 토스에 집 IP 등록
1. 집 PC에서 네이버에 "내 IP" 검색 → 공인 IP 확인
2. 토스증권 웹(WTS) → 설정 → Open API → **허용 IP 관리**에 등록 (회사 IP가 있으면 지우기)
3. 집 인터넷 IP는 공유기 재시작 등으로 가끔 바뀐다. "IP가 토스에 등록되지 않았어요"가 뜨면 다시 등록

## 1. 프로그램 설치 (한 번만)
- Python 3.12: https://www.python.org/downloads/windows/ — 설치 첫 화면에서 **"Add python.exe to PATH" 체크**
- Git: https://git-scm.com/download/win — 기본 설정 그대로
- 설치 뒤 PowerShell을 새로 연다

## 2. 저장소 내려받기 (한 번만)
```
cd $HOME\Documents
git clone https://github.com/gyb112-bot/my-stock
cd my-stock
```

## 3. 파이썬 환경 (한 번만)
```
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

## 4. 키 넣기 (한 번만)
```
notepad .env
```
"새 파일을 만들까요?" → 예. 아래 두 줄을 쓰고 `=` 뒤에 토스 화면의 복사 버튼으로 값을 붙여넣고 저장:
```
TOSS_CLIENT_ID=
TOSS_CLIENT_SECRET=
```
확인 (값은 안 나오고 "토스 키 등록됨"만 나와야 함):
```
.\.venv\Scripts\python.exe -c "import toss; print(toss.key_status())"
```

## 5. 수급 받기 (장 마감 뒤 매일)
```
cd $HOME\Documents\my-stock
git pull
$env:PYTHONIOENCODING='utf-8'
.\.venv\Scripts\python.exe flows.py
```
마지막에 "수급 ○○종목 새로 받음 → data/flows.json"이 나오면 성공.

## 6. 올리기 (매일)
처음 한 번만:
```
git config user.name "gyb112-bot"
git config user.email "gyb112-bot@users.noreply.github.com"
```
매일:
```
git add data/flows.json
git commit -m "수급 업데이트"
git push
```
처음 push 때 GitHub 로그인 창이 뜨면 로그인. 1~2분 뒤 사이트 새로고침.

## 7. 한 번에 하기: `run_flows.bat` (5번·6번 자동)
프로젝트 폴더의 `run_flows.bat`을 **더블클릭**하면 git pull → 수급 받기 → `data/flows.json`만 올리기를 한 번에 한다.
- 기록은 `data/logs/flows_날짜.log` (GitHub에 안 올라감)
- 6번의 `git config` 두 줄과 첫 GitHub 로그인은 미리 해 둬야 한다

### 평일 저녁 자동 실행 (작업 스케줄러)
PowerShell에 한 줄 (시각·폴더는 바꿔서, 폴더 경로에 띄어쓰기가 없어야 함). 그 시각에 PC가 켜져 있고 로그인돼 있어야 돈다:
```
schtasks /create /tn "my-stock-flows" /tr "E:\gyb\my-stock\run_flows.bat auto" /sc weekly /d MON,TUE,WED,THU,FRI /st 18:30
```
- 지금 바로 한 번 시험: `schtasks /run /tn "my-stock-flows"`
- 끄기: `schtasks /delete /tn "my-stock-flows" /f`

## 오류가 나면
- "IP가 토스에 등록되지 않았어요" → 0번 다시
- "토스 키가 맞지 않거나 토큰이 만료됐어요" → `.env` 값 앞뒤 공백 확인, 최신 재발급 값인지 확인
- 키 하나에 토큰은 1개만 유효하다. 같은 키를 여러 PC에서 동시에 쓰지 않는다
- 그 밖의 오류는 오류 문장을 그대로 Claude에게 보여 준다 (키 값은 화면에 안 나온다)
