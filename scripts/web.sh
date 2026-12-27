#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
umask 077
export DSH_HOME="${DSH_ADE_HOME:-$PWD/.lab}"
mkdir -p "$DSH_HOME"
DSH_HOME=$(cd "$DSH_HOME" && pwd -P)
if [ -d "$HOME/.dsh" ] && [ "$DSH_HOME" -ef "$HOME/.dsh" ]; then
  echo 'Choose a separate DSH_ADE_HOME for development.' >&2
  exit 1
fi
export DSH_ADE_CONFIG_DIR="${DSH_ADE_CONFIG_DIR:-$DSH_HOME/ade}"
dsh web --dump-config >/dev/null
mkdir -p "$DSH_HOME/profiles/web/node_modules"
ln -sfn "$PWD" "$DSH_HOME/profiles/web/node_modules"/dsh-ade
node --input-type=module <<'JS'
import fs from 'node:fs'
const file=process.env.DSH_HOME+'/profiles/web/package.json'
const pkg=JSON.parse(fs.readFileSync(file))
pkg.dependencies['dsh-ade']='link:'+process.cwd()
const bundles=pkg.dsh.profile.bundles
if(!bundles.includes('dsh-ade'))bundles.push('dsh-ade')
fs.writeFileSync(file,JSON.stringify(pkg,null,2))
JS
set -- --host 127.0.0.1 --port "${PORT:-18273}"
if [ "${DSH_ADE_OPEN:-0}" != 1 ]; then set -- "$@" --no-open; fi
exec dsh web "$@"
