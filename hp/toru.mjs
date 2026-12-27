// 自社サイトの全ページを1回ずつ開き、写真と並びを記録する。403・429が出たらそこで終わる
import { chromium } from 'playwright';
import fs from 'fs';
fs.mkdirSync('out/pc',{recursive:true});fs.mkdirSync('out/sp',{recursive:true});fs.mkdirSync('out/full',{recursive:true});
const b=await chromium.launch();
const pc=await b.newPage({viewport:{width:1280,height:900}});
const sp=await b.newPage({viewport:{width:390,height:780},isMobile:true,hasTouch:true});
const r0=await pc.goto('https://ryokuseikigyou.jp/sitemap.xml');
console.log('sitemap',r0.status());
if(r0.status()!==200)process.exit(1);
const urls=[...(await r0.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>m[1]);
const res=[];
const yomu=async p=>{await p.evaluate(async()=>{for(let y=0;y<document.body.scrollHeight;y+=700){scrollTo(0,y);await new Promise(r=>setTimeout(r,120));}scrollTo(0,0);await new Promise(r=>setTimeout(r,500));});};
for(let i=0;i<urls.length;i++){
  const u=urls[i],n=String(i+1).padStart(2,'0');let st=0;
  try{
    const r=await pc.goto(u,{waitUntil:'load',timeout:45000});st=r.status();
    if(st===403||st===429){res.push({n,u,st});console.log('止める',u,st);break;}
    await pc.waitForTimeout(1200);
    await pc.screenshot({path:`out/pc/${n}.jpg`,type:'jpeg',quality:70});
    await yomu(pc);
    const g=await pc.evaluate(()=>{const o=[];for(const e of document.querySelectorAll('body *')){const q=e.getBoundingClientRect();if(q.width<120||q.height<80)continue;let s='';if(e.tagName==='IMG')s=e.currentSrc||e.src;else{const m=getComputedStyle(e).backgroundImage.match(/url\("?([^")]+)"?\)/);if(m)s=m[1];}if(s&&!s.startsWith('data:'))o.push({s,alt:e.alt||'',y:Math.round(q.top+scrollY),w:Math.round(q.width),h:Math.round(q.height),nw:e.naturalWidth||0,nh:e.naturalHeight||0,k:e.tagName});}return{t:document.title,H:document.body.scrollHeight,o,h:[...document.querySelectorAll('h1,h2,h3')].map(x=>x.innerText.replace(/\s+/g,' ').trim()).filter(Boolean),txt:document.querySelector('main')?.innerText||''};});
    await pc.screenshot({path:`out/full/${n}.jpg`,type:'jpeg',quality:45,fullPage:true}).catch(()=>{});
    await sp.goto(u,{waitUntil:'load',timeout:45000});await sp.waitForTimeout(1200);
    await sp.screenshot({path:`out/sp/${n}.jpg`,type:'jpeg',quality:70});
    res.push({n,u,fin:pc.url(),st,...g});console.log(n,st,u,g.o.length);
  }catch(e){res.push({n,u,st,err:String(e).slice(0,200)});console.log(n,'失敗',u,String(e).slice(0,120));}
  await pc.waitForTimeout(1500);
}
fs.writeFileSync('out/kekka.json',JSON.stringify(res));
fs.mkdirSync('out/img',{recursive:true});
const S=[...new Set(res.flatMap(x=>(x.o||[]).map(o=>o.s)))].filter(s=>s.includes('ryokuseikigyou.jp')||/owl|cdn/.test(s));
const map={};let k=0;
for(const s of S){k++;try{const r=await pc.request.get(s);if(r.status()===403||r.status()===429){console.log('写真で止める',r.status());break;}const f=`${String(k).padStart(3,'0')}.${(s.split('?')[0].match(/\.(\w{3,4})$/)||[,'jpg'])[1]}`;fs.writeFileSync('out/img/'+f,await r.body());map[s]=f;}catch(e){console.log('写真失敗',s);}await pc.waitForTimeout(300);}
fs.writeFileSync('out/img.json',JSON.stringify(map));
console.log('ページ',res.length,'写真',Object.keys(map).length);await b.close();
