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
  const money=(cust.match(/\$[\d,]+(\.\d+)?(?![\d,.])/g)||[]).length, tagged=(cust.match(/\$[\d,]+(\.\d+)?(\/kVAR|\/kWh)? \[(MEASURED|CALCULATED|ASSUMED)\]/g)||[]).length;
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
    const m=(tx.match(/\$[\d,]+(\.\d+)?(?![\d,.])/g)||[]).length, t2=(tx.match(/\$[\d,]+(\.\d+)?(\/kVAR|\/kWh)? \[(MEASURED|CALCULATED|ASSUMED)\]/g)||[]).length; ok(m===t2, `${name}/${g}: unlabelled dollar figure`);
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
// ---- step 5: input modes, sites without usage, contract facts, sector defaults (no numbers)
{ const mode=(pl,re)=>pl.sites.find(x=>re.test(x.site)).mode.key;
  ok(mode(pp,/Foods/)==='interval' && mode(pp,/Maple/)==='bills', 'step5: demo input modes (Foods interval, Maple bills)');
  const tpl=L.demoProject(ctx).sites[0], fut=new Date(Date.now()+200*86400000).toISOString().slice(0,10);
  const conOnly=L.demoProject(ctx); conOnly.sites=[{...tpl,id:'C1',name:'Contract site',files:[],retailRate:0.089,contractInfo:{term_end:fut,exit_fee:2500,volume_band_min_pct:80,volume_band_max_pct:120}}];
  const pc=check('step5: contract only',conOnly,{verdict:'contract'}), cc=C.planText(pc,'customer'), ci=C.planText(pc,'internal');
  ok(pc.total.saving===0 && pc.groups.pays.length===0 && pc.groups.nopay.length===0, 'step5: contract only must not produce a saving or equipment');
  ok(pc.groups.free.length===1 && pc.groups.free[0].notPriced && /_renewal$/.test(pc.groups.free[0].key), 'step5: contract only keeps the renewal as an unpriced no-cost action');
  ok(/early termination fee \$2,500 \[MEASURED\]/.test(cc) && /energy price \$0\.0890\/kWh \[MEASURED\]/.test(cc), 'step5: contract facts shown with labels');
  ok(pc.coverage.every(x=>x.status==='open'), 'step5: contract only must not claim a check');
  ok(/Historical Usage File for Contract site/.test(cc) && pc.confidence.level==='Low', 'step5: contract only asks for the HUF and is Low');
  ok(/retail contract only/.test(cc), 'step5: contract only states its basis');
  ok(!/bill[^.]*: \$|charges[^.]*: \$/.test(cc), 'step5: contract only must not show a bill (nothing was calculated)');
  const mixed=L.demoProject(ctx); mixed.sites.push({...tpl,id:'E1',name:'Empty site',files:[],contractInfo:{},retailRate:null});
  const pm=C.plan(L.run(ctx,mixed),mixed), cm=C.planText(pm,'customer');
  ok(pm.coverage.filter(x=>x.siteId==='E1').every(x=>x.status==='open'), 'step5: empty site must not be credited with a check');
  ok(/Empty site is not included yet/.test(pm.verdict.text), 'step5: verdict names the site left out');
  ok(/for the sites with usage data: \$[\d,]+ \[CALCULATED\]/.test(cm), 'step5: combined bill says it covers only the sites with usage data');
  ok(Math.abs(pm.total.saving-check('demo again',L.demoProject(ctx)).total.saving)<1, 'step5: an empty site changes no saving');
  ok(/Historical Usage File for Empty site/.test(cm) && /retail contract or a recent invoice for Empty site/.test(cm), 'step5: empty site asks for its HUF and contract');
  // sector defaults: no figure of any kind, asks reach the customer's next step, checks stay internal
  ok(!/\d/.test(JSON.stringify(Object.values(C.SECTORS).map(x=>[x.label,x.check,x.ask]))), 'step5: sector defaults must contain no numbers');
  ok(Object.keys(C.SECTORS).length===8 && Object.values(C.SECTORS).every(x=>x.focus.slice().sort().join()==='1,2,3,4,5,6'), 'step5: eight sectors, each ranking all six tools');
  const dl=L.demoProject(ctx); dl.profile={...(dl.profile||{}),sector:'dealership'};
  const pd=C.plan(L.run(ctx,dl),dl), cd=C.planText(pd,'customer'), id=C.planText(pd,'internal');
  ok(/list of the EV chargers/.test(cd) && !/Check:/.test(cd) && /Sector defaults: Vehicle dealership/.test(id), 'step5: sector asks in the customer view, checks internal only');
  const p0=C.plan(L.run(ctx,L.demoProject(ctx)),L.demoProject(ctx)); ok(Math.abs(pd.total.saving-p0.total.saving)<0.01 && pd.verdict.kind===p0.verdict.kind && JSON.stringify(pd.groups.free.map(x=>[x.key,x.added&&x.added.v]))===JSON.stringify(C.plan(L.run(ctx,L.demoProject(ctx)),L.demoProject(ctx)).groups.free.map(x=>[x.key,x.added&&x.added.v])), 'step5: a sector changes no saving or group');
  const ft=L.demoProject(ctx); ft.profile={sector:'municipal'}; ft.sites[0].facilityType='arena';
  const pf=C.plan(L.run(ctx,ft),ft); ok(pf.sites[0].sector.key==='recreation' && pf.sites[1].sector.key==='municipal', 'step5: facility type sector overrides the customer type');
  ok(pd.open.every((x,i,a)=>!i||pd.sites.find(s=>s.siteId===a[i-1].siteId).sector.focus.indexOf(a[i-1].tool)<=pd.sites.find(s=>s.siteId===x.siteId).sector.focus.indexOf(x.tool)), 'step5: open items follow the sector order');
}
// ---- step 6a: battery sizing with a break-even price (no battery price on file)
{ const dp=L.demoProject(ctx), dr=L.run(ctx,dp), pl=C.plan(dr,dp), cust=C.planText(pl,'customer');
  const bo=pl.open.filter(x=>x.battery); ok(bo.length===1 && /Foods/.test(bo[0].site), 'step6a: demo plant battery sized and not placed yet');
  ok(![...pl.groups.free,...pl.groups.pays].some(x=>x.tool===5), 'step6a: an unpriced battery is never in group 1 or 2');
  ok(!/battery quote/i.test(cust) && !/Battery sizing/.test(cust), 'step6a: battery sizing and its quote stay out of the customer view');
  const bs=bo[0].battery, sr=dr.sites.find(x=>/Foods/.test(x.site.name)), unit=sr.unit;
  ok(bs.after.includes('scheduling the spikes'), 'step6a: battery sized after the scheduling fix (no double counting)');
  for(const x of bs.sizes.filter(y=>y.feasible)){
    ok(Math.abs(x.breakEven.v-Math.max(0,x.added.v)*pl.rules.paysYears)<0.01 && Math.abs(x.perKwh.v-x.breakEven.v/x.kwh)<0.01, `step6a: break-even arithmetic ${x.reduction}`);
    ['added','breakEven','perKwh'].forEach(k=>ok(x[k].label==='ASSUMED', `step6a: ${k} labelled ASSUMED`));
    // the sized battery, run with perfect foresight on the same post-plan load, must reach the stated shave in every month
    let prof=sr._sd.prof; for(const m of ['isolated','pf']) prof=C.applyMod(m,prof,sr._opts||{},unit)[0];
    const B=C.BATTERY_SIZING, s0=sr._sd.ttm[0].start, cal=C.calFields(prof), mons=new Set(); for(let i=0;i<prof.P.length;i++) if(cal.day[i]>=s0) mons.add(cal.mon[i]);
    const [,info]=C.M.battery(prof,x.kw,x.kwh,B.rte,B.socMin,B.socMax,unit), short=info.months.filter(m=>mons.has(m.month)&&m.reduction<x.reduction-0.5);
    ok(!short.length, `step6a: ${x.kw} kW / ${x.kwh} kWh falls short of ${x.reduction} ${unit} in ${short.length} month(s)`); }
  ok(bs.best===bs.sizes.filter(y=>y.feasible&&y.added.v>0).reduce((a,y)=>y.perKwh.v>a.perKwh.v?y:a), 'step6a: best = highest break-even per kWh');
  ok(Math.abs(pl.total.saving-20394)<1, 'step6a: the combined saving is unchanged by a battery that is not placed');
  const pr=pl.coverage.find(x=>/Prairie/.test(x.site)&&x.tool===5); ok(pr && /not billed on demand/.test(pr.text), 'step6a: a rate without demand charge is said plainly');
  const t0=Date.now(); C.plan(dr,dp,{goal:'budget'}); ok(Date.now()-t0<1500, 'step6a: sizing reused across goal plans');
}
// ---- step 6b: solar starter size matched to the site's own load (15-minute data); monthly data keeps the 30% placeholder
{ const dp=L.demoProject(ctx), dr=L.run(ctx,dp), pl=C.plan(dr,dp), th=C.SOLAR_METHOD.loadMatch;
  for(const sr of dr.sites){ const o=(sr.opps||[]).find(x=>/_solar$/.test(x.key)), lm=sr.solarSizing;
    if(!sr._sd.prof){ ok(!lm || !pl.sites.find(x=>x.siteId===sr.site.id).solarSizing, `step6b: ${sr.site.name} has no load shape, so no load match`); continue; }
    if(!o||!lm) continue; const R=lm.rows, i=R.indexOf(lm.pick);
    ok(new RegExp(`PV ${Math.max(10,lm.pick.kwp)} kWp`).test(o.title), `step6b: ${sr.site.name} solar uses the load-matched size`);
    ok(R.slice(0,i+1).every((r,j)=>j===0||r.marginal>=th), `step6b: every step up to the starter keeps ${th*100}% on site`);
    ok(i===R.length-1 || R[i+1].marginal<th, `step6b: the next step would fall under ${th*100}% on site`);
    ok(R.every(r=>Math.abs(r.used+r.exported-r.production)<1e-6 && r.used<=lm.useKwh+1e-6), `step6b: energy balance on ${sr.site.name}`);
    ok(R.every((r,j)=>j===0||r.selfShare<=R[j-1].selfShare+1e-9), `step6b: on-site share never rises with size`);
    ok(R.every(r=>r.kwp<=Math.floor((C.SOLAR_METHOD.largeKwAc-1)*C.SOLAR_METHOD.quickDcac*10)/10+1e-9), `step6b: never above the 150 kW AC line`); }
  const cust=C.planText(pl,'customer'), int=C.planText(pl,'internal');
  ok(!/Solar starter size for/.test(cust) && /Solar starter size for Foods/.test(int), 'step6b: the load match shows in the internal view only');
  const gar=dr.sites.find(x=>/County garage/.test(x.site.name)), go=(gar.opps||[]).find(x=>/_solar$/.test(x.key)); ok(go && /30% of the site's yearly use/.test(go.why+' '+(go.assumptions||[]).join(' ')+' '+(go.discovery||'')), 'step6b: monthly-data site keeps the 30% placeholder and says why');
}
// ---- step 6c: planned EV charging, unmanaged vs load-managed (inputs from the site; pattern ASSUMED)
{ const ep=L.demoProject(ctx); ep.sites[0].ev={count:4,kw:11,kwhDay:120,window:'work',days:'weekdays'}; ep.sites[2].ev={count:2,kw:7.2,kwhDay:20,window:'overnight',days:'all'};
  const er=L.run(ctx,ep), pl=C.plan(er,ep), cust=C.planText(pl,'customer'), int=C.planText(pl,'internal'), base=C.plan(L.run(ctx,L.demoProject(ctx)),L.demoProject(ctx));
  ok(Math.abs(pl.total.saving-base.total.saving)<0.01 && pl.groups.free.length===base.groups.free.length, 'step6c: planned chargers change no saving or group');
  const f=pl.ev.find(x=>/Foods/.test(x.site)), pr=pl.ev.find(x=>/Prairie/.test(x.site));
  ok(f && f.unmanaged.peak.v>f.peakNow.v+30 && f.managed.peak.v<=f.peakNow.v+0.01 && f.managed.daysRaised===0, 'step6c: unmanaged raises the peak; load-managed keeps it');
  ok(f.worth.v>0 && Math.abs(f.worth.v-(f.unmanaged.cost.v-f.managed.cost.v))<0.01, 'step6c: load management value = unmanaged − managed');
  ok(f.watch && /D300 eligibility/.test(f.watch) && !/D300 eligibility/.test(cust) && /D300 eligibility/.test(int), 'step6c: the D300 150 kVA risk is flagged, internal only');
  ok(Math.abs(f.kwhYear.v-120*261)<120*15, 'step6c: yearly EV energy ≈ 120 kWh × weekdays');
  ok(pr && !pr.demandBilled && /no demand charge/.test(cust), 'step6c: a rate without demand charge says timing does not matter');
  ok(/Load management is worth about \$[\d,]+ \[ASSUMED\]/.test(cust) && /from \d+ kVA \[CALCULATED\] to \d+ kVA \[ASSUMED\]/.test(cust), 'step6c: EV figures labelled in the customer view');
  ok(pl.coverage.some(x=>x.tool===6&&/Foods/.test(x.site)&&x.status==='checked'&&/EV/.test(x.text)) && base.coverage.some(x=>x.tool===6&&/no planned chargers/.test(x.text)), 'step6c: tool 6 coverage says EV evaluated or not entered');
  for(const g of Object.keys(C.GOALS)){ const t=C.planText(C.plan(er,ep,{goal:g}),'customer'); const m=(t.match(/\$[\d,]+(\.\d+)?(?![\d,.])/g)||[]).length, tg=(t.match(/\$[\d,]+(\.\d+)?(\/kVAR|\/kWh)? \[(MEASURED|CALCULATED|ASSUMED)\]/g)||[]).length; ok(m===tg, `step6c/${g}: unlabelled dollar figure with EV`); }
}
// ---- step 6d: carport / ground mount, geothermal and CHP screening lines; no saving claimed
{ const dp=L.demoProject(ctx), dr=L.run(ctx,dp), pl=C.plan(dr,dp), c4=pl.coverage.filter(x=>x.tool===4);
  ok(!c4.some(x=>/not screened yet/.test(x.text)), 'step6d: the old placeholder line is gone');
  for(const sr of dr.sites.filter(x=>x._sd && x._sd.dataType)){ const mine=c4.filter(x=>x.siteId===sr.site.id);
    ok(mine.length===3 && /^Carport/.test(mine[0].text) && /^Geothermal/.test(mine[1].text) && /^CHP/.test(mine[2].text), `step6d: ${sr.site.name} has the three screening lines`);
    ok(mine.every(x=>!/\$/.test(x.text)), `step6d: ${sr.site.name} tool 4 lines carry no dollar figure`);
    const kw=((sr._opts||{}).solar||{}).kwp; if(+kw>0) ok(new RegExp(`about ${Math.round(kw)} kW DC`).test(mine[0].text) && /roof age not entered/.test(mine[0].text), `step6d: ${sr.site.name} carport line uses the plan's solar size`);
    const chp=(sr.opps||[]).some(o=>/_chp$/.test(o.key)); ok(chp ? /screened at \d+ kW/.test(mine[2].text) : /not screened|not a fit; the overnight base load is [\d.]+ kW \[MEASURED\]/.test(mine[2].text), `step6d: ${sr.site.name} CHP line matches the screening`); }
  const dp2=L.demoProject(ctx); dp2.profile={...(dp2.profile||{}),roofAge:18}; const pl2=C.plan(L.run(ctx,dp2),dp2);
  ok(pl2.coverage.some(x=>x.tool===4&&/roof age 18 years/.test(x.text)), 'step6d: an entered roof age is shown');
  ok(Math.abs(pl.total.saving-pl2.total.saving)<0.01, 'step6d: roof age changes no saving');
}
// ---- step 7: branded plan reports, customer and internal, from the same plan object
const moneyR=(x)=>`$${Math.round(x).toLocaleString("en-CA")}`;
{ const BR=new Set(['#fcbc1d','#000000','#ffffff','#96a3cd','#3f3862','#e0e2f0']);
  const txt=(h)=>h.replace(/<style>[\s\S]*?<\/style>/,'').replace(/<script>[\s\S]*?<\/script>/g,'').replace(/<[^>]+>/g,' ').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&amp;/g,'&').replace(/\s+/g,' ');
  const cases=[['demo',L.demoProject(ctx)]]; { const ep=L.demoProject(ctx); ep.sites[0].ev={count:4,kw:11,kwhDay:120,window:'work',days:'weekdays'}; cases.push(['demo+EV',ep]); }
  if(fs.existsSync(cj)) for(const [id,cs] of Object.entries(JSON.parse(fs.readFileSync(cj,'utf8')))) cases.push([id,L.hufProject(ctx,path.join(PRIV,'cases',cs.file),cs.wsp,cs.rate)]);
  for(const [nm,p] of cases){ const r=L.run(ctx,p);
    for(const g of Object.keys(C.GOALS)){ const pl=C.plan(r,p,{goal:g}), hc=C.planReport(pl,'customer',{project:p.name}), hi=C.planReport(pl,'internal',{project:p.name}), tc=txt(hc), ti=txt(hi);
      const cols=[...new Set((hc+hi).match(/#[0-9a-fA-F]{6}\b/g)||[])].map(x=>x.toLowerCase()); ok(cols.every(c=>BR.has(c)) && !/#[0-9a-fA-F]{3}\b|rgb\(/.test(hc+hi), `step7/${nm}/${g}: brand colours only (${cols.filter(c=>!BR.has(c))})`);
      ok(!/https?:\/\//.test(hc+hi), `step7/${nm}/${g}: no external links or fonts`);
      const bad=tc.match(/Confidence|Risk:|Watch:|OPEN|Not placed|needs:|INVESTIGATION|Approvals|Before quoting|Alternatives|Rules:|standalone|INTERNAL|Partner \/ approvals/); ok(!bad, `step7/${nm}/${g}: customer report has internal text (${bad})`);
      const m=(tc.match(/\$[\d,]+(\.\d+)?(?![\d,.])/g)||[]).length, tg=(tc.match(/\$[\d,]+(\.\d+)?(\/kVAR|\/kWh)? (MEASURED|CALCULATED|ASSUMED)/g)||[]).length; ok(m===tg, `step7/${nm}/${g}: every dollar figure in the customer report is labelled (${m} vs ${tg})`);
      ok(!/\[(MEASURED|CALCULATED|ASSUMED)\]/.test(tc), `step7/${nm}/${g}: labels render as badges`);
      ok(/INTERNAL/.test(ti) && /Plan confidence/.test(ti) && /Six tools/.test(ti), `step7/${nm}/${g}: internal report carries the appendix`);
      for(const x of [...pl.groups.free,...pl.groups.pays]) ok(tc.includes(x.ctitle||x.title) && (x.notPriced || tc.includes(moneyR(x.added?x.added.v:x.values.annual.v))), `step7/${nm}/${g}: ${x.ctitle||x.title} and its figure are in the customer report`);
      if(pl.total.saving>0) ok(tc.includes(moneyR(pl.total.saving)) && tc.includes(moneyR(pl.total.base)) && tc.includes(moneyR(pl.total.after)), `step7/${nm}/${g}: summary figures match the plan`);
      ok(pl.combined.every(c=>tc.includes(moneyR(c.base))), `step7/${nm}/${g}: every site's bill is in the sites table`);
      ok(!/solar(?! YYC)/i.test(tc.slice(0, tc.indexOf('3. Changes that cost nothing'))), `step7/${nm}/${g}: the report does not lead with solar`); } }
  const sp=L.demoProject(ctx); sp.sites.forEach(s=>{s.files=[];}); sp.sites[0].contractInfo={term_end:'2027-06-30',exit_fee:'5000'}; const sr=L.run(ctx,sp), spl=C.plan(sr,sp), sc=txt(C.planReport(spl,'customer',{project:'x'}));
  ok(!/today\s*\$|\$0 /.test(sc) && /retail contract shows/.test(sc), 'step7: a contract-only plan shows no bill and shows the contract');
  const xs=txt(C.planReport(C.plan(L.run(ctx,L.demoProject(ctx)),L.demoProject(ctx)),'customer',{project:'<script>alert(1)</script>'})); ok(!/<script>alert/.test(C.planReport(C.plan(L.run(ctx,L.demoProject(ctx)),L.demoProject(ctx)),'customer',{project:'<script>alert(1)</script>'})), 'step7: names are escaped');
}
// ---- step 4: partner routes: the partner's offer as quoted (scaled) and our own model (co-ownership, partner-buys-all)
{ const M=C.SOLAR_METHOD, cap=200000, v1=24000;
  const m=C.ppaModel({capex:cap,value1:v1}), f=C.solarFinance({annual1:v1,capex:cap,om:0,...C.solarFinanceOpts({})});
  ok(Math.abs(m.purchase.irr-f.irr)<1e-4, 'step4: purchase IRR in the PPA model equals the solar finance IRR');
  ok(Math.abs(m.coown.custCash+ (1-m.terms.share)*cap - cap)<1e-6 && Math.abs(m.coown.custCredit-0.5*M.itcRate*cap)<1e-6, 'step4: unlevered 50/50 cash and credit split the cost');
  const hi=C.ppaModel({capex:cap,value1:90000}); ok(hi.ppa.reachable && hi.ppa.custShare>0 && hi.ppa.custShare<1, 'step4: partner-buys-all solves a customer share when the target is reachable');
  { const P=hi.terms.partnerYears, c=hi.ppa.custShare, tax=[]; let bal=cap*(1-M.itcRate); for(let y=1;y<=M.years;y++){const cca=(y===1?M.ccaFirst:M.ccaRate)*bal; bal-=cca; tax.push((y===1?M.itcRate*cap:0)+cca*M.taxRate);}
    const fl=[-cap,...Array.from({length:P},(_,i)=>(1-c)*90000*Math.pow(1+M.esc,i)+tax[i])], npv=(r)=>fl.reduce((a,x,t)=>a+x/Math.pow(1+r,t),0);
    ok(Math.abs(npv(hi.terms.partnerIrr))<5, 'step4: at the solved share the partner earns its target return'); }
  ok(!m.ppa.reachable || m.ppa.custShare>=0, 'step4: unreachable target reported, not forced');
  const lv=C.ppaModel({capex:cap,value1:v1,terms:{loanRate:0,loanYears:10}}); ok(Math.abs(lv.coown.custCash-0.5*0.35*cap)<1e-6 && Math.abs(lv.coown.loan.service-0.65*cap/10)<1e-6, 'step4: loan at 0% = equity 35%, debt repaid evenly');
  ok(C.ppaModel({capex:0,value1:v1})===null && C.ppaModel({capex:cap,value1:0})===null, 'step4: no model without a cost and a value');
  const site={partnerOffers:{owned:{capex:200000,earn1:60000,earn2:250000,ownerFrom:16,partnerIrr:0.2,date:'2026-12-01',ref:'test'}}};
  const qc=C.partnerQuote(site,'coown',175000), qo=C.partnerQuote(site,'owned',200000);
  ok(!qc.entered && qc.scale===1 && qc.custCash===30000 && qc.custCredit===15000 && qc.earn1===109300 && qc.earn2===221500 && qc.custIrr===0.28, 'step4: the 50/50 placeholder is onBuild\'s example as quoted at its own cost');
  ok(qo.entered && qo.earn1===60000 && qo.capexGap===0 && C.partnerQuote({},'owned',200000)===null, 'step4: an entered onBuild quote is used as entered; no invented 100% quote');
  const p=L.demoProject(ctx); p.sites.forEach(s=>{s.retailRate=0.09;s.retailSource='bill';}); const pl=C.plan(L.run(ctx,p),p), cust=C.planText(pl,'customer'), int=C.planText(pl,'internal');
  const sol=[...pl.groups.pays,...pl.groups.nopay].filter(x=>/_solar$/.test(x.key)); ok(sol.length && sol.every(x=>x.routes.some(r=>r.id==='partner')), 'step4: every solar measure carries the partner route');
  ok(/Shared ownership 50\/50, placeholder: onBuild/.test(int) && /onBuild owns 100%: no onBuild quote for this site yet/.test(int) && /Our estimate/.test(int) && !/placeholder|Our estimate|Our model|onBuild/.test(cust), 'step4: onBuild figures and our estimate in the internal view only');
  const rc=C.planReport(pl,'customer',{project:'x'}); ok(!/placeholder|Our estimate|Our model|IRR|onBuild/.test(rc), 'step4: no partner figures in the customer report');
  ok(sol.every(x=>x.routes.find(r=>r.id==='partner').info.coown), 'step4: every solar measure has a 50/50 quote or placeholder');
  { const p2=L.demoProject(ctx); p2.sites.forEach(s=>{s.retailRate=0.09;s.retailSource='bill';}); p2.sites[0].partnerOffers={owned:{earn1:50000,earn2:300000,ownerFrom:16,partnerIrr:0.2,date:'2026-12-10',ref:'Q-1'}};
    const t2=C.planText(C.plan(L.run(ctx,p2),p2),'internal'); ok(/onBuild owns 100%, onBuild quote 2026-12-10 \(Q-1\)/.test(t2) && /(earn|reach) 20%/.test(t2), 'step4: an entered 100% quote shows as quoted and sets the cross-check target'); }
}
{ ok(C.staleRates('2026-12-17').length===0 && C.staleRates('2027-02-01').some(r=>/Solar Club/.test(r.what)), 'rates: Solar Club flagged once 30 days pass since its check');
  ok(C.SOLAR_CLUB.hi===0.40 && C.SOLAR_CLUB.lo===0.0545, 'rates: Solar Club 40.00¢ / 5.45¢ as on solarclub.ca 2026-12-17'); }

// ---- field playbook: off-the-books levers, internal only, never in the totals
{ const p=L.demoProject(ctx), r=L.run(ctx,p), pl=C.plan(r,p,{today:'2026-12-18'});
  const fr=pl.field.find(f=>f.lever==='ratchet_relief'&&/Foods/.test(f.site)), rp=r.sites.find(s=>/Foods/.test(s.site.name)).ratchetPrem.total;
  ok(fr && Math.abs(fr.value.v-rp)<1e-6, 'field: ratchet lever carries the engine\'s ratchet premium');
  ok(!pl.field.some(f=>f.lever==='idle_meter'), 'field: no low-use flag when every site is above 5% of the largest');
  const cu=C.planText(pl,'customer'), it=C.planText(pl,'internal'), rc=C.planReport(pl,'customer',{project:'x'}), ri=C.planReport(pl,'internal',{project:'x'});
  ok(!/off the books|Game plan|playbook|Status: unconfirmed/.test(cu+rc), 'field: nothing from the playbook in the customer view or report');
  ok(/Possible opportunities off the books/.test(it) && /Possible opportunities off the books/.test(ri) && /Game plan:/.test(it), 'field: playbook and game plan in the internal view and report');
  const p0=L.demoProject(ctx), pl0=C.plan(L.run(ctx,p0),p0,{today:'2026-12-18'}); ok(Math.abs(pl0.total.saving-pl.total.saving)<1e-9, 'field: plan totals unchanged by the playbook');
  const p2=L.demoProject(ctx), f=p2.sites[0]; f.contractInfo={accounts_listed:f.siteCode,planned_volume_kwh:300000,term_end:'2028-03-31',exit_fee:5000};
  p2.sites[1].siteCode='0031000999999'; const r2=L.run(ctx,p2), pl2=C.plan(r2,p2,{fieldRules:{idleShare:0.1},today:'2026-12-18'}), ids=pl2.field.map(x=>x.lever+':'+x.site.split(' ')[0]);
  ['volume_mismatch:Foods','contract_far:Foods','not_on_contract:Maple','idle_meter:Prairie','idle_meter:County'].forEach(k=>ok(ids.includes(k), 'field: lever detected '+k));
  const pr=pl2.field.find(x=>x.lever==='idle_meter'&&/Prairie/.test(x.site)), ch=C.fieldCharges(r2.sites.find(s=>/Prairie/.test(s.site.name)));
  ok(pr.value.v===ch.all && ch.fixed>0 && ch.fixed<ch.all, 'field: low-use meter valued at its delivery charges, fixed part shown');
  f.contractInfo.volume_band_min_pct=80; f.contractInfo.volume_band_max_pct=150; const pl3=C.plan(L.run(ctx,p2),p2,{today:'2026-12-18'});
  ok(!pl3.field.some(x=>x.lever==='volume_mismatch'), 'field: use inside the contract\'s volume band is not flagged');
  f.contractInfo.term_end='2027-03-31'; const pl4=C.plan(L.run(ctx,p2),p2,{today:'2026-12-18'}); ok(!pl4.field.some(x=>x.lever==='contract_far'), 'field: a contract ending within 12 months is left to the renewal item');
  const p5=L.demoProject(ctx); p5.sites=p5.sites.slice(2,3); const pl5=C.plan(L.run(ctx,p5),p5,{fieldRules:{idleShare:1}}); ok(!pl5.field.some(x=>x.lever==='idle_meter'), 'field: the only meter on an account is never flagged for removal');
}

{ // tariff data: no overlapping rows; ENMAX 2027 rates start Jan 1 2027 (AUC Decision 31049-D01-2026)
  const src=fs.readFileSync(path.join(__dirname,'..','src','tariff_data.js'),'utf8'), T=JSON.parse(src.slice(src.indexOf('{'),src.lastIndexOf('}')+1));
  const g={}; T.components.forEach(c=>{const k=[c.p,c.rc,c.key,c.cond].join('|'); (g[k]=g[k]||[]).push(c);});
  let over=[]; Object.entries(g).forEach(([k,a])=>{a.sort((x,y)=>x.start<y.start?-1:1); for(let i=1;i<a.length;i++){const pe=a[i-1].end; if(pe===null||pe>a[i].start) over.push(k+' '+a[i].start);}});
  ok(over.length===0, 'tariff data: no two rows for the same charge overlap in time '+over.slice(0,5).join('; '));
  const at=(rc,key,d)=>T.components.filter(c=>c.p==='ENMAX Power'&&c.rc===rc&&c.key===key&&!c.cond&&c.start<=d&&(c.end===null||d<c.end)).map(c=>c.rate);
  ok(at('D300','service','2027-01-15').join()==='9.678165' && at('D300','service','2026-12-15').join()==='9.644493', 'tariff data: ENMAX D300 service charge 2026 vs 2027');
  ok(at('D310','trans_demand','2027-02-01').join()==='0.299709' && at('D200','tac_quarterly_rider','2027-01-15').join()==='0.000861' && at('D300','tac_deferral_rider','2027-06-01').join()==='0.003252', 'tariff data: ENMAX 2027 transmission demand, Q1 quarterly rider, deferral rider');
  ok(T.components.filter(c=>c.src==='ENMAX_DT_2027_JAN'||c.src==='AUC_ENMAX_QTAC_Q1_2027').every(c=>T.sources.some(s=>s.source_key===c.src)), 'tariff data: every 2027 ENMAX row has its source');
}

{ // field playbook: WSP rules (read Dec 23, 2026) and the billing-error lever
  const p=L.demoProject(ctx), r=L.run(ctx,p), pl=C.plan(r,p,{fieldRules:{idleShare:0.1},today:'2026-12-23'});
  const rat=pl.field.find(x=>x.lever==='ratchet_relief'&&/Foods/.test(x.site)), idl=pl.field.find(x=>x.lever==='idle_meter'&&/County/.test(x.site));
  ok(rat && rat.rules.wsp==='ENMAX' && /trac@enmax\.com/.test(rat.rules.text) && /90-day/.test(rat.steps.join(' ')), 'field rules: ratchet lever on an ENMAX site carries the ENMAX waiver rule and the 90-day step');
  ok(idl && idl.rules.wsp==='FortisAlberta' && /Idle Service Charges/.test(idl.rules.text), 'field rules: low-use meter on a FortisAlberta site carries the Fortis idle-service rule');
  ['ENMAX','FortisAlberta','EPCOR','ATCO Electric'].forEach(w=>['idle_meter','ratchet_relief','billing_error','rate_change'].forEach(l=>ok(/\(|s\.\d|item|Sch\./.test(C.FIELD_RULEBOOK[l][w]||''), `field rules: ${l} for ${w} on file with its clause`)));
  ok(/^No rule on file/.test(C.fieldRule('idle_meter','City of Red Deer Electric Light & Power').text), 'field rules: a WSP with no rule on file says so instead of borrowing another');
  const it=C.planText(pl,'internal'), cu=C.planText(pl,'customer')+C.planReport(pl,'customer',{project:'x'});
  ok(/Rules \(ENMAX\):/.test(it) && !/Rules \(|trac@enmax|Idle Service/.test(cu), 'field rules: in the internal text only');
  const sr=r.sites.find(x=>/Maple/.test(x.site.name)); sr.recon=[{ok:true,period:'2026-08-01 → 2026-08-31',rows:[{category:'Distribution (DAS)',invoice:1500,calc:1000,variance:500,flag:'POTENTIAL DISCREPANCY — review line items'},{category:'Riders',invoice:90,calc:100,variance:-10,flag:'POTENTIAL DISCREPANCY — review line items'}],checks:[]}];
  const be=C.fieldLevers(r,p,{today:'2026-12-23'}).filter(x=>x.lever==='billing_error');
  ok(be.length===1 && be[0].value.v===500 && /24 months/.test(be[0].rules.text) && /\$1,500 vs \$1,000/.test(be[0].facts[0]), 'field: billing-error lever counts only over-billed flagged lines, with the ENMAX 24-month rule');
  sr.recon=[{ok:true,period:'x',rows:[{category:'Distribution (DAS)',invoice:1001,calc:1000,variance:1,flag:'Within tolerance'}],checks:[]}];
  ok(!C.fieldLevers(r,p,{today:'2026-12-23'}).some(x=>x.lever==='billing_error'), 'field: an invoice within tolerance raises no billing-error lever');
  const t1=pl.groups.free.filter(x=>x.tool===1); ok(t1.every(x=>x.watch.some(w=>/^Rate change rules/.test(w))), 'field rules: rate-change items carry the WSP rate-change rule ('+t1.length+' items)'); ok(t1.length>0,'field rules: demo has a rate-change item to check');
}
console.log(`${checks} checks, ${fails} failed`); process.exit(fails?1:0);
