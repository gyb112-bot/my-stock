@echo off
rem Toss investor flows: git pull -> flows.py -> push data/flows.json only.
rem Read-only (no order features). Keys stay in .env and are never committed.
rem Double-click to run by hand. Task Scheduler runs it with the argument "auto" (no pause).
cd /d "%~dp0"
set PYTHONIOENCODING=utf-8
if not exist data\logs mkdir data\logs
for /f %%i in ('powershell -NoProfile -Command "Get-Date -Format yyyy-MM-dd"') do set D=%%i
for /f %%i in ('powershell -NoProfile -Command "Get-Date -Format yyyy-MM-dd_HH:mm"') do set T=%%i
set LOG=data\logs\flows_%D%.log
echo ===== %T% ===== >> "%LOG%"

echo [1/3] git pull
git pull --rebase --autostash >> "%LOG%" 2>&1
if errorlevel 1 (
  echo git pull failed. See %LOG%
  echo git pull failed >> "%LOG%"
  goto end
)

echo [2/3] flows.py (1-2 min)
".venv\Scripts\python.exe" flows.py >> "%LOG%" 2>&1
if errorlevel 1 (
  echo flows.py failed. Nothing uploaded. See %LOG%
  echo flows.py failed >> "%LOG%"
  goto end
)

echo [3/3] upload data/flows.json
git add data/flows.json
git diff --cached --quiet && (
  echo No change in flows.json >> "%LOG%"
  echo No change.
  goto end
)
git commit -m "flows %T%" >> "%LOG%" 2>&1
for /l %%n in (1,1,3) do (
  git pull --rebase --autostash >> "%LOG%" 2>&1
  git push >> "%LOG%" 2>&1 && (
    echo Uploaded. >> "%LOG%"
    echo Done. Uploaded.
    goto end
  )
  timeout /t 10 /nobreak > nul
)
echo push failed. See %LOG%
echo push failed >> "%LOG%"

:end
if /i not "%~1"=="auto" (
  echo.
  echo Log: %LOG%
  pause
)
