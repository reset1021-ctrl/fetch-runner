# 写真の住所の一覧を読み、番号を付けて並べた表の画像を作る（目で見る確認用）。1か所から1枚ずつ。断られたら止める
import csv,io,sys,time,urllib.request,os
from PIL import Image,ImageDraw,ImageFont,ImageOps
src,out=sys.argv[1:3];os.makedirs(out,exist_ok=True);R=list(csv.DictReader(open(src)));W,H,C,N=[int(v) for v in os.environ.get("HYO","190,215,8,48").split(",")]
f=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',17);bad=[]
stop=set()
for s in range(0,len(R),N):
    P=R[s:s+N];S=Image.new('RGB',(W*C,H*((len(P)+C-1)//C)),'white');d=ImageDraw.Draw(S)
    for i,r in enumerate(P):
        x,y=i%C*W,i//C*H;u=r['url'];h=(u.split('/')+['','',''])[2];r['no']=r['no']+(' '+r['fuda'] if r.get('fuda') else '')
        try:
            if not u:raise Exception('なし')
            if h in stop:raise Exception('stop')
            if 'cdn.shopify' in u or '/cdn/shop/' in u:u+=('&' if '?' in u else '?')+'width=360'
            b=urllib.request.urlopen(urllib.request.Request(u,headers={'User-Agent':'KyogoFetcher/1.0 (price check program)'}),timeout=30).read()
            m=ImageOps.exif_transpose(Image.open(io.BytesIO(b))).convert('RGB');m.thumbnail((W-6,H-26));S.paste(m,(x+(W-m.width)//2,y+22))
        except Exception as e:
            bad.append((r['no'],str(e)[:60]))
            if getattr(e,'code',0) in(403,429):stop.add(h)
        d.text((x+4,y+2),r['no'],fill='red',font=f);time.sleep(.6 if 'buyma' in h else .25)
    S.save(f'{out}/hyo{s//N+1:02d}.jpg',quality=86)
print(len(R),'読めない',bad)
