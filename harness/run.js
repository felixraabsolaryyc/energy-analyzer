// Headless run of the analyzer's calculation core on one HUF.
const fs=require('fs'), path=require('path'), vm=require('vm');
const src=path.join(__dirname,'..','src');
const ctx={console,Math,Date,JSON,Set,Map,Array,Object,Number,String,Error,RegExp,Intl,isFinite,parseFloat,parseInt};
ctx.window=ctx; ctx.self=ctx; vm.createContext(ctx);
for (const f of ['tariff_data','core','engines_fortis_epcor_atco','strategy_v2','more_wsps','rate_ref'])
  { try{ vm.runInContext(fs.readFileSync(path.join(src,f+'.js'),'utf8').replace(/^const TARIFF_DATA=/,'var TARIFF_DATA='),ctx,{filename:f}); }catch(e){ console.error('load',f,e.message); } }
const C=ctx.Core; C.init(ctx.TARIFF_DATA);
const [file,wsp,rate,rateDate]=process.argv.slice(2);
const res=C.importRows([C.parseCSV(fs.readFileSync(file,'utf8'))]);
const site={id:'s1',name:'Site',wsp,rate,rateSource:'huf',siteCode:'',meterId:'',address:'',voltage:'unknown',contract:null,primaryPre2009:false,inCalgary:wsp==='ENMAX Power',
 retailer:'',retailType:'',retailRate:null,retailAdmin:null,lafPct:null,lafEnergy:null,gst:false,pf:null,share:null,priorPeak:null,priorPeakKva:null,demandConfirmed:false,hours:'',equipment:'',der:'',notes:'',invoices:[],
 files:[{id:'f1',name:path.basename(file),dataType:res.dataType,interval:res.interval||null,conv:res.conv||'',label:res.label||'',layout:res.layout,start:res.start,end:res.end,totalKwh:res.totalKwh,issues:C.validate(res),rows:res.rows,huf:res.huf||null,meta:res.meta||{}}]};
const p={id:'p',name:'Test',location:'Calgary, AB',sites:[site],notes:[],savings:[]};
const out=C.analyzeCompany(p,{rateDate:C.dayOf(rateDate||'2026-12-01'),pfCost:null,contractProposed:null,battery:null,solar:null,solarDesigns:[],placement:null});
fs.writeFileSync(path.join(__dirname,'..','private','scratch','out.json'),JSON.stringify(out,(k,v)=>k==='rows'||k==='prof'?undefined:v,1));
const s=out.sites[0];
console.log('import issues:',res.issues.map(i=>i.level+': '+i.msg||i.text||JSON.stringify(i)).slice(0,10));
console.log('errors:',s.errors); console.log('warnings:',(s.warnings||[]).slice(0,10));
console.log('keys:',Object.keys(s).join(', '));
