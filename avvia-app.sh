#!/bin/zsh
# Avvio senza Terminale, usato da O.S.C.A.R.app. Il registro va in runtime/server.log.
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
PORT=$(node --input-type=module -e 'import { env } from "./config.mjs"; console.log(env.OSCAR_PORT || 4321)') || exit 1
if curl -s -m 1 "localhost:$PORT/api/status" > /dev/null; then # già acceso: riaccendo l'icona (o l'HUD), se non c'è
  curl -s -X POST -H 'content-type: application/json' "localhost:$PORT/api/hud" > /dev/null
  exit 0
fi
[ -d node_modules/@mediapipe/tasks-vision ] || npm install --silent # anche dopo un pull che aggiunge un pacchetto
mkdir -p runtime # su una copia presa dalla repository non c'è ancora
OSCAR_APP=1 exec node server.mjs >> runtime/server.log 2>&1
