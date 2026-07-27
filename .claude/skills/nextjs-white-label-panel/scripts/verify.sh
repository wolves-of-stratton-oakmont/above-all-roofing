#!/usr/bin/env bash
# Post-install verification for the live-config panel.
#
# Two false-pass traps this exists to avoid:
#
#   1. Next's dev error overlay returns HTTP 200. Checking status codes will
#      happily tell you a crashed page is fine. Assert on CONTENT.
#   2. Checking only that the NEW brand appears. The old brand surviving on one
#      page is the failure mode that actually happens, because some files
#      hardcode the name without importing the config.
#
# Usage:
#   bash verify.sh http://localhost:3000 <secret-key> \
#        [--old "Above All"] [--old-phone 905-399-5670] \
#        [--old-domain aboveallroofing.ca] [--new "Kestrel Roofing"] \
#        [--prefix ops] [--skip-build]

set -uo pipefail
export PATH=/usr/bin:/bin:/usr/local/bin:$PATH

BASE="${1:-http://localhost:3000}"; shift || true
KEY="${1:-}"; shift || true
OLD=""; OLD_PHONE=""; OLD_DOMAIN=""; NEW=""; PREFIX="ops"; SKIP_BUILD=0
while [ $# -gt 0 ]; do
  case "$1" in
    --old)        OLD="$2"; shift 2 ;;
    --old-phone)  OLD_PHONE="$2"; shift 2 ;;
    --old-domain) OLD_DOMAIN="$2"; shift 2 ;;
    --new)        NEW="$2"; shift 2 ;;
    --prefix)     PREFIX="$2"; shift 2 ;;
    --skip-build) SKIP_BUILD=1; shift ;;
    *) shift ;;
  esac
done

PASS=0; FAIL=0
ok()   { printf '  PASS  %s\n' "$1"; PASS=$((PASS+1)); }
bad()  { printf '  FAIL  %s\n' "$1"; FAIL=$((FAIL+1)); }
note() { printf '  ....  %s\n' "$1"; }
hr()   { printf '\n%s\n%s\n' "$1" "$(printf '=%.0s' $(seq 1 ${#1}))"; }

get()  { curl -s --max-time 20 "$1"; }
# -L: Next answers a trailing slash with a 308; what matters is that FOLLOWING
# the redirect lands on a 404, not that the first hop is one.
code() { curl -sL -o /dev/null -w '%{http_code}' --max-time 20 "$1"; }

# ---------------------------------------------------------------- static checks
if [ "$SKIP_BUILD" -eq 0 ]; then
  hr "Typecheck / lint / build"
  if npx tsc --noEmit >/tmp/wlp_tsc.log 2>&1; then ok "tsc clean"
  else bad "tsc errors:"; sed 's/^/        /' /tmp/wlp_tsc.log | head -15; fi

  if npm run lint >/tmp/wlp_lint.log 2>&1; then ok "lint clean"
  else bad "lint problems:"; tail -15 /tmp/wlp_lint.log | sed 's/^/        /'; fi

  if npm run build >/tmp/wlp_build.log 2>&1; then
    ok "build succeeded"
    DYN=$(grep -cE '^\s*[├└┌│].*ƒ ' /tmp/wlp_build.log 2>/dev/null || echo 0)
    note "dynamic routes: $DYN (expect only the panel + genuinely dynamic APIs)"
    if [ "$DYN" -gt 4 ]; then
      bad "many routes went dynamic — the config read is probably not inside a tagged cache"
      note "that trades the whole site's static rendering for a feature nobody sees"
    else
      ok "pages still prerendered"
    fi
  else
    bad "build failed:"; tail -25 /tmp/wlp_build.log | sed 's/^/        /'
  fi
fi

hr "Secrecy in source"
if git rev-parse --git-dir >/dev/null 2>&1 && [ -n "$KEY" ]; then
  if git grep -q -- "$KEY" 2>/dev/null; then bad "THE SECRET KEY IS COMMITTED — rotate it now"
  else ok "key not present in tracked files"; fi
fi
if [ -f .gitignore ] && grep -qE '^\.env|\.env\*' .gitignore; then ok ".env ignored"
else bad ".env files are not gitignored"; fi

# ---------------------------------------------------------------- panel gating
[ -z "$KEY" ] && { hr "Summary"; echo "  no key given; skipped runtime checks"; exit 0; }

hr "Panel gating (all must be indistinguishable 404s)"
for probe in "/$PREFIX" "/$PREFIX/" "/$PREFIX/wrong" "/$PREFIX/$(printf 'a%.0s' $(seq 1 48))"; do
  C=$(code "$BASE$probe")
  [ "$C" = "404" ] && ok "$probe -> 404" || bad "$probe -> $C (expected 404)"
done

PANEL="$BASE/$PREFIX/$KEY"
hr "Panel renders real content (NOT an error overlay)"
BODY=$(get "$PANEL")
note "body bytes: ${#BODY}"
for marker in 'name="key"' 'method="POST"'; do
  grep -qF "$marker" <<<"$BODY" && ok "contains $marker" || bad "missing $marker"
done
for boom in 'A "use server" file' 'Runtime Error' 'Unhandled Runtime' \
            'invalid-use-server-value' 'Application error' 'chunking context'; do
  grep -qF "$boom" <<<"$BODY" && bad "ERROR OVERLAY: $boom" || true
done
grep -qE 'Runtime Error|use server. file can only' <<<"$BODY" || ok "no error markers"

hr "Not indexable"
HDRS=$(curl -s -D - -o /dev/null --max-time 20 "$PANEL")
grep -qi 'x-robots-tag:.*noindex' <<<"$HDRS" && ok "X-Robots-Tag noindex" || bad "no X-Robots-Tag noindex header"
grep -qi 'cache-control:.*\(no-store\|no-cache\)' <<<"$HDRS" && ok "not cacheable" || bad "panel is cacheable"
grep -q 'noindex' <<<"$BODY" && ok "noindex meta present" || bad "no noindex meta tag"
grep -q 'no-referrer' <<<"$BODY" && ok "referrer policy set" || note "no no-referrer meta (URL can leak via Referer)"

ROBOTS=$(get "$BASE/robots.txt")
grep -qi "$PREFIX" <<<"$ROBOTS" \
  && bad "robots.txt mentions /$PREFIX — that PUBLICLY advertises the path" \
  || ok "robots.txt does not reveal the path"
grep -qi "$PREFIX" <<<"$(get "$BASE/sitemap.xml")" \
  && bad "sitemap lists the panel" || ok "sitemap clean"

# ------------------------------------------------------- site-wide leak sweep
hr "Site-wide brand sweep"
ROUTES=$(get "$BASE/sitemap.xml" \
  | grep -oE '<loc>[^<]+</loc>' | sed -E 's#</?loc>##g' \
  | sed -E "s#^https?://[^/]+##" | sed 's#^$#/#' | sort -u)
[ -z "$ROUTES" ] && ROUTES="/
/about
/contact
/services"
note "routes: $(echo "$ROUTES" | tr '\n' ' ')"
echo

printf '  %-26s %-8s %-8s %-8s %-8s\n' ROUTE NEW OLD PHONE DOMAIN
LEAKED=0
while IFS= read -r r; do
  [ -z "$r" ] && continue
  B=$(get "$BASE$r")
  n="-"; o="-"; p="-"; d="-"
  [ -n "$NEW" ]        && { grep -qF "$NEW" <<<"$B"        && n="ok"   || { n="MISS"; LEAKED=1; }; }
  [ -n "$OLD" ]        && { grep -qF "$OLD" <<<"$B"        && { o="LEAK"; LEAKED=1; } || o="clean"; }
  [ -n "$OLD_PHONE" ]  && { grep -qF "$OLD_PHONE" <<<"$B"  && { p="LEAK"; LEAKED=1; } || p="clean"; }
  [ -n "$OLD_DOMAIN" ] && { grep -qF "$OLD_DOMAIN" <<<"$B" && { d="LEAK"; LEAKED=1; } || d="clean"; }
  printf '  %-26s %-8s %-8s %-8s %-8s\n' "$r" "$n" "$o" "$p" "$d"
done <<<"$ROUTES"

echo
if [ "$LEAKED" -eq 0 ]; then ok "no leaks across sitemap routes"
else
  bad "leaks found — grep the offending string across app/ components/ lib/"
  note "it is almost always a file that never imported the config module"
  note "DOMAIN leaks locally are usually benign: canonical/og:url falls back to"
  note "the compiled-in default until NEXT_PUBLIC_SITE_URL (or Vercel's"
  note "VERCEL_PROJECT_PRODUCTION_URL) is set. Set it, then re-check."
fi

hr "Summary"
echo "  $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] || exit 1
