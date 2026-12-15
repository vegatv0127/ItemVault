param(
    [string]$Token = $env:WASMER_TOKEN,
    [string]$TargetDir = (Join-Path $HOME "itemvault-web")
)

$ErrorActionPreference = "Continue"

if (-not (Get-Command wasmer -ErrorAction SilentlyContinue)) {
    Write-Host "Wasmer CLI is not installed. Installing Wasmer for Windows..." -ForegroundColor Yellow
    iex "& {$(irm https://win.wasmer.io)}"
    $env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User")
}

# Forward Windows system proxy (e.g. 192.168.43.1:44355) to wasmer.exe if enabled
if ([string]::IsNullOrWhiteSpace($env:HTTPS_PROXY)) {
    try {
        $inet = Get-ItemProperty "HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings" -ErrorAction SilentlyContinue
        if ($inet.ProxyEnable -eq 1 -and -not [string]::IsNullOrWhiteSpace($inet.ProxyServer)) {
            $proxyVal = $inet.ProxyServer.Trim()
            if ($proxyVal -notmatch '^[a-zA-Z]+://') { $proxyVal = "http://$proxyVal" }
            $env:HTTP_PROXY = $proxyVal
            $env:HTTPS_PROXY = $proxyVal
            Write-Host "Using Windows system proxy: $proxyVal" -ForegroundColor Cyan
        }
    } catch {}
}

# Quick connectivity check to Wasmer registry
try {
    $null = Invoke-WebRequest -Uri "https://registry.wasmer.io/graphql" -Method Head -TimeoutSec 10 -UseBasicParsing -ErrorAction Stop
} catch {
    if ($_.Exception.Response -eq $null) {
        Write-Host "WARNING: Cannot reach https://registry.wasmer.io/graphql from this PC." -ForegroundColor Red
        Write-Host "Check your internet connection, VPN, Windows Firewall, or HTTPS_PROXY settings." -ForegroundColor Yellow
    }
}

if (-not [string]::IsNullOrWhiteSpace($Token)) {
    $cleanToken = $Token.Trim()
    if ($cleanToken -match 'wap_.*wap_') {
        throw "It looks like the token was pasted twice. Pass only ONE 'wap_...' token."
    }
    $env:WASMER_TOKEN = $cleanToken
    & wasmer login $cleanToken 2>$null | Out-Null
}

$whoamiOutput = & wasmer whoami 2>&1
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace(($whoamiOutput -join ""))) {
    Write-Host "Not logged in to Wasmer." -ForegroundColor Yellow
    Write-Host "Create a personal access token at: https://wasmer.io/settings/access-tokens" -ForegroundColor Cyan
    $pastedToken = Read-Host "Paste your Wasmer access token (or press Enter to try browser login)"
    if (-not [string]::IsNullOrWhiteSpace($pastedToken)) {
        $env:WASMER_TOKEN = $pastedToken.Trim()
        & wasmer login $pastedToken.Trim() 2>$null | Out-Null
    } else {
        & wasmer login
    }
    $whoamiOutput = & wasmer whoami 2>&1
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace(($whoamiOutput -join ""))) {
        throw "Wasmer login failed: $($whoamiOutput -join ' ')"
    }
}

$rawWhoami = ($whoamiOutput -join " ").Trim()
$owner = ""
if ($rawWhoami -match 'as user\s+"?([^\s"]+)"?') {
    $owner = $Matches[1].Trim()
} elseif ($rawWhoami -match '^[a-zA-Z0-9_-]+$') {
    $owner = $rawWhoami
} else {
    $owner = (Read-Host "Enter your Wasmer username").Trim()
}
if ([string]::IsNullOrWhiteSpace($owner)) {
    throw "Could not determine Wasmer username."
}
Write-Host "Logged in as: $owner" -ForegroundColor Green

# Copy static site into its own standalone folder outside the Android app folder
if ($PSScriptRoot -ne $TargetDir) {
    Write-Host "Creating standalone Wasmer folder at: $TargetDir" -ForegroundColor Cyan
    New-Item -ItemType Directory -Force -Path (Join-Path $TargetDir "public") | Out-Null
    Copy-Item -Path (Join-Path $PSScriptRoot "public\*") -Destination (Join-Path $TargetDir "public") -Recurse -Force
    Copy-Item -Path (Join-Path $PSScriptRoot "config.toml") -Destination $TargetDir -Force
}

$wasmerTomlContent = @"
[package]
name = "$owner/itemvault-static"
version = "1.0.0"
description = "ItemVault static web app for saving, syncing, and browsing item codes and images"
entrypoint = "start"

[dependencies]
"wasmer/static-web-server" = "^1"

[fs]
"/public" = "public"

[[command]]
name = "start"
module = "wasmer/static-web-server:webserver"
runner = "wasi"

[command.annotations.wasi]
main-args = ["--root", "/public"]
"@
Set-Content -Path (Join-Path $TargetDir "wasmer.toml") -Value $wasmerTomlContent -NoNewline

$appYamlContent = @"
kind: wasmer.io/App.v0
owner: $owner
name: itemvault-web
package: .
"@
Set-Content -Path (Join-Path $TargetDir "app.yaml") -Value $appYamlContent -NoNewline

Set-Location -Path $TargetDir
Write-Host "Deploying from standalone folder ($TargetDir) to Wasmer Edge..." -ForegroundColor Green
& wasmer deploy
