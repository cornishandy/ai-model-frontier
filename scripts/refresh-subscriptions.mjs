import {readFile, writeFile, rename, mkdir, mkdtemp, rm} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {assertSamePredecessor, buildCatalogs, collectSources, parseAssignment, readPrevious, verifyFirstPagesInstall} from './subscription-state.mjs';
import {fetchRap} from './rap-subscriptions.mjs';
import {fetchPriors} from './priors-subscriptions.mjs';
import {sellerSources} from './subscription-sellers.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const get = (dir, file) => readFile(path.join(dir,file), 'utf8');
function assignment(variable, value, header) {
  // The same bytes are embedded in an inline script in the offline edition.
  return '// ' + header + '\nwindow.' + variable + ' = ' + JSON.stringify(value).replaceAll('<','\\u003c') + ';\n';
}
export async function refreshSubscriptions({root=ROOT, outDir=path.join(root,'data'), models=[], fetcher=fetch,
  adapters={rap:fetchRap,priors:fetchPriors,...sellerSources}, log=console.log}={}) {
  const seedDir = path.join(root,'data');
  const [allowanceJs,shareJs] = await Promise.all(['plan-allowances.js','plan-shares.js'].map(f => get(seedDir,f)));
  const bundled = {catalog:parseAssignment(allowanceJs,'PLAN_ALLOWANCES'), shares:parseAssignment(shareJs,'PLAN_SHARES')};
  const loadPredecessor = () => readPrevious({fetcher,bundled,verifyFirstInstall:() => verifyFirstPagesInstall(fetcher)});
  const previous = await loadPredecessor();
  let t3TurnCosts = null;
  const wrappedAdapters = typeof adapters.priors === 'function'
    ? { ...adapters, priors: (opts) => adapters.priors({ ...opts, onT3TurnCosts: (data) => { t3TurnCosts = data; } }) }
    : adapters;
  const state = await collectSources(previous,wrappedAdapters,{fetcher,models,log});
  const {catalog,shares} = buildCatalogs(state);
  await mkdir(outDir,{recursive:true});
  const stage = await mkdtemp(path.join(outDir,'.subscriptions-'));
  const outputs = {
    'subscription-state.json':JSON.stringify(state)+'\n',
    'plan-allowances.js':assignment('PLAN_ALLOWANCES',catalog,'Subscription allowances and dated plan prices. Real API Pricing and Priors (MIT).'),
    'plan-shares.js':assignment('PLAN_SHARES',shares,'Subscription price ratios. Real API Pricing and Priors (MIT).')
  };
  try {
    for (const [f,body] of Object.entries(outputs)) await writeFile(path.join(stage,f),body);
    await assertSamePredecessor(previous, loadPredecessor);
    // Pages only receives the assembled directory after the entire build succeeds.
    for (const f of Object.keys(outputs)) await rename(path.join(stage,f),path.join(outDir,f));
  } finally { await rm(stage,{recursive:true,force:true}); }
  log('Subscription snapshot '+catalog.refresh.id.slice(0,12)+' · '+Object.keys(catalog.plans).length+' plans · '+Object.keys(catalog.allowances).length+' observations');
  return {state,catalog,shares,t3TurnCosts};
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const data = parseAssignment(await get(path.join(ROOT,'data'),'models.js'),'AA_DATA');
  await refreshSubscriptions({models:data.models, ...(process.argv[2] ? {outDir:path.resolve(process.argv[2])} : {})});
}
