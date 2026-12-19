# Sketch to piece - deploy to Cloudflare (run deploy.bat, which runs this).
# Signs you in to Cloudflare in your browser, makes the order storage once, publishes the site,
# then asks YOU to type each secret into this window (they never go anywhere else).
$ErrorActionPreference = "Continue"   # wrangler writes notes to stderr; don't treat them as failures
Set-Location $PSScriptRoot
function Step($t) { Write-Host ""; Write-Host "== $t" -ForegroundColor Cyan }

Step "Installing tools (first time takes a minute)"
npm install --no-fund --no-audit | Out-Host

Step "Cloudflare sign-in"
$who = (npx wrangler whoami 2>&1) -join "`n"
if ($who -notmatch "associated with the email" -and $who -notmatch "You are logged in") {
  Write-Host "A browser window will open: sign in to Cloudflare and click Allow."
  npx wrangler login | Out-Host
} else { Write-Host "Already signed in." }

Step "Order storage"
$toml = Get-Content wrangler.toml -Raw
if ($toml -match "REPLACE_WITH_KV_NAMESPACE_ID") {
  $out = (npx wrangler kv namespace create ORDERS 2>&1) -join "`n"
  Write-Host $out
  $m = [regex]::Match($out, '"?id"?\s*[=:]\s*"([0-9a-f]{32})"')
  if (-not $m.Success) { Write-Host "Couldn't read the new storage id from the output above."; exit 1 }
  $toml = $toml -replace "REPLACE_WITH_KV_NAMESPACE_ID", $m.Groups[1].Value
  Set-Content wrangler.toml $toml -NoNewline
  Write-Host "Storage created and saved in wrangler.toml."
} else { Write-Host "Storage already set up." }

Step "Publishing the site"
$dep = (npx wrangler deploy 2>&1) -join "`n"
Write-Host $dep
$url = [regex]::Match($dep, 'https://[\w.-]+\.workers\.dev').Value

Step "Secrets"
$have = (npx wrangler secret list 2>&1) -join "`n"
foreach ($s in @(
  @("ANTHROPIC_API_KEY", "your Anthropic API key (console.anthropic.com > API keys)"),
  @("INVITE_CODES", "invite codes for friends, separated by commas, e.g. oak-sam,oak-jo"),
  @("ADMIN_CODE", "a private code for you, to see orders"))) {
  $name = $s[0]
  $set = $have -match ('"name":\s*"' + $name + '"')
  $q = if ($set) { "$name is already set. Change it? (y/N)" } else { "Set $name now - $($s[1])? (Y/n)" }
  $a = Read-Host $q
  if (($set -and $a -match '^[yY]') -or (-not $set -and $a -notmatch '^[nN]')) {
    Write-Host "Type or paste it at the prompt below, then press Enter:"
    npx wrangler secret put $name | Out-Host
  }
}

Step "Done"
if ($url) {
  Write-Host "Your site: $url" -ForegroundColor Green
  Write-Host "Send friends:  $url/?code=THEIR-CODE   (the code is remembered on their phone)"
  Write-Host "Your orders:   $url/#orders"
}
