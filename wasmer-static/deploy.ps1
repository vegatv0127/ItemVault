param(
    [string]$Token = $env:WASMER_TOKEN,
    [string]$TargetDir = (Join-Path $HOME "itemvault-web")
)

$ErrorActionPreference = "Stop"

if (-not (Get-Command wasmer -ErrorAction SilentlyContinue)) {
    Write-Host "Wasmer CLI is not installed. Installing Wasmer for Windows..." -ForegroundColor Yellow
    iex "& {$(irm https://win.wasmer.io)}"
    $env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User")
}

if (-not [string]::IsNullOrWhiteSpace($Token)) {
    & wasmer login $Token.Trim()
}

$whoamiOutput = (& wasmer whoami 2>$null)
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($whoamiOutput)) {
    Write-Host "Not logged in to Wasmer." -ForegroundColor Yellow
    Write-Host "Create a personal access token at: https://wasmer.io/settings/access-tokens" -ForegroundColor Cyan
    $pastedToken = Read-Host "Paste your Wasmer access token (or press Enter to try browser login)"
    if (-not [string]::IsNullOrWhiteSpace($pastedToken)) {
        & wasmer login $pastedToken.Trim()
    } else {
        & wasmer login
    }
    $whoamiOutput = (& wasmer whoami 2>$null)
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($whoamiOutput)) {
        throw "Wasmer login failed. Run 'wasmer login <YOUR_TOKEN>' and try again."
    }
}

$rawWhoami = ($whoamiOutput -join " ").Trim()
$owner = ""
if ($rawWhoami -match 'as user\s+"([^"]+)"') {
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
