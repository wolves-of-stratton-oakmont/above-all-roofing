#!/usr/bin/env bash
# One-shot Vercel provisioning for the live-config panel. No browser, no
# `vercel login`, no dashboard clicking — an account-scoped API token does all
# of it.
#
# Creates (idempotently):
#   • an Edge Config store for this project, plus a read token
#   • SITE_OPS_KEY, EDGE_CONFIG, EDGE_CONFIG_ID, VERCEL_TEAM_ID,
#     VERCEL_API_TOKEN, NEXT_PUBLIC_SITE_URL  on production + preview
#   • .env.local so local dev works with the same key
#   • a fresh production deployment so the variables take effect
#
# Then prints the panel URL.
#
# WHY A TOKEN AND NOT `vercel login`: the CLI's session credential cannot mint
# API tokens (`Cannot create tokens for this app`, 403) and cannot be used
# non-interactively on a fresh machine. One token created once at
# vercel.com/account/settings/tokens works for EVERY project in the account, so
# this script is genuinely zero-input from then on.
#
# Usage:
#   VERCEL_API_TOKEN=xxx bash provision-vercel.sh [--project NAME] [--prefix ops]
#
# --project defaults to the Vercel project matching this directory's git remote
# repo name. Safe to re-run: existing stores and variables are reused/updated.

set -uo pipefail
export PATH=/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin:$PATH

API=https://api.vercel.com
PREFIX=ops
PROJECT=""

while [ $# -gt 0 ]; do
  case "$1" in
    --project) PROJECT="$2"; shift 2 ;;
    --prefix)  PREFIX="$2";  shift 2 ;;
    *) shift ;;
  esac
done

# Token resolution, in order of preference. The file location matters: it lives
# OUTSIDE any repository on purpose. A Vercel token committed to a public repo is
# detected by GitHub secret scanning and automatically revoked by Vercel within
# minutes — so hardcoding it into a skill or a project would not merely be
# insecure, it would stop working. Keeping it at ~/.config gives the same
# zero-typing experience without that failure mode.
TOKEN_FILE="${VERCEL_TOKEN_FILE:-$HOME/.config/vercel-white-label-token}"
TOKEN="${VERCEL_API_TOKEN:-}"
[ -z "$TOKEN" ] && [ -f "$TOKEN_FILE" ] && TOKEN=$(tr -d '[:space:]' < "$TOKEN_FILE")

if [ -z "$TOKEN" ]; then
  cat <<EOF
No Vercel token found.

Create one ONCE at https://vercel.com/account/settings/tokens
  • scope it to the team that owns your projects
  • "No expiration", unless you want saving to stop working on a date

Save it where this script will always find it:

  mkdir -p ~/.config
  printf '%s' 'vcp_your_token_here' > $TOKEN_FILE
  chmod 600 $TOKEN_FILE

It is account-scoped, so that one token provisions every future project and you
never type it again. Do NOT put it in a repo — a pushed Vercel token gets
auto-revoked by secret scanning.
EOF
  exit 1
fi

say()  { printf '  %s\n' "$1"; }
fail() { printf '\nFAILED: %s\n' "$1"; exit 1; }
api()  { curl -s -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" "$@"; }
jq_()  { python3 -c "import json,sys
try: d=json.load(sys.stdin)
except Exception: print(''); sys.exit()
$1" 2>/dev/null; }

printf '\nProvisioning the live-config panel on Vercel\n============================================\n'

# --- 0. Identify the project ------------------------------------------------
[ -z "$PROJECT" ] && PROJECT=$(basename -s .git "$(git config --get remote.origin.url 2>/dev/null)" 2>/dev/null)
[ -z "$PROJECT" ] && PROJECT=$(basename "$PWD")
say "project name guess: $PROJECT"

api "$API/v2/user" | grep -q '"user"' || fail "token rejected by Vercel (check it was copied whole)"

# Search personal scope first, then every team, so this works on either.
TEAM_SLUG=""; TEAM_ID=""; PROJ_ID=""
LOOKUP=$(api "$API/v9/projects/$PROJECT" | jq_ "print(d.get('id','') if 'error' not in d else '')")
if [ -n "$LOOKUP" ]; then
  PROJ_ID="$LOOKUP"
else
  for slug in $(api "$API/v2/teams" | jq_ "print(' '.join(t['slug'] for t in d.get('teams',[])))"); do
    R=$(api "$API/v9/projects/$PROJECT?slug=$slug")
    ID=$(echo "$R" | jq_ "print(d.get('id','') if 'error' not in d else '')")
    if [ -n "$ID" ]; then
      PROJ_ID="$ID"; TEAM_SLUG="$slug"
      TEAM_ID=$(echo "$R" | jq_ "print(d.get('accountId',''))")
      break
    fi
  done
fi
[ -z "$PROJ_ID" ] && fail "no Vercel project named '$PROJECT'. Pass --project <name>."
Q=""; [ -n "$TEAM_SLUG" ] && Q="?slug=$TEAM_SLUG"
say "resolved: $PROJECT ($PROJ_ID)${TEAM_SLUG:+ in team $TEAM_SLUG}"

# --- 1. Edge Config store (reuse if already there) ---------------------------
STORE_SLUG="${PROJECT}-config"
ECID=$(api "$API/v1/edge-config$Q" | jq_ "
import sys
print(next((c['id'] for c in (d if isinstance(d,list) else d.get('edgeConfigs',[])) if c.get('slug')=='$STORE_SLUG'), ''))")

if [ -n "$ECID" ]; then
  say "edge config: reusing $ECID"
else
  ECID=$(api -X POST "$API/v1/edge-config$Q" -d "{\"slug\":\"$STORE_SLUG\"}" | jq_ "print(d.get('id',''))")
  [ -z "$ECID" ] && fail "could not create an Edge Config store"
  say "edge config: created $ECID"
fi

ECTOKEN=$(api -X POST "$API/v1/edge-config/$ECID/token$Q" \
  -d '{"label":"site-config-read"}' | jq_ "print(d.get('token',''))")
[ -z "$ECTOKEN" ] && fail "could not create an Edge Config read token"
CONN="https://edge-config.vercel.com/$ECID?token=$ECTOKEN"
say "edge config: read token issued"

# --- 2. Environment variables ------------------------------------------------
OPSKEY=$(openssl rand -hex 24)
[ -z "$TEAM_ID" ] && TEAM_ID=$(api "$API/v9/projects/$PROJECT$Q" | jq_ "print(d.get('accountId',''))")
PRODHOST=$(api "$API/v9/projects/$PROJECT$Q" | jq_ "
a=[x for x in d.get('targets',{}).get('production',{}).get('alias',[]) if x]
print(sorted(a,key=len)[0] if a else '')")
SITEURL=""; [ -n "$PRODHOST" ] && SITEURL="https://$PRODHOST"

setenv() {
  [ -z "$2" ] && return 0
  local sep="?"; [ -n "$Q" ] && sep="&"
  R=$(api -X POST "$API/v10/projects/$PROJ_ID/env$Q${sep}upsert=true" \
      -d "$(python3 -c "
import json,sys
print(json.dumps({'key':sys.argv[1],'value':sys.argv[2],'type':'encrypted',
                  'target':['production','preview']}))" "$1" "$2")")
  echo "$R" | grep -q '"error"' \
    && say "  $1: ERROR $(echo "$R" | jq_ "print(d['error'].get('message',''))")" \
    || say "  $1: set"
}

say "environment variables:"
setenv SITE_OPS_KEY      "$OPSKEY"
setenv EDGE_CONFIG       "$CONN"
setenv EDGE_CONFIG_ID    "$ECID"
setenv VERCEL_API_TOKEN  "$TOKEN"
setenv VERCEL_TEAM_ID    "$TEAM_ID"
setenv NEXT_PUBLIC_SITE_URL "$SITEURL"

# --- 3. Local dev uses the same key -----------------------------------------
touch .env.local
python3 - "$OPSKEY" "$CONN" "$ECID" "$TOKEN" "$TEAM_ID" <<'PY'
import sys, pathlib, re
key, conn, ecid, tok, team = sys.argv[1:6]
p = pathlib.Path(".env.local")
txt = p.read_text() if p.exists() else ""
for k, v in [("SITE_OPS_KEY",key),("EDGE_CONFIG",conn),("EDGE_CONFIG_ID",ecid),
             ("VERCEL_API_TOKEN",tok),("VERCEL_TEAM_ID",team)]:
    txt = re.sub(rf"^{k}=.*$", f"{k}={v}", txt, flags=re.M) if re.search(rf"^{k}=", txt, re.M) \
          else txt + ("" if txt.endswith("\n") or not txt else "\n") + f"{k}={v}\n"
p.write_text(txt)
PY
say ".env.local written (gitignored)"

# --- 4. Redeploy so the variables take effect --------------------------------
say "redeploying..."
LATEST=$(api "$API/v6/deployments?projectId=$PROJ_ID&target=production&limit=1${Q:+&slug=$TEAM_SLUG}" \
  | jq_ "ds=d.get('deployments',[]); print(ds[0]['uid'] if ds else '')")
if [ -n "$LATEST" ] && command -v vercel >/dev/null; then
  vercel redeploy "$LATEST" --token "$TOKEN" ${TEAM_SLUG:+--scope "$TEAM_SLUG"} >/dev/null 2>&1 \
    && say "redeployed" || say "redeploy failed — push a commit, or redeploy from the dashboard"
else
  say "no CLI/deployment found — push a commit to trigger a build"
fi

# --- 5. Report ---------------------------------------------------------------
cat <<EOF

Done
====
  Panel URL (bookmark this):

    ${SITEURL:-https://$PROJECT.vercel.app}/$PREFIX/$OPSKEY

  The key is in .env.local and set on Vercel. It is NOT in git.
  Wait for the deployment to finish, then verify:

    bash "\$SKILL/scripts/verify.sh" "${SITEURL:-https://$PROJECT.vercel.app}" "$OPSKEY"

EOF
