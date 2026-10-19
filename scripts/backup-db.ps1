<#
.SYNOPSIS
  Makes a verified, restorable backup (pg_dump) of a PostgreSQL database.

.DESCRIPTION
  - The database URL is read ONLY from an environment variable (default
    BACKUP_DATABASE_URL). It is never read from a file and never passed as an
    argument.
  - The URL, password and host are never printed or written anywhere. The
    screen shows only a short fingerprint of host+port+database.
  - You must say which host you expect (-ExpectedHost). If the URL points
    anywhere else, the script stops before connecting.
  - The dump goes to a folder OUTSIDE the project (-OutDir).
  - The dump is verified with `pg_restore --list`, a SHA-256 file and a manifest
    (with row counts of key tables) are written next to it.
  - The database is only READ. Nothing in it is changed or deleted.

.PARAMETER ExpectedHost
  The database host name you expect (exactly, e.g. localhost). Compared without
  case. If it differs from the URL's host, nothing is done.

.PARAMETER OutDir
  Folder for the backup files. Must be outside the project / any git folder.

.PARAMETER UrlEnvVar
  Name of the environment variable holding the URL. Default BACKUP_DATABASE_URL.
  "DATABASE_URL" is refused on purpose (it is the app's own variable).

.PARAMETER ExpectedDatabase
  Optional. If given, the database name in the URL must match it.

.EXAMPLE
  .\scripts\backup-db.ps1 -ExpectedHost localhost -OutDir D:\GK-backups

.NOTES
  Exit codes: 0 ok, 2 setup/usage problem, 3 tools/version problem,
  4 cannot connect, 5 dump failed, 6 verification failed, 9 unexpected error.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$ExpectedHost,
  [Parameter(Mandatory = $true)][string]$OutDir,
  [string]$UrlEnvVar = 'BACKUP_DATABASE_URL',
  [string]$ExpectedDatabase = ''
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

# Tables that must be present in a good backup, and whose rows are counted.
$RequiredTables = @('User', 'Customer', 'Order', 'OrderItem', 'CallLog', 'Callback',
  'DailyAssignment', 'Setting', 'StatusRule', 'AuditLog', '_prisma_migrations')

function Stop-Backup([int]$Code, [string]$Message) {
  # A half-written dump is renamed, never left looking like a good backup.
  if ($script:partialPath -and (Test-Path -LiteralPath $script:partialPath)) {
    Move-Item -LiteralPath $script:partialPath -Destination ($script:partialPath -replace '\.partial$', '.FAILED') -ErrorAction SilentlyContinue
  }
  Write-Host ''
  Write-Host "BACKUP STOPPED: $Message" -ForegroundColor Red
  Write-Host 'Nothing was changed in the database.' -ForegroundColor Red
  exit $Code
}

function ConvertTo-QuotedArg([string]$Value) {
  return '"' + ($Value -replace '"', '\"') + '"'
}

# Runs a program, captures output without ever echoing it, passes connection
# settings only through the child's environment (so the password never appears
# on a command line).
function Invoke-Tool([string]$Exe, [string[]]$Arguments, [hashtable]$EnvVars) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $Exe
  $psi.Arguments = (($Arguments | ForEach-Object { ConvertTo-QuotedArg $_ }) -join ' ')
  $psi.UseShellExecute = $false
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.CreateNoWindow = $true
  if ($psi.EnvironmentVariables.ContainsKey($UrlEnvVar)) { $psi.EnvironmentVariables.Remove($UrlEnvVar) }
  foreach ($key in $EnvVars.Keys) { $psi.EnvironmentVariables[$key] = [string]$EnvVars[$key] }
  $proc = New-Object System.Diagnostics.Process
  $proc.StartInfo = $psi
  [void]$proc.Start()
  $errTask = $proc.StandardError.ReadToEndAsync()
  $out = $proc.StandardOutput.ReadToEnd()
  $proc.WaitForExit()
  return [pscustomobject]@{ ExitCode = $proc.ExitCode; StdOut = $out; StdErr = $errTask.Result }
}

function Get-Sha256Text([string]$Text) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $bytes = $sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($Text))
  return (($bytes | ForEach-Object { $_.ToString('x2') }) -join '')
}

$partialPath = $null
try {
  Write-Host 'GK CRM database backup' -ForegroundColor Cyan

  # ---- 1. Read and parse the URL (never printed) --------------------------
  if ($UrlEnvVar -ieq 'DATABASE_URL') {
    Stop-Backup 2 'Use a separate variable name (default BACKUP_DATABASE_URL), not DATABASE_URL, so the app''s own setting can never be backed up by mistake.'
  }
  $url = [Environment]::GetEnvironmentVariable($UrlEnvVar, 'Process')
  if ([string]::IsNullOrWhiteSpace($url)) {
    Stop-Backup 2 "The environment variable $UrlEnvVar is not set in this window. See docs/BACKUP.md, step 3."
  }
  $url = $url.Trim()

  $m = [regex]::Match($url, '^(?i)postgres(?:ql)?://(?<rest>.+)$')
  if (-not $m.Success) { Stop-Backup 2 "The value in $UrlEnvVar is not a postgresql:// address." }
  $rest = $m.Groups['rest'].Value
  $slash = $rest.IndexOf('/')
  if ($slash -lt 0) { Stop-Backup 2 "The value in $UrlEnvVar has no database name." }
  $authority = $rest.Substring(0, $slash)
  $pathAndQuery = $rest.Substring($slash + 1)
  $at = $authority.LastIndexOf('@')
  if ($at -lt 0) { Stop-Backup 2 "The value in $UrlEnvVar has no user name and password." }
  $userInfo = $authority.Substring(0, $at)
  $hostPort = $authority.Substring($at + 1)
  $colon = $userInfo.IndexOf(':')
  if ($colon -lt 0) { $dbUser = $userInfo; $dbPassword = '' }
  else { $dbUser = $userInfo.Substring(0, $colon); $dbPassword = $userInfo.Substring($colon + 1) }
  $dbUser = [Uri]::UnescapeDataString($dbUser)
  $dbPassword = [Uri]::UnescapeDataString($dbPassword)

  $dbHost = $hostPort
  $dbPort = '5432'
  $pm = [regex]::Match($hostPort, '^(?<h>\[[^\]]+\]|[^:]+)(?::(?<p>\d+))?$')
  if (-not $pm.Success) { Stop-Backup 2 "The host part of the address in $UrlEnvVar is not valid." }
  $dbHost = $pm.Groups['h'].Value.Trim('[', ']')
  if ($pm.Groups['p'].Success) { $dbPort = $pm.Groups['p'].Value }

  $qIndex = $pathAndQuery.IndexOf('?')
  if ($qIndex -ge 0) { $dbName = $pathAndQuery.Substring(0, $qIndex); $query = $pathAndQuery.Substring($qIndex + 1) }
  else { $dbName = $pathAndQuery; $query = '' }
  $dbName = [Uri]::UnescapeDataString($dbName)
  if ([string]::IsNullOrWhiteSpace($dbName) -or [string]::IsNullOrWhiteSpace($dbUser) -or [string]::IsNullOrWhiteSpace($dbHost)) {
    Stop-Backup 2 "The address in $UrlEnvVar is incomplete (host, user and database name are all needed)."
  }
  $sslMode = ''
  $sm = [regex]::Match($query, '(?:^|&)sslmode=(?<v>[a-z\-]+)', 'IgnoreCase')
  if ($sm.Success) { $sslMode = $sm.Groups['v'].Value }
  $url = $null

  # ---- 2. Is this the database you expect? --------------------------------
  if ($dbHost -ine $ExpectedHost.Trim()) {
    Stop-Backup 2 'The database host in the URL is not the host you said you expect (-ExpectedHost). Check you pasted the right address. Nothing was contacted.'
  }
  if ($ExpectedDatabase -ne '' -and $dbName -cne $ExpectedDatabase) {
    Stop-Backup 2 'The database name in the URL is not the one you said you expect (-ExpectedDatabase). Nothing was contacted.'
  }
  $isLocal = @('localhost', '127.0.0.1', '::1') -contains $dbHost.ToLowerInvariant()
  $fingerprint = (Get-Sha256Text ("{0}:{1}/{2}" -f $dbHost.ToLowerInvariant(), $dbPort, $dbName)).Substring(0, 8)
  $kind = 'REMOTE'
  if ($isLocal) { $kind = 'LOCAL' }
  Write-Host ("Target: {0} database, fingerprint {1} (the address itself is never shown)." -f $kind, $fingerprint)

  # ---- 3. Output folder must be outside the project / any git folder -------
  $outFull = [System.IO.Path]::GetFullPath($OutDir).TrimEnd('\')
  $repoRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..')).TrimEnd('\')
  if ($outFull -ieq $repoRoot -or $outFull.StartsWith($repoRoot + '\', [System.StringComparison]::OrdinalIgnoreCase)) {
    Stop-Backup 2 'The output folder is inside the project folder. Choose a folder outside the project (for example D:\GK-backups).'
  }
  $probe = $outFull
  while ($probe) {
    if (Test-Path -LiteralPath (Join-Path $probe '.git')) {
      Stop-Backup 2 'The output folder is inside a git folder. Choose a folder that is not part of any code project.'
    }
    $parent = Split-Path -Parent $probe
    if ([string]::IsNullOrEmpty($parent) -or $parent -eq $probe) { break }
    $probe = $parent
  }
  if (-not (Test-Path -LiteralPath $outFull)) { [void](New-Item -ItemType Directory -Path $outFull) }

  # ---- 4. Tools -------------------------------------------------------------
  $pgDump = Get-Command pg_dump -ErrorAction SilentlyContinue
  $pgRestore = Get-Command pg_restore -ErrorAction SilentlyContinue
  $psql = Get-Command psql -ErrorAction SilentlyContinue
  if (-not $pgDump -or -not $pgRestore -or -not $psql) {
    Stop-Backup 3 'pg_dump, pg_restore and psql must all be installed and on the PATH (they come with PostgreSQL; see docs/BACKUP.md, step 1).'
  }

  $connEnv = @{
    PGHOST = $dbHost; PGPORT = $dbPort; PGUSER = $dbUser; PGPASSWORD = $dbPassword
    PGDATABASE = $dbName; PGCONNECT_TIMEOUT = '20'
    PGOPTIONS = '-c default_transaction_read_only=on'
  }
  if ($sslMode -ne '') { $connEnv['PGSSLMODE'] = $sslMode }

  # ---- 5. Connect (read-only) and compare versions --------------------------
  $ver = Invoke-Tool $psql.Source @('-X', '-t', '-A', '-c', 'SHOW server_version_num') $connEnv
  if ($ver.ExitCode -ne 0 -or $ver.StdOut.Trim() -notmatch '^\d{5,6}$') {
    Stop-Backup 4 'Could not connect to the database (wrong address, password, network or firewall). Details are hidden to protect secrets.'
  }
  $serverMajor = [int][math]::Floor([int]$ver.StdOut.Trim() / 10000)
  $dv = Invoke-Tool $pgDump.Source @('--version') @{}
  $dm = [regex]::Match($dv.StdOut, '(\d+)(?:\.\d+)*')
  if (-not $dm.Success) { Stop-Backup 3 'Could not read the pg_dump version.' }
  $dumpMajor = [int]$dm.Groups[1].Value
  if ($dumpMajor -lt $serverMajor) {
    Stop-Backup 3 ("Your pg_dump is version {0} but the database server is version {1}. Install PostgreSQL {1} (or newer) command-line tools and try again." -f $dumpMajor, $serverMajor)
  }

  # ---- 6. Dump --------------------------------------------------------------
  $stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss') + 'Z'
  $baseName = "gk-crm_{0}_{1}" -f $fingerprint, $stamp
  $finalPath = Join-Path $outFull ($baseName + '.dump')
  $partialPath = $finalPath + '.partial'
  foreach ($p in @($finalPath, $partialPath, ($finalPath + '.FAILED'))) {
    if (Test-Path -LiteralPath $p) { Stop-Backup 2 'A backup file with this name already exists. Wait a second and run again; nothing is ever overwritten.' }
  }
  Write-Host 'Creating the dump (this can take a few minutes)...'
  $dump = Invoke-Tool $pgDump.Source @('--format=custom', '--no-owner', '--no-privileges', '--file', $partialPath) $connEnv
  if ($dump.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $partialPath) -or (Get-Item -LiteralPath $partialPath).Length -eq 0) {
    Stop-Backup 5 'pg_dump failed. Details are hidden to protect secrets.'
  }

  # ---- 7. Verify with pg_restore --list --------------------------------------
  $list = Invoke-Tool $pgRestore.Source @('--list', $partialPath) @{}
  if ($list.ExitCode -ne 0 -or [string]::IsNullOrWhiteSpace($list.StdOut)) {
    Stop-Backup 6 'The dump could not be read back by pg_restore --list.'
  }
  $missing = @()
  foreach ($t in $RequiredTables) {
    $pattern = '\sTABLE DATA public "?' + [regex]::Escape($t) + '"?\s'
    if ($list.StdOut -notmatch $pattern) { $missing += $t }
  }
  if ($missing.Count -gt 0) {
    Stop-Backup 6 ('The dump is missing expected tables: ' + ($missing -join ', ') + '. Is this the right database?')
  }
  $entryCount = ($list.StdOut -split "`r?`n" | Where-Object { $_ -and -not $_.StartsWith(';') }).Count

  # ---- 8. Row counts (read-only) ------------------------------------------------
  $counts = [ordered]@{}
  foreach ($t in $RequiredTables) {
    $c = Invoke-Tool $psql.Source @('-X', '-t', '-A', '-c', ('SELECT count(*) FROM "{0}"' -f $t)) $connEnv
    if ($c.ExitCode -eq 0 -and $c.StdOut.Trim() -match '^\d+$') { $counts[$t] = [int64]$c.StdOut.Trim() }
    else { $counts[$t] = $null }
  }

  # ---- 9. Finish: rename, checksum, manifest --------------------------------------
  Move-Item -LiteralPath $partialPath -Destination $finalPath
  $partialPath = $null
  $hash = (Get-FileHash -LiteralPath $finalPath -Algorithm SHA256).Hash.ToLowerInvariant()
  $size = (Get-Item -LiteralPath $finalPath).Length
  Set-Content -LiteralPath ($finalPath + '.sha256') -Value ("{0}  {1}" -f $hash, (Split-Path -Leaf $finalPath)) -Encoding ASCII
  Set-Content -LiteralPath ($finalPath + '.list.txt') -Value $list.StdOut -Encoding UTF8
  $manifest = [ordered]@{
    createdUtc         = (Get-Date).ToUniversalTime().ToString('o')
    file               = (Split-Path -Leaf $finalPath)
    sha256             = $hash
    sizeBytes          = $size
    databaseKind       = $kind
    databaseFingerprint = $fingerprint
    serverMajorVersion = $serverMajor
    pgDumpMajorVersion = $dumpMajor
    listEntries        = $entryCount
    rowCounts          = $counts
  }
  $manifestPath = $finalPath + '.manifest.json'
  ($manifest | ConvertTo-Json -Depth 4) | Set-Content -LiteralPath $manifestPath -Encoding UTF8

  Write-Host ''
  Write-Host 'BACKUP OK AND VERIFIED' -ForegroundColor Green
  Write-Host ("  Folder : {0}" -f $outFull)
  Write-Host ("  Files  : {0}" -f (Split-Path -Leaf $finalPath))
  Write-Host ("           {0}.sha256, .manifest.json, .list.txt" -f (Split-Path -Leaf $finalPath))
  Write-Host ("  Size   : {0:N0} bytes, SHA-256 {1}" -f $size, $hash)
  Write-Host ''
  Write-Host 'NEXT: copy the .dump and the .sha256 file to a SECOND device, then check the' -ForegroundColor Yellow
  Write-Host 'SHA-256 there matches (see docs/BACKUP.md, step 6).' -ForegroundColor Yellow
  exit 0
}
catch {
  # Never print the exception message: it could contain connection details.
  if ($partialPath -and (Test-Path -LiteralPath $partialPath)) {
    Move-Item -LiteralPath $partialPath -Destination ($partialPath -replace '\.partial$', '.FAILED') -ErrorAction SilentlyContinue
  }
  Stop-Backup 9 ("Unexpected error ({0}, script line {1}). Details are hidden to protect secrets." -f $_.Exception.GetType().Name, $_.InvocationInfo.ScriptLineNumber)
}
