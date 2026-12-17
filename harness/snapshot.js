// Regression snapshot: every number/string in each site's result (minus raw rows), flattened to path -> value.
//   node snapshot.js save [tag]      write baselines (tag defaults to "current")
//   node snapshot.js [tag] [-v]      diff the current engine against the baseline with that tag
// Demo (synthetic) baselines live in harness/; real-customer cases and their baselines only in private/ (git-ignored).
const fs=require('fs'),path=require('path'); const L=require('./lib');
const PRIV=process.env.PRIVATE_DIR||path.join(__dirname,'..','private');
const CASES={ demo:{ dir:__dirname, mk:(c)=>L.demoProject(c) } };
const cj=path.join(PRIV,'cases','cases.json');
if (fs.existsSync(cj)) for (const [id,cs] of Object.entries(JSON.parse(fs.readFileSync(cj,'utf8'))))
  CASES[id]={ dir:path.join(PRIV,'baselines'), mk:(c)=>L.hufProject(c,path.join(PRIV,'cases',cs.file),cs.wsp,cs.rate) };
const SKIP=new Set(['rows','prof','files','runAt','uploaded','site']);
function flat(o,pre,out){ if(o===null||o===undefined){out[pre]=null;return;}
  if(typeof o==='number'){out[pre]=Math.round(o*100)/100;return;} if(typeof o!=='object'){out[pre]=o;return;}
  if(Array.isArray(o)){o.forEach((v,i)=>flat(v,pre+'['+i+']',out));return;}
  for(const k of Object.keys(o)){ if(SKIP.has(k))continue; flat(o[k],pre?pre+'.'+k:k,out);} }
const args=process.argv.slice(2), save=args[0]==='save', tag=(save?args[1]:args.find(a=>!a.startsWith('-')))||'current', verbose=args.includes('-v');
const ctx=L.loadCore(); let failed=0, total=0, changed=0; const per={};
for(const [name,cs] of Object.entries(CASES)){
  const r=L.run(ctx,cs.mk(ctx)), snap={};
  r.sites.forEach(s=>(s.errors||[]).filter(e=>/Analysis failed/.test(e)).forEach(e=>{failed++;console.log('ANALYSIS FAILED',name,s.site&&s.site.name,e);}));
  r.sites.forEach((s,i)=>flat(s,i+':'+(name==='demo'?(s.site&&s.site.name):'site'+i),snap));
  if(ctx.Core.plan){ const pl=ctx.Core.plan(r,cs.mk(ctx)); const ps={}; flat(JSON.parse(JSON.stringify(pl,(k,v)=>k==='steps'?undefined:v)),'plan',ps);
    for(const k of Object.keys(ps)) snap[k.replace(/HUF_[0-9A-Z_]+\.csv/g,'SITE')]=typeof ps[k]==='string'?ps[k].replace(/HUF_[0-9A-Z_]+\.csv/g,'SITE'):ps[k]; }
  const f=path.join(cs.dir,`golden_${name}_${tag}.json`);
  if(save){ if(!failed){ fs.mkdirSync(cs.dir,{recursive:true}); fs.writeFileSync(f,JSON.stringify(snap)); } total+=Object.keys(snap).length; continue; }
  const old=JSON.parse(fs.readFileSync(f,'utf8')); const keys=new Set([...Object.keys(old),...Object.keys(snap)]); let d=0;
  for(const k of keys) if(JSON.stringify(old[k])!==JSON.stringify(snap[k])){ d++; const a=k.startsWith('plan')?'plan':'engine'; per[name+':'+a]=(per[name+':'+a]||0)+1; if(verbose) console.log(name+'/'+k,'\n   was:',JSON.stringify(old[k]),'\n   now:',JSON.stringify(snap[k])); }
  total+=Object.keys(snap).length; changed+=d;
}
if(failed){ console.log('Refusing to continue: an analysis failed.'); process.exit(2); }
console.log(save?`saved baselines "${tag}": ${total} values`:`vs "${tag}": ${total} values, ${changed} changed ${JSON.stringify(per)}`);
