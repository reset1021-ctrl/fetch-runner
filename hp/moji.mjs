// 自社サイトの全ページの文だけを1回ずつ読む。403・429が出たらそこで終わる
import fs from 'fs';
const H={'user-agent':'fetch-runner (own site check)'};
const g=async u=>{const r=await fetch(u,{headers:H,redirect:'follow'});return{st:r.status,url:r.url,t:await r.text()};};
const m=await g('https://ryokuseikigyou.jp/sitemap.xml');console.log('sitemap',m.st);if(m.st!==200)process.exit(1);
const U=[...m.t.matchAll(/<loc>([^<]+)<\/loc>/g)].map(x=>x[1]),o=[];
for(const u of U){try{const r=await g(u);o.push({u,st:r.st,fin:r.url,t:r.t});console.log(r.st,u);if(r.st===403||r.st===429)break;}catch(e){o.push({u,st:0});console.log('失敗',u);}await new Promise(r=>setTimeout(r,1500));}
fs.mkdirSync('out',{recursive:true});fs.writeFileSync('out/moji.json',JSON.stringify(o));
