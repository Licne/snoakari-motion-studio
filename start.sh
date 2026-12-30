#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "[SnoAkari] Node.js not found. Please install Node.js 20+ from https://nodejs.org/"
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "[SnoAkari] First launch detected, installing dependencies..."
  npm install
fi

echo "[SnoAkari] Launching Motion Studio..."
node scripts/dev.mjs --open
