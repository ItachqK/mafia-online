@echo off
rem ============================================================
rem  Мафия по сети — играть через интернет с этого ПК.
rem  Поднимает сервер (если не запущен) и serveo-туннель.
rem  При обрыве туннель перезапускается сам; НОВЫЙ адрес будет
rem  напечатан ниже. Игроки возвращаются по коду возврата.
rem  Остановить: закрыть это окно.
rem ============================================================
cd /d "%~dp0"
chcp 65001 >nul

rem Сервер уже слушает :3000?
powershell -NoProfile -Command "try { (Invoke-WebRequest -Uri http://localhost:3000/healthz -UseBasicParsing -TimeoutSec 3).Content | Out-Null; exit 0 } catch { exit 1 }"
if errorlevel 1 (
  echo [1/2] Запускаем сервер на :3000...
  start "mafia-server" cmd /c "npx tsx server\src\index.ts"
  timeout /t 5 /nobreak >nul
) else (
  echo [1/2] Сервер уже работает.
)

echo [2/2] Туннель serveo. Ctrl+C или закрыть окно — стоп.
echo.
echo  ВАЖНО: адрес меняется при каждом переподключении.
echo  Пусть игроки запишут свой КОД ВОЗВРАТА из игры.
echo.

:loop
ssh -o StrictHostKeyChecking=no -o ServerAliveInterval=15 -o ServerAliveCountMax=4 -o ExitOnForwardFailure=yes -R 80:localhost:3000 serveo.net
echo.
echo === Туннель оборвался, переподключаемся через 3 секунды... ===
timeout /t 3 /nobreak >nul
goto loop
