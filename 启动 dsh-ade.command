#!/bin/zsh -l
set -eu
cd "$(dirname "$0")"
export DSH_ADE_OPEN=1
exec sh scripts/web.sh
