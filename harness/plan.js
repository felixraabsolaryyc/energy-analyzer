// Prints the plan (customer or internal view) for the demo project or a private case.  node harness/plan.js [demo|r1] [customer|internal]
const fs=require('fs'),path=require('path'),L=require('./lib');
const PRIV=process.env.PRIVATE_DIR||path.join(__dirname,'..','private');
const ctx=L.loadCore(),C=ctx.Core,[which='demo',view='customer']=process.argv.slice(2);
let p; if(which==='demo') p=L.demoProject(ctx); else { const cs=JSON.parse(fs.readFileSync(path.join(PRIV,'cases','cases.json'),'utf8'))[which]; p=L.hufProject(ctx,path.join(PRIV,'cases',cs.file),cs.wsp,cs.rate); }
const r=L.run(ctx,p); console.log(C.planText(C.plan(r,p),view));
