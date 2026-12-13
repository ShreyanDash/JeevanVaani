#!/usr/bin/env bash
# Opens the app in a browser at http://localhost:3000. Press Ctrl+C to stop.
set -euo pipefail
cd "$(dirname "$0")/frontend"
[ -d node_modules ] || npm ci
npm run build
echo "Open http://localhost:3000"
npx next start -p 3000 -H 127.0.0.1
