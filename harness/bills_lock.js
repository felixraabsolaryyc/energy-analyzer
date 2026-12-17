// Bill-reconstruction lock: every bill line of the built-in demo project, rebuilt (a) with the rates in force for each period and
// (b) at the forward rate date. Must stay identical unless a tariff value changes with its official source.
// node bills_lock.js save | node bills_lock.js
const fs=require('fs'),path=require('path'); const L=require('./lib');
const ctx=L.loadCore(), C=ctx.Core, p=L.demoProject(ctx), out=[];
const r2=(x)=>typeof x==='number'?Math.round(x*1e4)/1e4:x;
for (const site of p.sites) {
  const sd=C.buildSiteData(site);
  for (const [mode,prm] of [['historic',C.params(site,null,null)],['forward',C.params(site,null,C.dayOf('2026-12-01'))]]) {
    const bills=C.runBills(site,sd.periods,sd.hist,prm);
    for (const b of bills) { out.push([site.name,mode,C.iso(b.p.start),'BD',r2(b.bd),r2(b.ratchet)]);
      for (const l of b.lines) out.push([site.name,mode,C.iso(b.p.start),l.key,l.seg,r2(l.qty),r2(l.rate),r2(l.amount),l.status]); }
  }
}
const f=path.join(__dirname,'bills_lock.json');
if (process.argv[2]==='save') { fs.writeFileSync(f,JSON.stringify(out)); console.log('locked',out.length,'bill lines'); }
else { const old=JSON.parse(fs.readFileSync(f,'utf8')); const a=new Set(old.map(JSON.stringify)), b=new Set(out.map(JSON.stringify));
  const gone=[...a].filter(x=>!b.has(x)), added=[...b].filter(x=>!a.has(x));
  gone.slice(0,10).forEach(x=>console.log('- '+x)); added.slice(0,10).forEach(x=>console.log('+ '+x));
  console.log(out.length,'bill lines,',gone.length+added.length? `${gone.length} removed / ${added.length} added: BILL RECONSTRUCTION CHANGED`:'identical'); process.exitCode=gone.length+added.length?1:0; }
