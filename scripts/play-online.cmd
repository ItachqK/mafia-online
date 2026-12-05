@echo on
@echo off
rem ============================================================
rem  Мафия по сети — играть через интернет с этого ПК.
rem  Постоянный адрес: https://itachqk-mafia.serveousercontent.com
rem  (имя закреплено за ключом .serveo\serveo_key)
rem  При обрыве туннель сам возвращается на ТОТ ЖЕ адрес,
rem  браузеры игроков переподключаются сами.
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

echo [2/2] Туннель serveo: https://itachqk-mafia.serveousercontent.com
echo.

if exist ".serveo\serveo_key" (
  set TUNNEL=-i .serveo\serveo_key -R itachqk-mafia:80:localhost:3000
) else (
  echo Нет ключа .serveo\serveo_key — анонимная ссылка будет меняться!
  set TUNNEL=-R 80:localhost:3000
)

:loop
ssh -o StrictHostKeyChecking=no -o ServerAliveInterval=15 -o ServerAliveCountMax=4 -o ExitOnForwardFailure=yes %TUNNEL% serveo.net
echo.
echo === Туннель оборвался, переподключаемся через 5 секунд... ===
timeout /t 5 /nobreak >nul
goto loop
