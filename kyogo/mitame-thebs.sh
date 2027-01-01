# THEBSの答えの違いを見る（手動・9回だけ・11秒に1件）
K="KyogoFetcher/1.0 (price check program)"
for u in $(tail -n +2 "$1" | grep ^THEBS | cut -d, -f3 | grep -E '753579|779504|808421'); do
 i=0; for a in "x" "k" "kl"; do
  case $a in x) o=();; k) o=(-A "$K");; kl) o=(-A "$K" -H 'Accept-Language: *' -H 'Accept: */*' --compressed);; esac
  r=$(curl -sS --max-time 40 -o /tmp/b -D /tmp/h -w '%{http_code}' "${o[@]}" "$u"); echo "## $a $r $(grep -i '^location' /tmp/h | tr -d '\r' | cut -c1-90) $(grep -iE '^(cf-cache-status|x-cache|age|vary|x-varnish)' /tmp/h | tr -d '\r' | tr '\n' ' ') $(grep -o 'schema.org/[A-Za-z]*Stock' /tmp/b | head -1) ${u##*-}"
  [ "$r" = 403 -o "$r" = 429 ] && exit 0; sleep 11
 done; done
