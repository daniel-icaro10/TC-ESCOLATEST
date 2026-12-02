@echo off
setlocal
cd /d "%~dp0"
title Instalacao do Portal escolar
set "PORTA=8787"
set "LOG=%~dp0dados\instalar.log"

echo ==========================================================
echo   Instalacao do Portal escolar neste computador
echo ==========================================================
echo.
echo Este computador vai ser o servidor da escola: precisa ficar ligado
echo e na mesma rede da catraca.
echo.

if not exist "..\public\index.html" (
  echo ERRO: nao achei a pasta "public" ao lado da pasta "servidor".
  echo Copie a pasta do sistema INTEIRA para este computador e rode de novo.
  echo.
  pause
  exit /b 1
)
if not exist dados mkdir dados
if exist "%LOG%" del "%LOG%"

rem ---------- 1. Node.js, firewall e energia (como administrador) ----------
echo [1/4] Node.js, firewall e energia.
echo       O Windows vai pedir permissao de administrador: clique em SIM.
echo.
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $p = Start-Process powershell -Verb RunAs -Wait -PassThru -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','\"%~dp0instalar-admin.ps1\"','-Porta','%PORTA%'; exit $p.ExitCode } catch { exit 99 }"
set "RES=%errorlevel%"
if "%RES%"=="99" (
  echo ERRO: a permissao de administrador foi negada. Rode o instalar.bat de novo e clique em SIM.
  echo.
  pause
  exit /b 1
)
if exist "%LOG%" (
  echo       Resultado:
  powershell -NoProfile -Command "Get-Content -LiteralPath '%LOG%' -Tail 8 | ForEach-Object { '         ' + $_ }"
  echo.
)

rem o PATH desta janela ainda e o antigo: acrescenta a pasta padrao do Node
set "PATH=%ProgramFiles%\nodejs;%PATH%"
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a<22||(a===22&&b<13)||(a===23&&b<4)?1:0)" >nul 2>nul
if errorlevel 1 (
  echo ERRO: o Node.js 22.13 ou mais novo nao esta disponivel neste computador.
  echo Veja as mensagens acima. Sem internet: baixe a versao LTS em https://nodejs.org
  echo em outro computador, instale aqui e rode o instalar.bat de novo.
  echo.
  pause
  exit /b 1
)
for /f "delims=" %%v in ('node -v') do echo       Node.js %%v pronto.
echo.

rem ---------- 2. Abrir sozinho com o Windows ----------
echo [2/4] Configurando para o sistema abrir sozinho quando o Windows ligar.
set "ATALHO=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Portal escolar.bat"
> "%ATALHO%" echo @echo off
>> "%ATALHO%" echo start "Portal escolar" /min cmd /c ""%~dp0rodar-sempre.bat""
echo       Pronto. Para desligar depois: parar-inicio-automatico.bat
echo.

rem ---------- 3. Atalho na area de trabalho ----------
echo [3/4] Criando o atalho "Portal escolar" na area de trabalho.
powershell -NoProfile -Command "$d = [Environment]::GetFolderPath('Desktop'); Set-Content -LiteralPath (Join-Path $d 'Portal escolar.url') -Value '[InternetShortcut]','URL=http://localhost:%PORTA%/'"
echo.

rem ---------- 4. Abrir o sistema agora ----------
echo [4/4] Abrindo o sistema.
netstat -ano | findstr /r /c:":%PORTA% .*LISTENING" >nul
if not errorlevel 1 (
  echo       O sistema ja estava aberto neste computador.
  goto aberto
)
start "Portal escolar" /min cmd /c ""%~dp0rodar-sempre.bat""
set /a ESPERA=0
:esperar
ping -n 2 127.0.0.1 >nul
netstat -ano | findstr /r /c:":%PORTA% .*LISTENING" >nul
if not errorlevel 1 goto aberto
set /a ESPERA+=1
if %ESPERA% lss 30 goto esperar
echo ERRO: o sistema nao abriu. Veja o registro em "%~dp0dados\servidor.log".
echo.
pause
exit /b 1

:aberto
start "" "http://localhost:%PORTA%/"
echo.
echo ==========================================================
echo   Instalacao concluida!
echo ==========================================================
echo.
echo  Neste computador:   http://localhost:%PORTA%
echo  Nos outros computadores da escola, use um destes enderecos:
powershell -NoProfile -Command "Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | ForEach-Object { '                     http://' + $_.IPAddress + ':%PORTA%' }"
echo.
echo  Proximos passos (no navegador que acabou de abrir):
echo   1. Crie o usuario administrador (so na primeira vez).
echo   2. Configure a catraca em Controle de acesso ^> Conexao com a catraca.
echo.
echo  O sistema fica rodando numa janela minimizada "Portal escolar".
echo  Nao feche essa janela. Deixe o Windows entrar sozinho neste usuario.
echo.
pause
