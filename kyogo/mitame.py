# 見張り（supplier_watch.py の check_price）が「分からない」を返す理由を見本で見る（手動だけ・書き込みなし）。2秒に1件・403/429で終わり
import csv,sys,os,urllib.parse as U
sys.path.insert(0,os.path.join(os.path.dirname(__file__),'..','supplier-watch','vendor'))
import supplier_watch as w, supplier_check as c, time, json
for r in csv.DictReader(open(sys.argv[1],encoding='utf-8')):
    row={'shop':r['店'],'sku':r['品番'],'supplier_url':r['店の番号']}
    o=w.check_price(row,2); u0=U.urlparse(row['supplier_url']).path; u1=U.urlparse(o.get('final_url') or '')
    code=''
    print('##',r['店'],r['品番'],o['price_avail_min'] is not None,o['sizes_in_stock'],o['verdict'],'|',str(o['note'])[:160],'| 同じ名前',u0.split('/')[-1]==u1.path.split('/')[-1],u1.netloc,u1.path.split('/products/')[0],flush=True)
    if o['blocked']: break
    time.sleep(2)
