@echo off
rem ============================================================
rem  Мафия по сети — играть через интернет с этого ПК.
rem  Поднимает сервер (если не запущен) и serveo-туннель,
rem  печатает публичную ссылку. Бесплатно, без аккаунтов.
rem ============================================================
cd /d "%~dp0"

rem Сервер уже слушает :3000?
powershell -NoProfile -Command "try { (Invoke-WebRequest -Uri http://localhost:3000/healthz -UseBasicParsing -TimeoutSec 3).Content | Out-Null; exit 0 } catch { exit 1 }"
if errorlevel 1 (
  echo [1/2] Запускаем сервер на :3000...
  start "mafia-server" cmd /c "npx tsx server\src\index.ts"
  timeout /t 4 /nobreak >nul
) else (
  echo [1/2] Сервер уже работает.
)

echo [2/2] Открываем туннель serveo (Ctrl+C — остановить)...
echo.
echo Ссылку для друзей увидите ниже, после строки Forwarding.
echo.
ssh -o StrictHostKeyChecking=no -o ServerAliveInterval=15 -R 80:localhost:3000 serveo.net
