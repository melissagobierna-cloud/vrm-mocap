#!/usr/bin/env bash
# Launch VRM MoCap (macOS / Linux)
DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"

if command -v node &>/dev/null; then
  echo "🎭 Iniciando VRM MoCap..."
  node server.js
else
  echo "❌ Node.js no encontrado. Instala desde https://nodejs.org"
  exit 1
fi
