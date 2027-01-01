# 写真の住所がどの形式で返るかを見る（手動・数件だけ）
U=https://cdn.shopify.com/s/files/1/0180/9761/files/entire-studios-womens-raw-knit-midi-dress-esss26dr01252c-xxs-4582627
for x in "$U.webp?v=1778201948" "$U.webp?v=1778201948&format=jpg" "$U.webp.jpg?v=1778201948" "$U.jpg?v=1778201948" "${U}_1200x.webp.jpg?v=1778201948" "${U}_1200x.progressive.webp.jpg?v=1778201948"; do
 echo "## $(curl -sS -o /tmp/i -w '%{http_code} %{content_type} %{size_download}' -H 'Accept: */*' "$x") $(file -b /tmp/i | cut -c1-60) ${x#$U}"; sleep 1; done
