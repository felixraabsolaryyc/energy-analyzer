// Checks on the plan (step 2). Runs the demo project, a demo site on its own with nothing to fix, and every private case.
//   node harness/plan_check.js
const fs=require('fs'),path=require('path'),L=require('./lib');
const PRIV=process.env.PRIVATE_DIR||path.join(__dirname,'..','private');
const ctx=L.loadCore(),C=ctx.Core; let fails=0, checks=0;
const ok=(c,msg)=>{checks++; if(!c){fails++; console.log('FAIL',msg);} };
const LBLS=new Set(['MEASURED','CALCULATED','ASSUMED']);
const INTERNAL=/Confidence|Risk:|Watch:|OPEN|Not placed|needs:|INVESTIGATION|Approvals|Before quoting|Alternatives|Rules:|standalone|\?/;
function check(name,p,expect={}){
  const r=L.run(ctx,p), plan=C.plan(r,p), cust=C.planText(plan,'customer'), int=C.planText(plan,'internal');
  const G=plan.groups, all=[...G.free,...G.pays,...G.nopay];
  // three groups, in order, each item where it belongs
  G.free.forEach(x=>ok(!x._j && x.cost.v===0, `${name}: free item has equipment or a cost: ${x.title}`));
  G.pays.forEach(x=>ok(x.quoteNeeded ? x.cost.breakEven>0 : x.payback && x.payback.v<=Math.min(plan.rules.paysYears, x.life||99), `${name}: "pays" item fails the rule: ${x.title}`));
  for(let i=1;i<G.pays.length;i++) ok((G.pays[i-1].payback?G.pays[i-1].payback.v:1e9)<=(G.pays[i].payback?G.pays[i].payback.v:1e9), `${name}: pays not ordered by payback`);
  G.nopay.forEach(x=>ok(x.reason && x.reason.split('. ').length<=2, `${name}: nopay without a one-line reason: ${x.title}`));
  ok(cust.indexOf('1. Changes that cost nothing')<cust.indexOf('2. Equipment that pays')&&cust.indexOf('2. Equipment that pays')<cust.indexOf("3. Equipment that doesn't pay"), `${name}: groups out of order`);
  // no double counting: lines add up to the combined saving, which comes from the stack and is no more than the standalone sum
  for(const c of plan.combined){ const lines=all.filter(x=>x.siteId===c.siteId&&x.added).reduce((a,x)=>a+x.added.v,0);
    ok(Math.abs(lines-c.saving)<1, `${name}/${c.site}: lines ${lines.toFixed(0)} ≠ combined ${c.saving.toFixed(0)}`);
    ok(c.saving<=c.sumStandalone+1, `${name}/${c.site}: combined above the standalone sum`); }
  ok(Math.abs(plan.total.saving-plan.combined.reduce((a,c)=>a+c.saving,0))<1, `${name}: total ≠ sum of sites`);
  // every number has a label
  for(const x of all){ const v=x.values.annual; if(v&&v.v!==null&&v.v!==undefined) ok(LBLS.has(v.label), `${name}: unlabelled annual on ${x.title}`);
    if(x.cost.v) ok(LBLS.has(x.cost.label), `${name}: unlabelled cost on ${x.title}`);
    if(x.payback) ok(LBLS.has(x.payback.label), `${name}: unlabelled payback on ${x.title}`);
    if(x.added) ok(LBLS.has(x.added.label), `${name}: unlabelled added value on ${x.title}`);
    if(x.fullFrom) ok(LBLS.has(x.fullFrom.label), `${name}: unlabelled date on ${x.title}`);
    ok(['High','Medium','Low'].includes(x.confidence.level), `${name}: no confidence on ${x.title}`);
    if(x.confidence.level!=='High') ok(x.confidence.drops.length>0, `${name}: confidence lowered without a reason on ${x.title}`); }
  const money=(cust.match(/\$[\d,]+(?![\d,])/g)||[]).length, tagged=(cust.match(/\$[\d,]+(\/kVAR)? \[(MEASURED|CALCULATED|ASSUMED)\]/g)||[]).length;
  ok(money===tagged, `${name}: ${money-tagged} dollar figure(s) in the customer view without a label`);
  // customer view: confident, no internal material
  const bad=cust.split('\n').filter(l=>INTERNAL.test(l)); ok(!bad.length, `${name}: internal material in the customer view: ${bad.join(' | ')}`);
  ok(int.includes('Plan confidence'), `${name}: internal view lacks confidence`);
  // six tools: every tool has a line for every site
  for(const [t] of C.PLAN_TOOLS) for(const s of r.sites) ok(C.planCoverage(plan,t).some(row=>row.sites.includes(s.site.name)), `${name}: tool ${t} not covered for ${s.site.name}`);
  // goals: same groups and totals as the default, figures labelled and additive, order follows the goal
  const ids=(pl)=>['free','pays','nopay'].map(g=>pl.groups[g].map(x=>x.key).sort().join(',')).join('|');
  for(const g of Object.keys(C.GOALS)){ const pg=C.plan(r,p,{goal:g}), tx=C.planText(pg,'customer');
    ok(ids(pg)===ids(plan), `${name}/${g}: the goal changed which group a measure is in`);
    ok(Math.abs(pg.total.saving-plan.total.saving)<1, `${name}/${g}: the goal changed the saving`);
    const badg=tx.split('\n').filter(l=>INTERNAL.test(l)); ok(!badg.length, `${name}/${g}: internal material: ${badg.join(' | ')}`);
    const m=(tx.match(/\$[\d,]+(?![\d,])/g)||[]).length, t2=(tx.match(/\$[\d,]+(\/kVAR)? \[(MEASURED|CALCULATED|ASSUMED)\]/g)||[]).length; ok(m===t2, `${name}/${g}: unlabelled dollar figure`);
    const u=(tx.match(/(?<!about |\d)\d+(\.\d)? (kVA|kW|t CO2e)\b(?!R| DC)/g)||[]).length, ut=(tx.match(/(?<!about |\d)\d+(\.\d)? (kVA|kW|t CO2e)( a year avoided| of peak freed)? \[(MEASURED|CALCULATED|ASSUMED)\]/g)||[]).length;
    if(g!=='pay') ok(u===ut, `${name}/${g}: ${u-ut} kVA / tonne figure(s) without a label`);
    if(g!=='pay') ok(tx.startsWith('Your goal: '+C.GOALS[g].label), `${name}/${g}: goal not stated`);
    const inPlan=[...pg.groups.free,...pg.groups.pays];
    for(const x of inPlan) if(x.goal&&x.goal[g]&&x.goal[g].v!==null&&x.goal[g].v!==undefined&&!['running','nocapital','pay'].includes(g)) ok(['MEASURED','CALCULATED','ASSUMED'].includes(x.goal[g].label), `${name}/${g}: unlabelled figure on ${x.title}`);
    for(const c of pg.combined){ const xs=inPlan.filter(x=>x.siteId===c.siteId&&x.added);
      if(g==='budget'&&xs.length&&c.steps.length){ const last=c.steps[c.steps.length-1].periods, hiAfter=Math.max(...last.map(x=>x.prop)), sum=xs.reduce((a,x)=>a+x.goal.budget.v,0);
        ok(Math.abs(sum-(c.highest-hiAfter))<1, `${name}/budget/${c.site}: highest-bill drops ${sum.toFixed(0)} ≠ ${(c.highest-hiAfter).toFixed(0)}`); }
      if(g==='addload'&&xs.length&&c.peakBase!==null&&!xs.some(x=>/_solar$/.test(x.key))){ const sum=xs.reduce((a,x)=>a+(x.goal.addload?x.goal.addload.v:0),0);
        ok(Math.abs(sum-(c.peakBase-c.peakAfter))<0.5, `${name}/addload/${c.site}: peak drops ${sum.toFixed(1)} ≠ ${(c.peakBase-c.peakAfter).toFixed(1)}`); } }
    if(['budget','addload','esg'].includes(g)) for(const grp of ['free','pays']){ const v=pg.groups[grp].map(x=>x.goal&&x.goal[g]&&x.goal[g].v!=null?x.goal[g].v:0); for(let i=1;i<v.length;i++) ok(v[i-1]>=v[i]-1e-9, `${name}/${g}: group ${grp} not ordered by the goal`); }
    if(g==='nocapital'&&pg.groups.pays.some(x=>(x.routes||[]).some(r=>r.id==='ppa'))) ok(/share (its|their) saving/.test(tx), `${name}/nocapital: PPA saving not said to be shared`);
  }
  if(expect.verdict) ok(plan.verdict.kind===expect.verdict, `${name}: verdict ${plan.verdict.kind}, expected ${expect.verdict}`);
  if(plan.verdict.kind==='nothing') { ok(/^Nothing needs fixing/.test(cust), `${name}: "nothing" not said plainly`);
    ok(plan.confidence.coreMissing.length ? plan.confidence.level==='Low' && /needs 15-minute/.test(cust) : true, `${name}: "nothing" with core checks missing must say so and be Low`);
    for(const n of plan.confidence.coreMissing) ok(!new RegExp('checked[^.]*'+n).test(cust), `${name}: claims to have checked ${n}`); }
  console.log(`${name}: ${plan.verdict.kind}; groups ${G.free.length}/${G.pays.length}/${G.nopay.length}; saving $${Math.round(plan.total.saving)}${plan.total.firstYear?` (yr 1 $${Math.round(plan.total.firstYear)})`:''}; confidence ${plan.confidence.level}; $ figures in customer view ${money}, labelled ${tagged}`);
  return plan;
}
const demo=L.demoProject(ctx); check('demo',demo,{verdict:'plan'});
const garage=L.demoProject(ctx); garage.sites=garage.sites.filter(s=>/County garage/.test(s.name)); check('demo: county garage alone',garage,{verdict:'nothing'});
// confidence drops visibly: the same site with its retail price and an invoice on file is more confident than without
const priced=L.demoProject(ctx); priced.sites.forEach(s=>{s.retailRate=0.09;s.retailSource='bill';}); const pp=check('demo: retail price on file',priced,{verdict:'plan'});
ok([...pp.groups.free,...pp.groups.pays,...pp.groups.nopay].some(x=>/_solar$/.test(x.key)), 'demo with a retail price: solar should be placed in a group');
const cj=path.join(PRIV,'cases','cases.json');
if(fs.existsSync(cj)) for(const [id,cs] of Object.entries(JSON.parse(fs.readFileSync(cj,'utf8')))) check(id,L.hufProject(ctx,path.join(PRIV,'cases',cs.file),cs.wsp,cs.rate));
console.log(`${checks} checks, ${fails} failed`); process.exit(fails?1:0);
