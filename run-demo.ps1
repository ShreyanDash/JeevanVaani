# Opens the app in a browser at http://localhost:3000. Press Ctrl+C to stop. Use -Dev for hot reload.
param([switch]$Dev)
$ErrorActionPreference = "Stop"
Push-Location (Join-Path $PSScriptRoot "frontend")
try {
    if (-not (Test-Path "node_modules")) {
        npm ci
        if ($LASTEXITCODE) { throw "npm could not install the packages." }
    }
    if ($Dev) { npx next dev -p 3000 -H 127.0.0.1; return }
    npm run build
    if ($LASTEXITCODE) { throw "The app did not build." }
    Write-Host "Open http://localhost:3000"
    npx next start -p 3000 -H 127.0.0.1
} finally { Pop-Location }
