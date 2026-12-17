// Compare two baselines (default v0 -> current): key figures per site, then every changed value grouped by area.
// node compare.js [case] [from] [to]
const fs=require('fs'),path=require('path');
const [cs='demo',a='v0',b='current']=process.argv.slice(2);
const dir=cs==='demo'?__dirname:path.join(__dirname,'..','private','baselines');
const A=JSON.parse(fs.readFileSync(path.join(dir,`golden_${cs}_${a}.json`))),B=JSON.parse(fs.readFileSync(path.join(dir,`golden_${cs}_${b}.json`)));
const sites=[...new Set(Object.keys(B).map(k=>k.split('.')[0]))];
const KEY=[['baseHist.total','Bills, last 12 months (rates in force)'],['baseHist.demand','  of which demand charges'],['baseFwd.total','Bills, forward (Dec 2026 rates)'],
 ['ratchetPrem.total','Ratchet premium ($/yr)'],['hufBd.matched','WSP demand records matched'],['hufBd.total','WSP demand records compared'],['elig.classes.D300.status','D300 eligibility'],['elig.classes.D310.status','D310 eligibility']];
const opp=(G,s)=>{const o={};for(const k of Object.keys(G))if(k.startsWith(s+'.opps[')&&/^opps\[\d+\]\.(key|annual|year1)$/.test(k.slice(s.length+1))){const i=k.match(/opps\[(\d+)\]/)[1];(o[i]=o[i]||{})[k.split('.').pop()]=G[k];}return Object.fromEntries(Object.values(o).map(x=>[String(x.key).replace(/^[^_]+_/,''),x]));};
for(const s of sites){ const rows=[];
  for(const [k,l] of KEY){const x=A[s+'.'+k],y=B[s+'.'+k]; if(x!==undefined||y!==undefined) rows.push([l,x,y]);}
  const oa=opp(A,s),ob=opp(B,s); for(const id of new Set([...Object.keys(oa),...Object.keys(ob)])) for(const f of ['annual','year1']) rows.push([`Opportunity ${id}: ${f}`,(oa[id]||{})[f],(ob[id]||{})[f]]);
  const cnt=(G,re)=>Object.keys(G).filter(k=>k.startsWith(s+'.')&&re.test(k)).length;
  rows.push(['Warnings',cnt(A,/\.warnings\[\d+\]$/),cnt(B,/\.warnings\[\d+\]$/)],['Period flags',cnt(A,/\.flags\[\d+\]\.flags\[\d+\]$/),cnt(B,/\.flags\[\d+\]\.flags\[\d+\]$/)]);
  console.log('\n### '+s); for(const [l,x,y] of rows) console.log((JSON.stringify(x)===JSON.stringify(y)?'   ':' * ')+l.padEnd(42),String(x??'—').padStart(12),' -> ',String(y??'—').padStart(12));
  const area={}; for(const k of new Set([...Object.keys(A),...Object.keys(B)].filter(k=>k.startsWith(s+'.')))) if(JSON.stringify(A[k])!==JSON.stringify(B[k])){const t=k.slice(s.length+1).replace(/\[\d+\]/g,'[]').split('.').slice(0,2).join('.');area[t]=(area[t]||0)+1;}
  console.log('   changed values by area:',Object.keys(area).length?JSON.stringify(Object.entries(area).sort((p,q)=>q[1]-p[1]).slice(0,14)):'none');
}
