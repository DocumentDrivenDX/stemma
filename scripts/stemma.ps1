# Runs Stemma's command line for the plugin on Windows without Git Bash. It does
# what stemma.sh does: on first use it fetches the pinned Bun into the plugin's
# own data directory, checks it against the digest below, and uses only that
# copy. It installs nothing else and changes no system or shell setting,
# PowerShell's execution policy included. It runs in Windows PowerShell 5.1 and
# in PowerShell 7. Claude runs this; there is nothing for a person to set up.
#
#   powershell -NoProfile -File stemma.ps1 <absolute data directory> setup
#   powershell -NoProfile -File stemma.ps1 <absolute data directory> <command> [options]
#
# The plugin declares its MCP server as a `sh` command, so a host does not start
# it through this script. For `mcp`, nothing is ever fetched here either.
#
# STEMMA_BUN_ARCHIVE names a local copy of the archive to use instead of
# fetching it. It is checked against the same digest.
#
# There is no param() block: PowerShell would read the command line's own
# options, such as --project, as parameters of this script. Keep this file ASCII:
# Windows PowerShell reads a file without a byte order mark in the ANSI code page.
Set-StrictMode -Version 3.0
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$version = '1.4.5'
$platform = 'windows-x64-baseline'
# The digest the npm registry publishes for the @oven package.
$integrity = '/U3Dc74uGqE6EUqef7mPtg9KwJs7iJH4JHRMfIZIn18MrJh6Xz4gVvWDXRvzCL2j8wPlTnJVyrO4n7Qq4uM7TQ=='

function Stop-Stemma([string]$why) {
  [Console]::Error.WriteLine("stemma: $why Nothing was checked.")
  exit 4
}

# One argument as a Windows program reads it back from its command line. Both
# versions of PowerShell are given the same line; 5.1, left to itself, loses the
# quotation marks inside an argument.
function ConvertTo-Argument([string]$value) {
  if ($value -ne '' -and $value -notmatch '[\s"]') { return $value }
  $escaped = [regex]::Replace($value, '(\\*)"', '$1$1\"')
  $escaped = [regex]::Replace($escaped, '(\\+)$', '$1$1')
  return '"' + $escaped + '"'
}

# Starts a program in the plugin root, so that no bunfig.toml or .env of another
# directory is near. Its input, output and errors are this process's own, byte
# for byte, unless its output is asked for. The caller's environment is not changed.
function Start-Program([string]$file, [string[]]$arguments, [hashtable]$environment, [bool]$capture) {
  $start = New-Object System.Diagnostics.ProcessStartInfo
  $start.FileName = $file
  $start.Arguments = (@(foreach ($argument in $arguments) { ConvertTo-Argument $argument }) -join ' ')
  $start.UseShellExecute = $false
  $start.WorkingDirectory = $root
  foreach ($name in $environment.Keys) { $start.EnvironmentVariables[$name] = $environment[$name] }
  $start.RedirectStandardOutput = $capture
  $process = [System.Diagnostics.Process]::Start($start)
  $output = ''
  if ($capture) { $output = $process.StandardOutput.ReadToEnd() }
  $process.WaitForExit()
  return @{ Code = $process.ExitCode; Output = $output }
}

# An argument such as 105,106 typed without quotation marks arrives as a list.
$given = @(foreach ($argument in $args) { if ($argument -is [array]) { $argument -join ',' } else { [string]$argument } })
if ($given.Count -lt 2) { Stop-Stemma 'usage: stemma.ps1 <absolute data directory> setup | <command> [options].' }
$data = $given[0]
$rest = @($given[1..($given.Count - 1)])
if ($data.Contains('${')) { Stop-Stemma "the plugin's data directory was not filled in." }
if ($data -notmatch '^([A-Za-z]:[\\/]|\\\\)') { Stop-Stemma 'the data directory must be an absolute path.' }

$root = Split-Path -Parent $PSScriptRoot

$machine = $env:PROCESSOR_ARCHITEW6432
if (-not $machine) { $machine = $env:PROCESSOR_ARCHITECTURE }
if ($machine -ne 'AMD64') { Stop-Stemma "this launcher runs on 64-bit x86 Windows only, and this computer is not one ($machine). Elsewhere, use stemma.sh." }

$dir = Join-Path $data "bun-$version"
$bun = Join-Path $dir 'bun.exe'
$isolation = @('--no-install', '--no-env-file', '--config=NUL')

function Test-Ready {
  if (-not (Test-Path -LiteralPath $bun -PathType Leaf)) { return $false }
  try {
    $said = Start-Program $bun @('--no-env-file', '--config=NUL', '--version') @{} $true
  } catch {
    return $false
  }
  return $said.Code -eq 0 -and $said.Output.Trim() -ceq $version
}

if (-not (Test-Ready)) {
  if ($rest[0] -ceq 'mcp') { Stop-Stemma 'the MCP server needs the one-time setup, which is never run for it. Run setup.' }
  $tar = Join-Path $env:SystemRoot 'System32\tar.exe'
  if (-not (Test-Path -LiteralPath $tar -PathType Leaf)) { Stop-Stemma "$tar is needed for setup and was not found." }
  $work = Join-Path $data ('download.' + [IO.Path]::GetRandomFileName())
  [void][IO.Directory]::CreateDirectory($work)
  try {
    $archive = Join-Path $work 'bun.tgz'
    $url = "https://registry.npmjs.org/@oven/bun-$platform/-/bun-$platform-$version.tgz"
    if ($env:STEMMA_BUN_ARCHIVE) {
      [Console]::Error.WriteLine("stemma: one-time setup: unpacking Bun $version from a local archive into $data.")
      try { Copy-Item -LiteralPath $env:STEMMA_BUN_ARCHIVE -Destination $archive } catch { Stop-Stemma 'the local archive cannot be read.' }
    } else {
      [Console]::Error.WriteLine("stemma: one-time setup: fetching Bun $version (a download of some tens of MB) from $url into $data. Nothing outside that directory changes.")
      try {
        # For this process only. Windows PowerShell may otherwise offer an older protocol.
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        (New-Object Net.WebClient).DownloadFile($url, $archive)
      } catch {
        Stop-Stemma 'the download failed. Check the network connection, then run the command again.'
      }
    }
    $sha = [Security.Cryptography.SHA512]::Create()
    $stream = [IO.File]::OpenRead($archive)
    try { $actual = [Convert]::ToBase64String($sha.ComputeHash($stream)) } finally { $stream.Dispose(); $sha.Dispose() }
    if ($actual -cne $integrity) { Stop-Stemma 'the archive does not match its pinned digest, so nothing was unpacked or run.' }
    $unpacked = Join-Path $work 'unpacked'
    [void][IO.Directory]::CreateDirectory($unpacked)
    $done = Start-Program $tar @('-xzf', $archive, '-C', $unpacked, 'package/bin/bun.exe') @{} $false
    if ($done.Code -ne 0) { Stop-Stemma 'the archive could not be unpacked.' }
    [void][IO.Directory]::CreateDirectory($dir)
    Move-Item -LiteralPath (Join-Path $unpacked 'package\bin\bun.exe') -Destination $bun -Force
  } finally {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
  }
  if (-not (Test-Ready)) { Stop-Stemma 'the fetched Bun does not run on this computer.' }
}

# The command line has a `setup` of its own, which records a project's inputs and
# always takes --input. Without it, `setup` is this script's.
if ($rest[0] -ceq 'setup' -and -not ($rest | Where-Object { $_ -ceq '--input' -or $_ -clike '--input=*' })) {
  [Console]::Out.WriteLine("Bun $version is ready in $dir.")
  exit 0
}

$cli = Join-Path $root 'dist\stemma.js'
if (-not (Test-Path -LiteralPath $cli -PathType Leaf)) { Stop-Stemma 'this copy of the plugin holds no built command line.' }
# Nothing is written for a server that has not been asked for anything.
$cache = Join-Path $data 'transpiler-cache'
if ($rest[0] -ceq 'mcp') { $cache = '0' }
# The data directory also holds the pinned Typst, which `build report --pdf` fetches and checks.
$done = Start-Program $bun ($isolation + @($cli) + $rest) @{ BUN_RUNTIME_TRANSPILER_CACHE_PATH = $cache; STEMMA_DATA = $data; STEMMA_CALLER_DIR = (Get-Location -PSProvider FileSystem).ProviderPath } $false
exit $done.Code
