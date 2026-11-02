#!/usr/bin/env bash
# Historical generator, imported unchanged as the regression baseline.
set -euo pipefail
REPO=${REPO:-E:/codex-task-data/main-ro/wt}
H=${1:?target commit}
BASE=${2:-0fff1438b}
cd "$REPO"
h(){ git show "$1" 2>/dev/null | tr -d '\r' | sha256sum | cut -c1-16; }
printf "類別\t狀態\t路徑\t正式機預期 commit\t預期 sha256(LF)\t目標 commit\t目標 sha256(LF)\tPR\n"
git diff --no-renames --name-status "$BASE" "$H" -- ops/ro-stack public | grep -v '/tests/' | while read -r st f; do
  r=${f#ops/ro-stack/}
  case "$r" in
    state-sse.mjs|dashboard-service.ps1|dashboard-db.mjs|dashboard/ro-asset-resolver.js) pc=$BASE;;
    restart-group.ps1|char-lifecycle.lib.ps1|rotate-interserver.ps1|rotate-interserver-hook.ps1) pc=3f0d45eee;;
    restart-map.ps1|restart-map.lib.ps1) pc=1725e9d8;;
    *) pc=$BASE;;
  esac
  if git cat-file -e "$pc:$f" 2>/dev/null; then ph=$(h "$pc:$f"); else ph=ABSENT; fi
  if git cat-file -e "$H:$f" 2>/dev/null; then th=$(h "$H:$f"); else th=DELETED; fi
  case "$r" in
    deploy-211/*|restart-map*|world-tree-services/services/kafra.json|sql/*|apply-command-queued-index.mjs|apply-command-seq.mjs|web-runtime-source-policy.mjs|krm-*|*.ps1|*.psd1) cat=TOOL;;
    dashboard/*) cat=STATIC; b=${r#dashboard/}; git grep -q -E "dashboard/$b'" "$H" -- 'ops/ro-stack/*.mjs' ':!ops/ro-stack/dashboard/**' ':!ops/ro-stack/tests/**' 2>/dev/null && cat=SERVER+STATIC;;
    *) cat=SERVER;;
  esac
  [ "$ph" = "$th" ] && cat=SKIP-已上
  prs=$(for c in $(git log --first-parent --reverse --format=%h "$BASE".."$H" -- "$f"); do p=$(git log -1 --format=%s "$c" | grep -oE '#[0-9]+' | head -1 || true); printf '%s\n' "${p:-W1}"; done | tr '\n' ' ')
  printf "%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n" "$cat" "$st" "$f" "$pc" "$ph" "$H" "$th" "${prs:--}"
done
