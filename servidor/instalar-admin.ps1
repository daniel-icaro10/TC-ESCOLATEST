# Parte do instalar.bat que precisa de administrador (o instalar.bat chama este arquivo pedindo permissao).
#  - instala o Node.js LTS, se faltar ou se a versao for antiga
#  - libera a porta do portal no firewall do Windows (rede privada/dominio)
#  - desliga a suspensao e a hibernacao na tomada (o servidor precisa ficar no ar)
# O resultado fica em dados\instalar.log, para o instalar.bat mostrar se algo deu errado.
param([int]$Porta = 8787)
$ErrorActionPreference = 'Stop'
$log = Join-Path $PSScriptRoot 'dados\instalar.log'
New-Item -ItemType Directory -Force (Split-Path $log) | Out-Null
function Registrar($msg) { $linha = "$(Get-Date -Format 'dd/MM/yyyy HH:mm:ss') $msg"; Write-Host $msg; Add-Content -Path $log -Value $linha }

function Achar-Node {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  $padrao = Join-Path $env:ProgramFiles 'nodejs\node.exe'
  if (Test-Path $padrao) { return $padrao }
  return $null
}
function Node-Serve($exe) {
  # mesma regra do server.js: 22.13+ (ou 23.4+, ou 24+)
  if (-not $exe) { return $false }
  $v = (& $exe -p 'process.versions.node' 2>$null)
  if (-not $v) { return $false }
  $p = $v.Trim().Split('.') | ForEach-Object { [int]$_ }
  return -not ($p[0] -lt 22 -or ($p[0] -eq 22 -and $p[1] -lt 13) -or ($p[0] -eq 23 -and $p[1] -lt 4))
}

$falhou = $false

# ---------- Node.js ----------
try {
  if (Node-Serve (Achar-Node)) {
    Registrar "Node.js ja instalado: $(& (Achar-Node) -v)"
  } else {
    Registrar 'Instalando o Node.js (versao LTS). Isso pode levar alguns minutos...'
    $instalado = $false
    if (Get-Command winget -ErrorAction SilentlyContinue) {
      & winget install -e --id OpenJS.NodeJS.LTS --silent --accept-package-agreements --accept-source-agreements --disable-interactivity | Out-Host
      $instalado = Node-Serve (Achar-Node)
      if (-not $instalado) { Registrar 'O winget nao conseguiu instalar. Tentando baixar direto do site do Node.js...' }
    }
    if (-not $instalado) {
      [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
      $arq = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
      $lista = Invoke-RestMethod -UseBasicParsing 'https://nodejs.org/dist/index.json'
      $versao = ($lista | Where-Object { $_.lts } | Select-Object -First 1).version
      $msi = Join-Path $env:TEMP "node-$versao-$arq.msi"
      Registrar "Baixando o Node.js $versao ($arq)..."
      Invoke-WebRequest -UseBasicParsing "https://nodejs.org/dist/$versao/node-$versao-$arq.msi" -OutFile $msi
      $p = Start-Process msiexec.exe -ArgumentList '/i', "`"$msi`"", '/qn', '/norestart' -Wait -PassThru
      Remove-Item $msi -ErrorAction SilentlyContinue
      if ($p.ExitCode -ne 0 -and $p.ExitCode -ne 3010) { throw "o instalador do Node.js terminou com erro $($p.ExitCode)" }
      $instalado = Node-Serve (Achar-Node)
    }
    if (-not $instalado) { throw 'o Node.js nao ficou instalado' }
    Registrar "Node.js instalado: $(& (Achar-Node) -v)"
  }
} catch {
  $falhou = $true
  Registrar "ERRO ao instalar o Node.js: $($_.Exception.Message)"
  Registrar 'Sem internet? Baixe a versao LTS em https://nodejs.org em outro computador, instale aqui e rode o instalar.bat de novo.'
}

# ---------- Firewall ----------
try {
  $nome = 'Portal escolar'
  Get-NetFirewallRule -DisplayName $nome -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  New-NetFirewallRule -DisplayName $nome -Direction Inbound -Action Allow -Protocol TCP -LocalPort $Porta -Profile Private, Domain | Out-Null
  Registrar "Firewall: porta $Porta liberada para a rede da escola (rede privada)."
  $publicas = Get-NetConnectionProfile -ErrorAction SilentlyContinue | Where-Object { $_.NetworkCategory -eq 'Public' }
  foreach ($r in $publicas) {
    Registrar "ATENCAO: a rede '$($r.Name)' esta marcada como PUBLICA no Windows. Os outros computadores so conseguem entrar se ela for PRIVADA (Configuracoes > Rede e Internet > propriedades da rede > Rede privada)."
  }
} catch {
  $falhou = $true
  Registrar "ERRO ao liberar o firewall: $($_.Exception.Message)"
}

# ---------- Energia ----------
try {
  & powercfg /change standby-timeout-ac 0
  & powercfg /change hibernate-timeout-ac 0
  Registrar 'Energia: suspensao e hibernacao desligadas quando o computador esta na tomada.'
} catch {
  Registrar "Aviso: nao consegui mudar a energia ($($_.Exception.Message)). Desligue a suspensao manualmente."
}

if ($falhou) { exit 1 } else { exit 0 }
