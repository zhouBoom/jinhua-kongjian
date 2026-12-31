#!/bin/zsh
set -eu
cd -- "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if curl -fsS http://127.0.0.1:3188/health >/dev/null 2>&1; then
  open "http://127.0.0.1:3188/"
  exit 0
fi
[[ -d node_modules ]] || npm ci
[[ -e admin/dist/index.html && -e student/dist/build/h5/index.html && -e coach/dist/build/h5/index.html ]] || npm run build
( for i in {1..45}; do
   if curl -fsS http://127.0.0.1:3188/health >/dev/null 2>&1; then
     open "http://127.0.0.1:3188/"
     break
   fi
   sleep 1
done ) &
exec npm start
