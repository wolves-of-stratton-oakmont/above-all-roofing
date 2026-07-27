#!/usr/bin/env bash
# Pre-flight audit for retrofitting a live-config panel onto a Next.js site.
#
# Answers the four questions you need before writing any code:
#   1. Which module holds the site config, and who imports it?
#   2. Which of those consumers are client components?
#   3. Which files hardcode the brand name WITHOUT importing the config?
#   4. Which files hardcode place names?
#
# Question 3 is the one that bites. Those files are invisible to an
# import-graph search, so they survive the whole migration and leak the
# original brand on a page or two.
#
# Usage:  bash audit.sh [project-root] [--brand "Above All"] [--places "Hamilton,Niagara"]
# Read-only: makes no changes.

set -uo pipefail
export PATH=/usr/bin:/bin:/usr/local/bin:$PATH

ROOT="."
BRAND=""
PLACES=""
while [ $# -gt 0 ]; do
  case "$1" in
    --brand)  BRAND="$2";  shift 2 ;;
    --places) PLACES="$2"; shift 2 ;;
    *)        ROOT="$1";   shift ;;
  esac
done
cd "$ROOT" || { echo "Cannot cd to $ROOT"; exit 1; }

SRC=()
for d in app components lib src; do [ -d "$d" ] && SRC+=("$d"); done
if [ ${#SRC[@]} -eq 0 ]; then
  echo "No app/ components/ lib/ or src/ directory here. Is this the project root?"
  exit 1
fi

# Lines that are obviously comments: leading * // /* {/* or a trailing */.
# grep cannot track block-comment state, so an unmarked continuation line inside
# a /* … */ block can still show up. Treat hits as "look at this", not "fix this".
COMMENTISH=':[0-9]+:[[:space:]]*([*]|//|/[*]|\{/[*])|[*]/[[:space:]]*$'

hr() { printf '\n%s\n%s\n' "$1" "$(printf '=%.0s' $(seq 1 ${#1}))"; }

hr "Framework"
if [ -f node_modules/next/package.json ]; then
  grep -m1 '"version"' node_modules/next/package.json | sed 's/^/  next /'
else
  grep -m1 '"next"' package.json 2>/dev/null | sed 's/^/  declared /' || echo "  next not found"
fi
[ -d app ] && echo "  router: App Router (app/ present)" || echo "  router: NO app/ — this skill does not apply"
for f in AGENTS.md CLAUDE.md .cursorrules; do
  [ -f "$f" ] && echo "  ! $f present — read it before editing"
done
grep -q 'cacheComponents' next.config.* 2>/dev/null \
  && echo "  ! cacheComponents enabled — use the 'use cache' / updateTag API" \
  || echo "  cacheComponents: off — use unstable_cache + revalidateTag"

hr "1. Candidate config modules"
CANDIDATES=$(ls lib/site.ts lib/config.ts lib/siteConfig.ts lib/constants.ts \
                src/lib/site.ts config/site.ts 2>/dev/null)
if [ -n "$CANDIDATES" ]; then
  echo "$CANDIDATES" | sed 's/^/  /'
else
  echo "  none of the usual names; largest exported-const modules in lib/:"
  grep -rl 'export const' lib 2>/dev/null | head -8 | sed 's/^/  /'
fi

MOD=$(echo "$CANDIDATES" | head -1)
[ -z "$MOD" ] && { echo; echo "Pick the config module manually, then re-run with it in place."; exit 0; }
STEM=$(basename "$MOD" .ts)
echo "  -> auditing consumers of '$STEM'"

hr "2. Consumers, split by component kind"
CLIENT=0; SERVER=0
for f in $(grep -rl "/${STEM}\"\|/${STEM}'" --include='*.ts' --include='*.tsx' "${SRC[@]}" 2>/dev/null | sort); do
  [ "$f" = "$MOD" ] && continue
  if head -5 "$f" | grep -q "use client"; then
    printf '  CLIENT  %s\n' "$f"; CLIENT=$((CLIENT+1))
  else
    printf '  server  %s\n' "$f"; SERVER=$((SERVER+1))
  fi
done
echo "  --"
echo "  $SERVER server, $CLIENT client"
echo "  Client components need props from a server parent, and must import only"
echo "  from the PURE config module (never the store) or the browser build fails."

hr "Most-referenced config fields (what actually matters to swap)"
grep -rho "\bsite\.[a-zA-Z][a-zA-Z0-9_.]*" --include='*.ts' --include='*.tsx' "${SRC[@]}" 2>/dev/null \
  | sed 's/\.$//' | sort | uniq -c | sort -rn | head -20 | sed 's/^/  /'

hr "3. Hardcoded BRAND strings in files that do NOT import the config"
if [ -z "$BRAND" ]; then
  BRAND=$(grep -m1 -E '^\s*(name|siteName|companyName):' "$MOD" 2>/dev/null \
          | sed -E 's/.*"([^"]+)".*/\1/')
  # A two-word prefix catches "Above All" as well as "Above All Roofing".
  BRAND=$(echo "$BRAND" | awk '{print $1" "$2}' | sed 's/ $//')
fi
if [ -n "$BRAND" ]; then
  echo "  searching for: \"$BRAND\"  (override with --brand)"
  echo
  grep -rn "$BRAND" --include='*.ts' --include='*.tsx' "${SRC[@]}" 2>/dev/null \
    | grep -vE "$COMMENTISH" \
    | grep -v "^$MOD:" \
    | sed 's/^/  /'
  HITS=$(grep -rn "$BRAND" --include='*.ts' --include='*.tsx' "${SRC[@]}" 2>/dev/null \
         | grep -vE "$COMMENTISH" | grep -cv "^$MOD:")
  echo
  if [ "$HITS" -eq 0 ]; then
    echo "  None outside the config module. Sanity-check the brand string is right"
    echo "  (try a distinctive single word) before trusting this result."
  else
    echo "  $HITS line(s). Each is a leak the import graph cannot see: these files"
    echo "  never import the config, so migrating consumers will not touch them."
    echo "  Obvious comment lines are filtered out, but an unmarked line inside a"
    echo "  /* … */ block can slip through — glance before editing. Comments are"
    echo "  NOT leaks; do not churn the diff rewriting them."
  fi
else
  echo "  Could not infer the brand name. Re-run with --brand \"Acme Roofing\"."
fi

hr "4. Hardcoded PLACE names"
if [ -z "$PLACES" ]; then
  AREAFILE=$(ls lib/serviceAreas.ts lib/areas.ts lib/locations.ts src/lib/serviceAreas.ts 2>/dev/null | head -1)
  # -h so a filename prefix never ends up inside the pattern, and pull only the
  # `name:` fields so blurb prose does not contribute noise.
  [ -n "$AREAFILE" ] && PLACES=$(grep -hoE '\bname:\s*"[^"]+"' "$AREAFILE" 2>/dev/null \
    | sed -E 's/.*"([^"]+)".*/\1/' | sort -u | head -8 | paste -sd, -)
fi
if [ -n "$PLACES" ]; then
  PAT=$(echo "$PLACES" | tr ',' '|')
  echo "  searching for: $PAT  (override with --places)"
  echo
  grep -rnE "$PAT" --include='*.ts' --include='*.tsx' "${SRC[@]}" 2>/dev/null \
    | grep -vE "$COMMENTISH" \
    | wc -l | sed 's/^/  matches: /'
  grep -rlE "$PAT" --include='*.ts' --include='*.tsx' "${SRC[@]}" 2>/dev/null | sed 's/^/  /'
  echo
  echo "  Region prose is invisible in a same-region demo and glaring out of region."
  echo "  Decide scope with the user before rewriting any of it."
else
  echo "  No service-area module found; pass --places \"Austin,Dallas\"."
fi

hr "5. Non-text brand carriers (check these by hand)"
for p in public/logo.svg public/logo-dark.svg public/logo-mark.svg public/favicon.ico \
         app/icon.svg app/apple-icon.png app/opengraph-image.tsx; do
  [ -e "$p" ] && echo "  $p"
done
# Narrow patterns: a bare '*og*' also matches "logo", which is already listed.
find public app -type f \( -path '*/og/*' -o -iname '*opengraph*' -o -iname '*-og.*' \) \
  2>/dev/null | sort -u | head -5 | sed 's/^/  /'
echo
echo "  OPEN the OG image and look at it. A baked-in name/phone/region is the"
echo "  first thing a prospect sees when the link is pasted into a chat."

hr "Next"
echo "  Agree scope with the user, then follow SKILL.md Phase 1 onward."
