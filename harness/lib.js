// Loads the analyzer's engine files (no page) and builds test projects.
const fs=require('fs'), path=require('path'), vm=require('vm');
const SRC=path.join(__dirname,'..','src');
function loadCore(){
  const ctx={console,Math,Date,JSON,Set,Map,Array,Object,Number,String,Boolean,Error,RegExp,Intl,isFinite,isNaN,parseFloat,parseInt,Symbol,Promise};
  ctx.window=ctx; ctx.self=ctx; vm.createContext(ctx);
  for (const f of ['tariff_data','core','engines_fortis_epcor_atco','strategy_v2'])
    vm.runInContext(fs.readFileSync(path.join(SRC,f+'.js'),'utf8').replace(/^const TARIFF_DATA=/,'var TARIFF_DATA='),ctx,{filename:f+'.js'});
  // demo data generator, copied verbatim from the UI file
  const ui=fs.readFileSync(path.join(SRC,'ui.js'),'utf8');
  const grab=(name)=>{ const i=ui.indexOf('function '+name+'('); let d=0,j=ui.indexOf('{',i); for(;;j++){ if(ui[j]==='{')d++; else if(ui[j]==='}'&&--d===0) break; } return ui.slice(i,j+1); };
  vm.runInContext('var Core=window.Core;'+grab('rng')+grab('demoTables')+';window.demoTables=demoTables;',ctx);
  ctx.Core.init(ctx.TARIFF_DATA); return ctx;
}
let n=0; const uid=()=>'id'+(++n);
function blankSite(name,wsp){ return { id:uid(), name, wsp, rate:"", rateSource:"unknown", siteCode:"", meterId:"", address:"", voltage:"unknown", contract:null, primaryPre2009:false,
  inCalgary:wsp==="ENMAX Power", retailer:"", retailType:"", retailRate:null, retailAdmin:null, lafPct:null, lafEnergy:null, gst:false, pf:null, share:null,
  priorPeak:null, priorPeakKva:null, demandConfirmed:false, hours:"", equipment:"", der:"", notes:"", files:[], invoices:[] }; }
function fileFrom(C,name,res){ return { id:uid(), name, uploaded:"2026-12-16T00:00:00Z", dataType:res.dataType, interval:res.interval||null, conv:res.conv||"", label:res.label||res.endConvention||"",
  layout:res.layout, start:res.start, end:res.end, totalKwh:res.totalKwh, issues:C.validate(res), mapping:res.mapping, siteIds:res.siteIds, meterIds:res.meterIds, rows:res.rows,
  huf:res.huf||null, meta:res.meta||{}, meterType:res.meterType||"" }; }
function demoProject(ctx){
  const C=ctx.Core, t=ctx.demoTables(); n=0;
  const p={ id:'demo', name:"Synthetic Demo Holdings Ltd (TEST DATA)", location:"Calgary, AB", sites:[], notes:[], savings:[] };
  const add=(name,wsp,extra,fname,table)=>{ const s=Object.assign(blankSite(name,wsp),extra); s.files.push(fileFrom(C,fname,C.importRows([table]))); p.sites.push(s); };
  add("Foods plant (SYNTHETIC)","ENMAX Power",{rate:"D310",rateSource:"user_entered",voltage:"secondary",siteCode:"0031000123456"},"foods.csv",t.foods);
  add("Maple office (SYNTHETIC)","ENMAX Power",{rate:"D300",rateSource:"user_entered",voltage:"secondary"},"maple.xlsx",t.maple);
  add("Prairie shop (SYNTHETIC)","ENMAX Power",{rate:"D200",rateSource:"user_entered",voltage:"secondary"},"shop.csv",t.shop);
  add("County garage (SYNTHETIC)","FortisAlberta",{inCalgary:false,rate:"41",rateSource:"user_entered",municipalApplies:false},"garage.csv",t.garage);
  return p;
}
function hufProject(ctx,file,wsp,rate,extra={}){
  const C=ctx.Core; n=0; const res=C.importRows([C.parseCSV(fs.readFileSync(file,'utf8'))]);
  const s=Object.assign(blankSite(path.basename(file),wsp),{rate,rateSource:'huf'},extra); s.files.push(fileFrom(C,path.basename(file),res));
  return { id:'huf', name:path.basename(file), location:'Alberta', sites:[s], notes:[], savings:[] };
}
function run(ctx,p,rateDate='2026-12-01',more={}){ const C=ctx.Core; return C.analyzeCompany(p,Object.assign({rateDate:C.dayOf(rateDate),pfCost:null,contractProposed:null,battery:null,solar:null,solarDesigns:[],placement:null},more)); }
module.exports={loadCore,demoProject,hufProject,run};
