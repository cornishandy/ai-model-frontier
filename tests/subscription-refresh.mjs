import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import {assertSamePredecessor, buildCatalogs, collectSources, newState, parseAssignment, readPrevious, verifyFirstPagesInstall, SOURCE_NAMES} from '../scripts/subscription-state.mjs';

const pm = createRequire(import.meta.url)('../plan-math.js');
const seed = {
  catalog:parseAssignment(fs.readFileSync(new URL('../data/plan-allowances.js',import.meta.url),'utf8'),'PLAN_ALLOWANCES'),
  shares:parseAssignment(fs.readFileSync(new URL('../data/plan-shares.js',import.meta.url),'utf8'),'PLAN_SHARES')
};
const pro = 'chatgpt_pro_20x', family = 'gpt-6-2-astra', key = pro+'::'+family;
const plan = {id:pro,lab:'openai',name:'ChatGPT Pro 20x',short:'Pro 20x',fee:200};
const dataDate = '2026-11-27';
const observation = {planId:pro,lab:'openai',family,priceRatio:.06530825,observedFee:200,
  confidence:'medium',dataDate,evidence:{sourceUrl:'https://mypriors.com'}};
const feed = (plans, rows={}) => ({date:'2026-12-02',plans,rows});
const unavailable = async () => {throw Error('Source unavailable');};
const options = {today:'2026-12-05'};
const initial = () => newState(seed.catalog,seed.shares);
const adapters = (overrides={}) => ({...Object.fromEntries(SOURCE_NAMES.map(k => [k,unavailable])),...overrides});
const initialFeeds = () => adapters({priors:async () => feed({[pro]:plan},{[key]:observation}),
  openai:async () => feed({[pro]:plan})});
const price = (catalog,profile,mode,extra={}) => pm.priceTask(catalog,{family,lab:'openai',costPerTask:1},profile,{price:mode,...extra});
const response = (body,status=200) => new Response(body,{status});
const serve = files => async url => {
  const file = new URL(url).pathname.split('/').at(-1);
  return files[file] ? response(files[file]) : response('',404);
};
const legacy = {
  'plan-allowances.js':'window.PLAN_ALLOWANCES = '+JSON.stringify(seed.catalog)+';',
  'plan-shares.js':'window.PLAN_SHARES = '+JSON.stringify(seed.shares)+';'
};

test('credible Priors observation becomes Lane 1 across Plan $, % of week and Tasks/wk; preliminary/low stays Lane 2 and non-weekly withholds weekly',async () => {
  const prelimObs = {planId:pro,lab:'openai',family:'gpt-6-1-terra',priceRatio:.043587,observedFee:200,
    confidence:'low',dataDate,flags:{medianEstimated:true},evidence:{sourceUrl:'https://mypriors.com'}};
  const monthlyPlan = {id:'openai_monthly_only',lab:'openai',name:'OpenAI Monthly',short:'Monthly',fee:50,period:'month'};
  const monthlyObs = {planId:monthlyPlan.id,lab:'openai',family,priceRatio:.1,observedFee:50,
    confidence:'medium',dataDate,evidence:{sourceUrl:'https://mypriors.com'}};
  const feeds = adapters({
    priors: async () => feed({[pro]:plan,[monthlyPlan.id]:monthlyPlan},{[key]:observation,[pro+'::gpt-6-1-terra']:prelimObs,[monthlyPlan.id+'::'+family]:monthlyObs}),
    openai: async () => feed({[pro]:plan,[monthlyPlan.id]:monthlyPlan}),
  });
  const state = await collectSources(initial(),feeds,options);
  const {catalog,shares}=buildCatalogs(state);
  const profile=pm.getExampleProfile(catalog,'heavy');
  const result=price(catalog,profile,'plan');
  assert.ok(Math.abs(result.planCost - observation.priceRatio) < 1e-12);
  assert.equal(result.dataDate,dataDate);
  assert.equal(result.lane,1);
  assert.equal(result.mark,'solid');
  const pctRes = price(catalog,profile,'pct');
  assert.equal(pctRes.omitted,false);
  assert.equal(pctRes.lane,1);
  assert.ok(Math.abs(pctRes.allowanceWk - (200 / (4 * observation.priceRatio))) < 1e-6);
  assert.equal(price(catalog,profile,'plan',{requireWeekly:true}).omitted,false);
  profile.plans.openai.fee=100; profile.use=.25;
  assert.ok(Math.abs(price(catalog,profile,'plan').val - 2*observation.priceRatio) < 1e-12);
  // Preliminary / low-confidence Priors row stays Lane 2 and hides when estimates are off.
  const estProf = pm.getExampleProfile(catalog,'heavy');
  assert.equal(pm.priceTask(catalog,{family:'gpt-6-1-terra',lab:'openai',costPerTask:1},estProf,{price:'plan'}).lane,2);
  estProf.estimate=false;
  assert.equal(pm.priceTask(catalog,{family:'gpt-6-1-terra',lab:'openai',costPerTask:1},estProf,{price:'plan'}).reasonCode,'estimates_off');
  // Non-weekly plan withholds % of week and Tasks/wk.
  const mProf = {...pm.getExampleProfile(catalog,'heavy'), plans:{...pm.getExampleProfile(catalog,'heavy').plans, openai:{id:monthlyPlan.id,fee:null}}};
  assert.equal(price(catalog,mProf,'pct').reasonCode,'no_weekly_evidence');
  assert.equal(price(catalog,mProf,'plan',{requireWeekly:true}).reasonCode,'no_weekly_evidence');
  const r=shares.rows.find(r=>r[0]===plan.name && r[1]===family);
  assert.ok(Math.abs(r[2]/r[3] - observation.priceRatio) < 1e-12);
  assert.equal(shares.refreshId,catalog.refresh.id);
});

test('partial outage, subsequent discovery and withdrawal preserve the correct saved SKU and fee',async () => {
  const first=await collectSources(initial(),initialFeeds(),options);
  const newPlan={...plan,id:'chatgpt_pro_example',name:'ChatGPT Pro Example',fee:500};
  const second=await collectSources(first,adapters({openai:async () => feed({[newPlan.id]:newPlan})}),{today:'2026-12-06'});
  const {catalog}=buildCatalogs(second);
  assert.equal(catalog.plans[newPlan.id].fee,500);
  assert.equal(catalog.refresh.sources.priors.staleSince,'2026-12-06');
  assert.equal(catalog.plans[pro].staleSince,'2026-12-06');
  const saved={plans:{openai:{id:pro,fee:187.5}}};
  assert.deepEqual(pm.sanitizeProfile(saved,catalog).plans.openai,{id:pro,count:1,fee:187.5});
  const incomplete=structuredClone(catalog); delete incomplete.plans[pro];
  assert.deepEqual(pm.sanitizeProfile(saved,incomplete).plans.openai,{id:pro,count:1,fee:187.5});
  assert.deepEqual(pm.sanitizeProfile({plans:{openai:{id:pro,count:2,fee:187.5}}},incomplete).plans.openai,{id:pro,count:2,fee:187.5});
  const third=await collectSources(second,adapters({openai:async () => ({...feed({[pro]:{...plan,status:'retired'}}),date:'2026-12-07'})}),{today:'2026-12-07'});
  const retired=buildCatalogs(third);
  assert.equal(price(retired.catalog,saved,'plan').reasonCode,'retired_plan');
  assert.ok(!Object.hasOwn(retired.shares.plans,plan.name));
});

test('unreadable prior state cannot bootstrap over a publication; migration is one time',async () => {
  const verified=async () => true;
  await assert.rejects(readPrevious({bundled:seed,fetcher:serve({})}),/incomplete/);
  assert.equal((await readPrevious({bundled:seed,fetcher:serve({}),verifyFirstInstall:verified})).version,1);
  const state=await readPrevious({bundled:seed,fetcher:serve(legacy)});
  const {catalog,shares}=buildCatalogs(state);
  const files={'plan-allowances.js':'window.PLAN_ALLOWANCES = '+JSON.stringify(catalog)+';',
    'plan-shares.js':'window.PLAN_SHARES = '+JSON.stringify(shares)+';', 'subscription-state.json':JSON.stringify(state)};
  assert.deepEqual(await readPrevious({bundled:seed,fetcher:serve(files)}),state);
  await assert.rejects(readPrevious({bundled:seed,fetcher:serve({...files,'subscription-state.json':null}),verifyFirstInstall:verified}),/missing its prior/);
  await assert.rejects(readPrevious({bundled:seed,fetcher:serve({...files,'subscription-state.json':JSON.stringify({...state,sources:{bad:{}}})})}),/mismatch/);
  await assert.rejects(readPrevious({bundled:seed,fetcher:async()=>response('blocked',503),verifyFirstInstall:verified}),/Cannot read previous/);
});

test('renamed product uses one identity in the legacy catalog and retains its saved fee',async () => {
  const renamed={...plan,name:'ChatGPT renamed test product',fee:205};
  const first=await collectSources(initial(),adapters({openai:async () => feed({[pro]:renamed})}),options);
  const {catalog,shares}=buildCatalogs(first);
  assert.equal(catalog.plans[pro].name,renamed.name);
  assert.deepEqual(shares.plans[renamed.name],[205,'openai']);
  assert.ok(!Object.hasOwn(shares.plans,plan.name));
  assert.ok(!shares.rows.some(r=>r[0]===plan.name));
  const saved={plans:{openai:{id:pro,fee:187.50}}};
  assert.deepEqual(pm.sanitizeProfile(saved,catalog).plans.openai,{id:pro,count:1,fee:187.50});
});

test('older response cannot roll back a price when another seller advances', async () => {
  const newer={...plan,fee:250,dataDate:'2026-12-04'};
  const first=await collectSources(initial(),adapters({openai:async () => ({...feed({[pro]:newer}),date:'2026-12-04'})}),options);
  const g={id:'google_ai_new',name:'Google AI New',lab:'google',fee:30};
  const second=await collectSources(first,adapters({openai:async () => feed({[pro]:plan}),google:async()=>feed({[g.id]:g})}),options);
  const {catalog}=buildCatalogs(second);
  assert.equal(catalog.plans[pro].fee,250);
  assert.equal(catalog.refresh.sources.openai.date,'2026-12-04');
  assert.equal(catalog.plans[g.id].fee,30);
});

test('first Pages installation permits its own pending job and refuses any earlier deployment', async () => {
  const env={GITHUB_REPOSITORY:'cornishandy/ai-model-frontier',GITHUB_TOKEN:'test',GITHUB_SHA:'first'};
  const current={id:42,sha:'first'};
  const api=(deployments,statuses) => async url => Response.json(url.includes('/statuses?') ? statuses : deployments);
  assert.equal(await verifyFirstPagesInstall(api([current],[{state:'in_progress'}]),env),true);
  assert.equal(await verifyFirstPagesInstall(api([current],[{state:'success'}]),env),false);
  assert.equal(await verifyFirstPagesInstall(api([current,{id:41,sha:'older'}],[]),env),false);
});

test('a slow refresh cannot replace a deployment that advanced during source collection', async () => {
  const base=initial();
  const newer=await collectSources(base,initialFeeds(),options);
  await assert.rejects(assertSamePredecessor(base,async()=>newer),/deployment changed/);
  await assertSamePredecessor(newer,async()=>structuredClone(newer));
});

test('Fable-only price requires evidence specific to that plan and usage context', () => {
  const catalog=structuredClone(seed.catalog);
  const planId='claude_max_20x', family='claude-fable-5-2';
  const row=catalog.allowances[planId+'::'+family]={status:'active',priceEstimate:{priceRatio:.03,observedFee:200}};
  const profile=pm.getExampleProfile(catalog,'heavy');
  const quote=()=>pm.priceTask(catalog,{family,lab:'anthropic',costPerTask:1},profile,{price:'plan'});
  assert.equal(quote().planCost,.03);
  profile.fableCap='own';
  assert.equal(quote().reasonCode,'missing_scoped_price');
  row.priceEstimate.ownPriceRatio=.058;
  assert.equal(quote().planCost,.058);
});

test('seller withdrawal removes one model from both catalogs while its plan stays available', async () => {
  const withdrawn={planId:pro,lab:'openai',family,dataDate:'2026-12-02',status:'retired',evidence:{sourceUrl:'https://openai.com/'}};
  const feeds={...initialFeeds(),openai:async()=>feed({[pro]:plan},{[key]:withdrawn})};
  const {catalog,shares}=buildCatalogs(await collectSources(initial(),feeds,options));
  assert.equal(catalog.plans[pro].fee,200);
  assert.equal(price(catalog,pm.getExampleProfile(catalog,'heavy'),'plan').reasonCode,'withdrawn_model');
  assert.ok(!shares.rows.some(r=>r[0]===plan.name && r[1]===family));
});

test('second publication advances one seller with other sources offline and preserves a custom fee', async t => {
  const {refreshSubscriptions}=await import('../scripts/refresh-subscriptions.mjs');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const outDir=fs.mkdtempSync(join(tmpdir(),'plan-publication-'));
  t.after(()=>fs.rmSync(outDir,{recursive:true,force:true}));
  const first=await refreshSubscriptions({outDir,fetcher:serve(legacy),adapters:initialFeeds(),log:()=>{}});
  const firstFiles=Object.fromEntries(fs.readdirSync(outDir).map(f=>[f,fs.readFileSync(join(outDir,f),'utf8')]));
  const g={id:'google_ai_new',name:'Google AI New',lab:'google',fee:50};
  const second=await refreshSubscriptions({outDir,fetcher:serve(firstFiles),adapters:adapters({google:async()=>feed({[g.id]:g})}),log:()=>{}});
  assert.notEqual(first.catalog.refresh.id,second.catalog.refresh.id);
  assert.deepEqual(second.shares.plans[g.name],[50,'google']);
  assert.equal(second.shares.refreshId,second.catalog.refresh.id);
  assert.ok(second.catalog.refresh.sources.openai.staleSince);
  const saved={plans:{openai:{id:pro,fee:187.5}},estimate:true};
  const q=price(second.catalog,pm.sanitizeProfile(saved,second.catalog),'plan');
  assert.equal(q.val,observation.priceRatio*(187.5/200));
  assert.equal(q.dataDate,dataDate);
});
