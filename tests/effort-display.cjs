// Run with PLAYWRIGHT_PATH pointing to playwright. Mock all network traffic.
const { chromium, webkit } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const hook = `
  window.fixture = {
    set(patch, family = 'claude-opus-5-5') {
      Object.assign(S, patch);
      S.selected = new Set(ALL.filter(m => m.family === family && ['medium','high','max'].includes(m.effort)).map(m => m.id));
      fixAxes(); fixMarks(); syncControls(); renderList(); render();
    },
    view() { return { snap: snapshot(), points: lastPoints.map(p => [p.m.effort,p.xv,p.yv]), svg: svgString().text }; },
    load(payload) {
      U=usagePrep(payload); usageChecked=Date.now(); usageCred={}; applyUsageTurnCosts(payload);
      $('usageCard').open=true; renderUsage(); render();
    },
    fees(month) { return usageMonthFee(0,month); },
    change(to,form='auto',metric) { return changeValue({rawY:80},{rawY:to},'y',METRICS[metric] || {ref:{value:80},raw:{fmt:one}},form); },
    tierWinner() {
      const models=lastPoints.map(p=>p.m).sort((a,b)=>b.costPerTask-a.costPerTask);
      const before=models.map(m=>m.frontierCode);
      models.forEach((m,i)=>m.frontierCode=[.8,.72,.7199999][i]);
      S.tierRing=true; render();
      const x=+document.querySelector('#chart .tier-winner').getAttribute('cx');
      const winner=lastPoints.find(p=>p.px===x).yv;
      models.forEach((m,i)=>m.frontierCode=before[i]);
      S.tierRing=false; render();
      return winner;
    }
  };
`;
async function check(browserType) {
  const browser = await browserType.launch();
  try {
    const page = await browser.newPage({viewport:{width:1380,height:1000}, colorScheme:'light'});
    const errors=[];
    page.on('pageerror', e=>errors.push(e.message));
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.hostname!=='frontier.test')return route.abort();
      const file = path.join(__dirname,'..',url.pathname);
      if(!fs.existsSync(file))return route.abort();
      const html=url.pathname==='/index.html';
      let body=fs.readFileSync(file,'utf8');
      if(html)body=body.replace('  // ---------- boot ----------',hook+'\n  // ---------- boot ----------');
      return route.fulfill({contentType:html?'text/html':'text/javascript',body});
    });
    await page.goto('https://frontier.test/index.html?noAutoUpdate&opts=1&price=api&autoLight=harbor&autoDark=sounding');
    assert.deepEqual(errors,[]);
    const theme=()=>page.locator('html').getAttribute('data-theme');
    assert.equal(await theme(),'harbor');
    await page.emulateMedia({colorScheme:'dark'});
    await page.waitForFunction(()=>document.documentElement.dataset.theme==='sounding');
    const set=patch=>page.evaluate(p=>fixture.set(p),patch);
    await set({x:'costPerTask',y:'frontierCode',price:'api',labels:'none',pareto:'off',zone:'top',tierPct:10,tierRing:false,tierHalf:true,changeLabels:'y',curve:'straight'});
    const view=()=>page.evaluate(()=>fixture.view());
    const initial=await view();
    assert.equal(initial.points.length,3);
    const links=page.locator('#chart .effort-link');
    assert.deepEqual(await links.evaluateAll(els=>els.map(e=>[e.dataset.from,e.dataset.to])),[['medium','high'],['high','max']]);
    assert.match(initial.svg,/−3.1 pts/);
    assert.deepEqual(await page.evaluate(()=>[79.7,80,80.3].map(v=>fixture.change(v))),['−0.00375×','0.00×','+0.00375×']);
    assert.equal(await page.evaluate(()=>fixture.change(79.996,'dp')),'−0.004 (−0.005%)');
    assert.equal(await page.locator('.tier-winner').count(),0);
    assert.equal(await page.locator('.tier-half').count(),1);
    // Exactly at 10% qualifies, but a cheaper point just below it does not.
    assert.equal(await page.evaluate(()=>fixture.tierWinner()),.72);
    assert.equal(await page.evaluate(()=>fixture.change(79.8,'auto','outputSpeed')),'−0.2 t/s');
    await set({tierPct:5,tierRing:true,rangeAlpha:14,glow:'on'});
    assert.equal(await links.count(),2);
    assert.equal(await page.locator('.tier-winner').count(),1);
    assert.equal(await page.locator('#halfLabel').textContent(),'(2.5%)');
    await set({tierPct:33.333});
    assert.equal(await page.locator('#halfLabel').textContent(),'(16.67%)');
    assert.equal(await page.locator('.effort-range circle').count(),2);
    assert.deepEqual((await view()).points,initial.points);
    for (const curve of ['wave','rise','glide','rocket','comet']) {
      await page.selectOption('#curve',curve);
      const {svg,snap}=await view();
      assert.equal(snap.curve,curve);
      assert.match(svg,/effort-change/);
      assert.doesNotMatch(svg,/NaN|Infinity/);
    }
    await page.selectOption('#changeAsY','custom');
    assert.equal(await page.locator('#changeMixY').isVisible(),true);
    await page.locator('#changeMixY button[data-tok="r"]').first().click();
    assert.match((await view()).snap.changeAsY,/r/);
    assert.equal((await view()).snap.valueAsY,'auto');
    await set({price:'plan',valueLabels:'both',valueStyle:'ticket',changeLabels:'both',xRel:'best',shape:'diamond'});
    assert.doesNotMatch((await view()).svg,/NaN|Infinity/);
    // Only the estimated plan cost gets a qualifier. The benchmark is measured.
    const changes=()=>page.locator('#chart .effort-change text').allTextContents();
    await page.evaluate(()=>fixture.set({x:'costPerTask',y:'intelligence',xRel:'off',shape:'standard',changeLabels:'y',changeAsY:'auto'},'claude-sonnet-5-5'));
    assert.equal((await changes()).length,2);
    assert.doesNotMatch((await changes()).join(''),/≈/);
    await page.evaluate(()=>fixture.set({x:'intelligence',y:'costPerTask',changeLabels:'both'},'claude-sonnet-5-5'));
    assert.match((await changes())[0],/^[^≈]+ · ≈/);
    const estimates=()=>page.locator('#chart .plot-value.lbl-lane2').allTextContents();
    assert.match((await estimates())[0],/^[^≈]+ · ≈/);
    for (const valueLabels of ['both','y']) {
      await page.evaluate(valueLabels=>fixture.set({basis:'A',x:'costPerTask',y:'myCost',valueLabels},'claude-sonnet-5-5'),valueLabels);
      const values=await estimates();
      assert.ok(values.length);
      for (const v of values) assert.match(v,valueLabels==='both'?/^≈\$[^·]+ · ≈\$/:/^≈\$/);
    }
    await page.locator('#sidebar').evaluate(el=>el.scrollTop=el.scrollHeight);
    const box=await page.locator('#setUpdate').boundingBox();
    assert.ok(box.y>0 && box.y<245);
    const {browserPayload}=await import('../usage/test-fixture.mjs');
    const data=browserPayload();
    data.instances[0]={ id:'claudeAgent',driver:'claudeAgent',label:'Claude',billing:'subscription',requestUnit:'turns' };
    data.turnCosts=[{aa:'claude-opus-5-5', effort:'high', turns:5,costUsd:25,medianUsd:2,first:data.range.first,last:data.range.last}];
    data.turnDays=[{d:data.range.first,inst:0,lab:'anthropic',family:'claude-opus-5-5',turns:5,cost:25}];
    await page.evaluate(d=>fixture.load(d),data);
    await set({shape:'standard',price:'api',x:'myUsageCostPerTurn',y:'frontierCode',xRel:'off'});
    assert.equal((await view()).points[0][1],5);
    await page.selectOption('#turnStat','median');
    assert.equal((await view()).points[0][1],2);
    assert.match(await page.locator('#weekFit').innerText(),/Pro/);
    const row=page.locator('#usagePlanTable tr[data-inst="claudeAgent"]');
    await row.locator('[data-f="fee"]').fill('100');
    await row.locator('[data-f="fee"]').press('Tab');
    const editPlan=async (row, changes)=>{
      for (const [key, value] of changes) {
        await row.locator('[data-f="'+key+'"]').evaluate((el,v)=>{
          el.value=v;
          el.dispatchEvent(new Event('change',{bubbles:true}));
        },value);
      }
    };
    await editPlan(row,[['qty','0'],['since','2026-10-16'],['prevQty','2'],['nextQty','1']]);
    assert.equal(await page.evaluate(()=>fixture.fees('2026-09')),200);
    assert.equal(await page.evaluate(()=>fixture.fees('2026-10')),3000/31);
    assert.equal(await page.evaluate(()=>fixture.fees('2026-11')),0);
    assert.doesNotMatch(JSON.stringify((await view()).snap),/turnDays|nextQty|usagePlans|turnStat/);
    // The turn log can predate the request scan. Two subscription routes
    // share one fee, and a separate paid API route never counts toward it.
    const shared = browserPayload();
    shared.instances = ['codex','codex_lean','codex_openai_api'].map((id,i)=>({
      id,label:id,driver:i===1?id:'codex',billing:i===2?'api':'subscription',requestUnit:'turns'
    }));
    shared.models[0].aa='gpt-6-2-sol'; shared.models[0].lab='openai';
    shared.days[0].r=[10,30,60].map((cost,i)=>[0,i,-1,1,10,90,0,10,7,cost]);
    shared.turnDays=[10,30].map((cost,inst)=>({d:'2026-09-21',inst,lab:'openai',family:'gpt-6-2-sol',turns:1,cost,hasSubagents:inst===0}));
    const bill=()=>page.locator('#usageScenario').innerText();
    const paid=page.locator('#usagePlanTable tr[data-inst="codex"]');
    const lean=page.locator('#usagePlanTable tr[data-inst="codex_lean"]');
    // A calculator choice or provider name may suggest a plan, never add a charge.
    await set({plan:'ChatGPT Plus',usagePeriod:'all',usagePlans:{codex:{qty:1,fee:20}}});
    await page.evaluate(d=>fixture.load(d),shared);
    assert.match(await bill(),/\$20 as of .*\$20 for November[\s\S]*With current OpenAI \$20/);
    assert.equal(await lean.locator('[data-f="fee"]').inputValue(),'0');
    const named=structuredClone(shared);
    named.instances[1].label='ChatGPT Pro 20x';
    await set({usagePlans:{}});
    await page.evaluate(d=>fixture.load(d),named);
    assert.match(await bill(),/\$0 as of .*\$0 for November/);
    assert.match(await paid.locator('[data-f="plan"] option:checked').innerText(),/ChatGPT Plus/);
    assert.match(await lean.locator('[data-f="plan"] option:checked').innerText(),/ChatGPT Pro 20x/);
    await editPlan(paid,[['plan','ChatGPT Plus']]);
    assert.match(await bill(),/\$20 as of .*\$20 for November/);
    await editPlan(lean,[['plan','ChatGPT Plus']]);
    assert.match(await bill(),/\$40 as of .*\$40 for November/);
    await editPlan(lean,[['plan','']]);
    // Preserve old turn weeks without constructing decades of empty rows before the scan.
    const early=structuredClone(shared);
    early.turnDays.push({...early.turnDays[0],d:'1998-10-05'});
    await page.evaluate(d=>fixture.load(d),early);
    assert.equal(await page.locator('#weekFit tbody tr').count(),3);
    assert.match(await page.locator('#weekFit tbody tr:last-child').innerText(),/1998/);
    await page.evaluate(d=>fixture.load(d),shared);
    assert.equal(await page.locator('#weekFit tbody tr').count(),2);
    assert.match(await page.locator('#usagePlanTable tfoot tr:first-child').innerText(),/2\.00× your fees/);
    assert.match(await page.locator('#weekFit tbody tr:last-child').innerText(),/≥/);
    assert.equal(await page.locator('#weekFit [title*="Subagent"]').count(),1);
    assert.equal(await page.locator('#weekFit .fits').count(),0);
    const firstWeek=()=>page.locator('#weekFit tbody tr:last-child').innerText();
    const combined=await firstWeek();
    await editPlan(paid,[['billing','api']]);
    const single=await firstWeek();
    assert.match(single,/≥/);
    assert.notEqual(single,combined);
    assert.equal(await page.locator('#weekFit [title*="Subagent"]').count(),0);
    await editPlan(paid,[['billing','unknown']]);
    assert.equal(await firstWeek(),single);
    assert.match(await page.locator('#weekNote').innerText(),/1 T3 turn omitted/);
    await editPlan(paid,[['billing','subscription']]);
    assert.equal(await firstWeek(),combined);
    assert.doesNotMatch(await page.locator('#weekNote').innerText(),/omitted/);
    await editPlan(paid,[['since','2026-10-16'],['qty','0']]);
    assert.equal(await page.evaluate(()=>fixture.fees('2026-09')),20);
    assert.equal(await page.evaluate(()=>fixture.fees('2026-11')),0);
    await page.selectOption('#weekSource','scan');
    assert.equal(await page.locator('#weekFit tbody tr').count(),2);
    assert.match(await firstWeek(),/T3 ≥/);
    await editPlan(paid,[['billing','unknown']]);
    assert.match(await page.locator('#weekNote').innerText(),/omitted for unknown billing/);
    await editPlan(paid,[['billing','subscription']]);
    // Unknown billing can change a recommendation. Only its own lab and week are incomplete.
    const two=browserPayload();
    two.range={first:'2026-10-05',last:'2026-10-19'};
    two.generatedAt='2026-10-19T12:00:00Z';
    two.sources=[{id:'t3-usage-cache',...two.range}];
    two.instances=['claudeAgent','alternate'].map((id,i)=>({id,label:id,driver:'claudeAgent',billing:i?'unknown':'subscription',requestUnit:'calls'}));
    two.models[0].lab='anthropic'; two.models[0].aa='claude-opus-5-5';
    two.days=['2026-10-07','2026-10-14'].map(d=>({d,r:[[0,0,-1,1,10,90,0,10,7,10]]}));
    two.days[0].r.push([0,1,-1,50,10,90,0,10,7,5000]);
    // Native Grok can only use scan prices, but its billing rules still apply.
    const grok=structuredClone(two);
    grok.instances.forEach((r,i)=>Object.assign(r,{id:i?'grok2':'grok',driver:'grok'}));
    Object.assign(grok.models[0],{lab:'xai',aa:'grok-4-7'});
    await page.evaluate(d=>fixture.load(d),grok);
    const grok2=page.locator('#usagePlanTable tr[data-inst="grok2"]');
    assert.equal(await page.locator('#weekFit .fits').count(),1);
    assert.match(await page.locator('#weekNote').innerText(),/50 requests omitted/);
    await editPlan(grok2,[['billing','api']]);
    assert.equal(await page.locator('#weekFit .fits').count(),2);
    await editPlan(grok2,[['billing','subscription']]);
    assert.match(await firstWeek(),/over/);
    await page.evaluate(d=>fixture.load(d),two);
    const alt=page.locator('#usagePlanTable tr[data-inst="alternate"]');
    assert.equal(await page.locator('#weekFit .fits').count(),1);
    assert.match(await firstWeek(),/≥/);
    assert.match(await page.locator('#weekNote').innerText(),/50 requests omitted/);
    await editPlan(alt,[['billing','api']]);
    assert.equal(await page.locator('#weekFit .fits').count(),2);
    await editPlan(alt,[['billing','subscription']]);
    assert.match(await firstWeek(),/over/);
    // Independent sources can disagree on the same plan, even on a matching date.
    two.days[0].r.pop();
    two.turnDays=[{d:two.days[0].d,inst:0,lab:'anthropic',family:two.models[0].aa,cost:5000,turns:5}];
    await page.evaluate(d=>fixture.load(d),two);
    assert.match(await firstWeek(),/T3 ≥/);
    assert.equal(await page.locator('#weekFit .fits').count(),1);
    assert.match(await page.locator('#weekNote').innerText(),/never added/);
    // Both sources exceed capacity. Show the higher alternative as well.
    two.days[0].r[0][9]=4000;
    await page.evaluate(d=>fixture.load(d),two);
    assert.match(await firstWeek(),/Ultra · ≥[\d,]+%[\s\S]*T3 ≥/);
    two.days[0].r[0][9]=10;
    // The scan can also have an extra day while the T3 dates all match.
    two.days.push({...two.days[0],d:'2026-10-08'});
    two.turnDays[0].cost=10;
    await page.evaluate(d=>fixture.load(d),two);
    assert.match(await firstWeek(),/T3 ≥/);
    assert.equal(await page.locator('#weekFit .fits').count(),1);
    // An already-over scan keeps its overage margin when an extra day faces a smaller T3 total.
    two.days[0].r[0][9]=4000;
    await page.evaluate(d=>fixture.load(d),two);
    assert.match(await firstWeek(),/over/);
    assert.doesNotMatch(await firstWeek(),/T3 ≥/);
    two.days[0].r[0][9]=10;
    two.days.pop();
    // A missing rate must not displace a known overage with a lower estimate.
    const mixed=structuredClone(two);
    mixed.models.push({...mixed.models[0],id:'older',aa:'claude-3-5-haiku'});
    mixed.days[0].r[0][9]=5000;
    mixed.days[0].r.push([1,0,-1,1,10,90,0,10,7,1]);
    for (const source of ['scan','turns']) {
      await page.evaluate(d=>fixture.load(d),mixed);
      await page.selectOption('#weekSource',source);
      assert.match(await firstWeek(),/Ultra · (?:Scan )?≥[\d,]+%[\s\S]*over/);
    }
    await page.selectOption('#weekSource','scan');
    // A higher total or disjoint dates matter even if both are below the cap.
    two.turnDays[0].cost=40;
    await page.evaluate(d=>fixture.load(d),two);
    assert.match(await firstWeek(),/T3 ≥/);
    assert.equal(await page.locator('#weekFit .fits').count(),1);
    Object.assign(two.turnDays[0],{d:'2026-10-08',cost:10});
    await page.evaluate(d=>fixture.load(d),two);
    assert.match(await firstWeek(),/T3 ≥/);
    await page.selectOption('#weekSource','turns');
    assert.match(await firstWeek(),/Scan ≥/);
    await page.selectOption('#weekSource','scan');
    two.turnDays[0].d=two.days[0].d;
    // A model available only with a higher tier rules out an otherwise affordable plan.
    for (const cost of [20,0,null]) {
      Object.assign(two.turnDays[0],{family:'claude-fable-5-2',cost});
      await page.evaluate(d=>fixture.load(d),two);
      assert.equal(await page.locator('#weekFit .fits').count(),cost===0 ? 2 : 1);
      assert.match(await firstWeek(),/Max ·/);
      await page.selectOption('#weekLab','anthropic');
      assert.match(await firstWeek(),/T3 · Not included/);
      assert.match(await page.locator('#weekFit tbody tr:last-child td:first-of-type').getAttribute('title'),/claude-fable-5-2/);
      await page.selectOption('#weekLab','all');
    }
    // Only Pro excludes Fable. A missing Haiku rate on Max and Ultra isn't a lab-wide exclusion.
    const unrated=structuredClone(two);
    unrated.models[0].aa='claude-3-5-haiku';
    await page.evaluate(d=>fixture.load(d),unrated);
    for (const source of ['turns','scan']) {
      await page.selectOption('#weekSource',source);
      assert.equal(await page.locator('#weekFit tbody tr:last-child td:first-of-type').innerText(),'No rate');
    }
    await page.selectOption('#weekLab','anthropic');
    assert.equal(await page.locator('#weekFit tbody tr:last-child td[title*="· Incomplete"]').count(),0);
    await page.selectOption('#weekLab','all');
    Object.assign(two.turnDays[0],{family:null,cost:null});
    const unpriced=structuredClone(two);
    unpriced.models.push({...two.models[0],id:'fable',aa:'claude-fable-5-2'});
    unpriced.days[0].r.push([unpriced.models.length-1,0,-1,1,10,90,0,10,7,null]);
    await page.evaluate(d=>fixture.load(d),unpriced);
    assert.match(await firstWeek(),/Max ·/);
    await page.evaluate(d=>fixture.load(d),two);
    assert.equal(await page.locator('#weekFit .fits').count(),1);
    assert.match(await firstWeek(),/T3 · Incomplete/);
    // Subagent-flagged T3 turns still under the cap must not downgrade a complete request scan.
    Object.assign(two.turnDays[0],{family:two.models[0].aa,cost:10,hasSubagents:true});
    await page.evaluate(d=>fixture.load(d),two);
    assert.equal(await page.locator('#weekFit .fits').count(),2);
    delete two.turnDays[0].hasSubagents;
    two.days[0].r[0][9]=5000;
    two.turnDays[0].cost=10;
    await page.evaluate(d=>fixture.load(d),two);
    await page.selectOption('#weekSource','turns');
    assert.match(await firstWeek(),/Scan ≥/);
    // An unpriced T3 record must not hide a known overage in the scan.
    for (const [family,cost] of [[null,null],[two.models[0].aa,0],['claude-3-5-haiku',1]]) {
      Object.assign(two.turnDays[0],{family,cost});
      await page.evaluate(d=>fixture.load(d),two);
      await page.selectOption('#weekLab','all');
      assert.match(await firstWeek(),/Ultra · Scan ≥[\d,]+%[\s\S]*over/);
      await page.selectOption('#weekLab','anthropic');
      assert.equal((await firstWeek()).match(/Scan ≥/g)?.length,3);
    }
    // One model with no weekly rate should not hide an independently priced overage.
    two.turnDays.push({...two.turnDays[0],family:two.models[0].aa,cost:10});
    await page.evaluate(d=>fixture.load(d),two);
    await page.selectOption('#weekLab','all');
    assert.match(await firstWeek(),/Scan ≥[\d,]+%[\s\S]*over/);
    two.turnDays.shift();
    // Whole weeks with just one source still show the recorded work in either view.
    two.turnDays[0].d=two.days[1].d;
    two.days[0].r[0][9]=100000;
    two.days[1].r=[];
    await page.evaluate(d=>fixture.load(d),two);
    for (const lab of ['all','anthropic']) {
      await page.selectOption('#weekLab',lab);
      await page.selectOption('#weekSource','turns');
      assert.match(await firstWeek(),/Scan ≥[\d,]+%[\s\S]*over/);
      assert.equal(await page.locator('#weekFit .fits').count(),0);
      await page.selectOption('#weekSource','scan');
      assert.match(await page.locator('#weekFit tbody tr').nth(1).innerText(),/T3 ≥/);
      assert.equal(await page.locator('#weekFit tbody tr').nth(1).locator('.fits').count(),0);
    }
    await page.selectOption('#weekLab','all');
    await page.selectOption('#weekSource','turns');
    await editPlan(page.locator('#usagePlanTable tr[data-inst="claudeAgent"]'),[['billing','unknown']]);
    assert.match(await firstWeek(),/Billing unknown/);
    assert.match(await page.locator('#weekNote').innerText(),/1 request omitted/);
    await page.selectOption('#weekSource','scan');
    // Future-only plan with no scan rows and no T3 turns stays "No active plan";
    // a T3-only route with turnDays avoids showing $0.00 spend.
    const futureOnly = browserPayload();
    futureOnly.instances = [
      { id:'claudeAgent', label:'Claude', driver:'claudeAgent', billing:'subscription', requestUnit:'calls' },
      { id:'codex', label:'Codex', driver:'codex', billing:'subscription', requestUnit:'turns' },
    ];
    futureOnly.days[0].r = [];
    futureOnly.turnDays = [{ d: futureOnly.range.first, inst: 1, lab: 'openai', family: 'gpt-6-2-sol', turns: 1, cost: 10 }];
    await set({ usagePlans: { claudeAgent: { qty: 1, prevQty: 0, since: '2026-11-16', fee: 100 } } });
    await page.evaluate(d => fixture.load(d), futureOnly);
    assert.match(await page.locator('#usagePlanTable tr[data-inst="claudeAgent"]').innerText(), /No active plan/);
    assert.match(await page.locator('#usagePlanTable tr[data-inst="codex"]').innerText(), /T3 turns only/);
    // Going from two plans to one works in either order, including older saved counts.
    for (const saved of [{qty:1},{qty:2,prevQty:1}]) {
      for (const dateFirst of [true,false]) {
        await set({usagePlans:{codex:{...saved,fee:200}}});
        await page.evaluate(d=>fixture.load(d),shared);
        if (saved.qty===1) await editPlan(paid,[['qty','2']]);
        const downgrade=[['since','2026-12-10'],['qty','1']];
        await editPlan(paid,dateFirst?downgrade:downgrade.reverse());
        assert.equal(await page.evaluate(()=>fixture.fees('2026-11')),400);
        assert.equal(await page.evaluate(()=>fixture.fees('2026-12')),200*(40/31));
        assert.equal(await page.evaluate(()=>fixture.fees('2027-01')),200);
      }
    }
    // Changing the quantity and date in either order keeps the same history.
    for (const [qty,next] of [[1,2],[2,3],[3,2]]) {
      for (const dateFirst of [true,false]) {
        await set({usagePlans:{codex:{qty,fee:100}}});
        await page.evaluate(d=>fixture.load(d),shared);
        const edits=[['since','2026-10-16'],['qty',String(next)]];
        await editPlan(paid,dateFirst?edits:edits.reverse());
        assert.equal(await page.evaluate(()=>fixture.fees('2026-09')),100*qty);
        assert.equal(await page.evaluate(()=>fixture.fees('2026-11')),100*next);
      }
    }
    // A date alone keeps the prior count already shown on an undated plan.
    for (const qty of [1,2]) {
      await set({usagePlans:{codex:{qty,fee:100}}});
      await page.evaluate(d=>fixture.load(d),shared);
      await editPlan(paid,[['since','2026-10-16']]);
      assert.equal(await page.evaluate(()=>fixture.fees('2026-09')),100*(qty-1));
      assert.equal(await page.evaluate(()=>fixture.fees('2026-11')),100*qty);
    }
    assert.match(await paid.innerText(),/was \(auto\)/);
    await editPlan(paid,[['prevQty','0']]);
    assert.doesNotMatch(await paid.innerText(),/was \(auto\)/);
    // Correcting an input before setting a date must not make the typo the old fee.
    await set({usagePlans:{codex:{qty:1,fee:100}}});
    await page.evaluate(d=>fixture.load(d),shared);
    await editPlan(paid,[['qty','22'],['qty','2'],['since','2026-10-16']]);
    assert.match(await paid.innerText(),/was \(auto\)/);
    assert.equal(await page.evaluate(()=>fixture.fees('2026-09')),100);
    assert.equal(await page.evaluate(()=>fixture.fees('2026-11')),200);
    // A second increase on the same date keeps the original plan count, even if later trimmed back.
    await set({usagePlans:{codex:{qty:1,fee:100}}});
    await page.evaluate(d=>fixture.load(d),shared);
    await editPlan(paid,[['qty','2'],['since','2026-10-16'],['qty','3']]);
    assert.equal(await page.evaluate(()=>fixture.fees('2026-09')),100);
    assert.equal(await page.evaluate(()=>fixture.fees('2026-11')),300);
    await editPlan(paid,[['qty','2']]);
    assert.equal(await page.evaluate(()=>fixture.fees('2026-09')),100);
    assert.equal(await page.evaluate(()=>fixture.fees('2026-11')),200);
    // A reduction followed by cancellation on that same date keeps the original count.
    await set({usagePlans:{codex:{qty:2,fee:100}}});
    await page.evaluate(d=>fixture.load(d),shared);
    await editPlan(paid,[['qty','1'],['since','2026-10-16'],['qty','0']]);
    assert.equal(await page.evaluate(()=>fixture.fees('2026-09')),200);
    assert.equal(await page.evaluate(()=>fixture.fees('2026-11')),0);
    // A previous count entered first must survive later changes to the current count.
    await set({usagePlans:{codex:{qty:1,fee:100}}});
    await page.evaluate(d=>fixture.load(d),shared);
    await editPlan(paid,[['prevQty','2'],['qty','0'],['since','2026-10-16']]);
    assert.equal(await page.evaluate(()=>fixture.fees('2026-09')),200);
    assert.equal(await page.evaluate(()=>fixture.fees('2026-11')),0);

    // A future cancellation has no effect on today's fee. Next is an optional override.
    await editPlan(paid,[['since','2026-11-16']]);
    assert.match(await bill(),/\$200 as of .*\$100 for/);
    await editPlan(paid,[['nextQty','0']]);
    assert.match(await bill(),/\$200 as of .*\$0 for/);
    await editPlan(paid,[['nextQty','']]);
    assert.match(await bill(),/\$200 as of .*\$100 for/);

    await set({usagePlans:{codex:{qty:1,prevQty:0,since:'2026-11-01',fee:20}}});
    const upcoming={...shared,range:{...shared.range,first:'2026-10-01'}};
    await page.evaluate(d=>fixture.load(d),upcoming);
    assert.match(await bill(),/\$0 as of .*\$20 for November/);
    assert.match(await page.locator('#usageRelSel option[value="plan"]').getAttribute('title'),/No subscription fees for this period/);
    const pace=await page.locator('#usageInsights').innerText();
    assert.match(pace,/On pace/);
    assert.doesNotMatch(pace,/Enter your subscriptions/);
    assert.match(await page.locator('#usagePlanTable tfoot').innerText(),/No subscription fees this month/);

    // OpenAI comparison keeps other forecasts fixed. Shared and API routes add no fee.
    const scenario={codex:{qty:1,fee:80,nextQty:0,nextFrom:'2026-10'},codex_lean:{qty:1,fee:0},codex_openai_api:{fee:500},antigravity:{qty:2,nextQty:1,nextFrom:'2026-10',fee:49.99}};
    await set({usagePlans:scenario});
    await page.evaluate(d=>fixture.load(d),shared);
    assert.match(await bill(),/With current OpenAI\s+\$129\.99/);
    assert.match(await bill(),/Without OpenAI\s+\$49\.99/);
    assert.match(await bill(),/today’s OpenAI count or zero/);
    assert.equal(await paid.locator('[data-f="since"]').inputValue(),'');
    await editPlan(paid,[['nextQty','1']]);
    assert.match(await bill(),/With current OpenAI\s+\$129\.99/);
    assert.match(await bill(),/Without OpenAI\s+\$49\.99/);
    await editPlan(paid,[['billing','api']]);
    assert.doesNotMatch(await bill(),/With current OpenAI/);
    // A scan can fall back to main-agent turns for a complete calendar week.
    const google=browserPayload();
    google.range={first:'2026-10-05',last:'2026-10-12'};
    google.generatedAt='2026-10-12T12:00:00.000Z';
    google.models[0].aa='gemini-4-hydrogen';
    google.models[0].lab='google';
    google.days[0].r[0][9]=10;
    const week=page.locator('#weekFit tbody tr:last-child');
    await page.evaluate(d=>fixture.load(d),google);
    assert.match(await week.innerText(),/≥/);
    assert.equal(await week.locator('.fits').count(),0);
    google.instances[0].requestUnit='calls';
    google.sources=[{id:'antigravity-db',...google.range}];
    await page.evaluate(d=>fixture.load(d),google);
    assert.equal(await week.locator('.fits').count(),1);
    // Complete rates show an overage. Don't hide a higher tier with a partial estimate.
    const limited=structuredClone(google);
    limited.models.push({...google.models[0],id:'limited',aa:'limited'});
    limited.days[0].r.push([1,0,-1,1,10,90,0,10,7,200]);
    await page.evaluate(d=>{
      const rates=window.PLAN_ALLOWANCES.allowances;
      rates['google_ai_pro_us::limited']=rates['google_ai_pro_us::gemini-4-hydrogen'];
      fixture.load(d);
      delete rates['google_ai_pro_us::limited'];
    },limited);
    assert.match(await week.innerText(),/AI Pro · [^\n]*%\s+[\d.]+% over\s+Ultra 5x ≥[\d.]+% · Incomplete/);
    assert.equal(await week.locator('.fits').count(),0);
    // Google may have a shorter history than the rest of the scan.
    for (const window of [{first:'2026-10-06'},{last:'2026-10-09'}]) {
      google.sources=[{id:'antigravity-db',...google.range,...window}];
      await page.evaluate(d=>fixture.load(d),google);
      assert.match(await week.innerText(),/≥/);
      assert.equal(await week.locator('.fits').count(),0);
    }
    // Incomplete scan files weaken the estimate even if its first and last dates span the week.
    google.sources=[{id:'antigravity-db',...google.range}];
    // A second connection with an incomplete turn absent from the request scan weakens its week unless paid per call.
    const secondary=structuredClone(google);
    secondary.instances.push({...google.instances[0],id:'ag2',billing:'unknown',requestUnit:'turns'});
    secondary.coverage=[{code:'incomplete_usage',source:'t3-turns',modelIdx:null,count:1}];
    secondary.turnDays=[{d:'2026-10-08',inst:1,lab:'google',family:null,cost:null,turns:1}];
    await page.evaluate(d=>fixture.load(d),secondary);
    const ag2=page.locator('#usagePlanTable tr[data-inst="ag2"]');
    assert.equal(await week.locator('.fits').count(),0);
    assert.match(await week.innerText(),/≥/);
    assert.match(await page.locator('#weekNote').innerText(),/1 T3 turn omitted/);
    await editPlan(ag2,[['billing','subscription']]);
    assert.equal(await week.locator('.fits').count(),0);
    assert.match(await week.innerText(),/≥/);
    assert.match(await page.locator('#weekNote').innerText(),/history is missing/);
    await editPlan(ag2,[['billing','api']]);
    assert.equal(await week.locator('.fits').count(),1);
    google.coverage=[{code:'unreadable_history',source:'antigravity-db',modelIdx:null,count:1}];
    google.turnDays=[{d:google.days[0].d,inst:0,lab:'google',family:google.models[0].aa,cost:200,turns:5}];
    await set({usagePlans:{antigravity:{qty:1,prevQty:0,since:'2026-10-16',fee:100}}});
    await page.evaluate(d=>fixture.load(d),google);
    assert.equal(await week.locator('.fits').count(),0);
    assert.match(await week.innerText(),/≥/);
    assert.match(await page.locator('#weekNote').innerText(),/history is missing/);
    const insight=()=>page.locator('#usageInsights').innerText();
    const total=()=>page.locator('#usagePlanTable tfoot tr:first-child').innerText();
    assert.doesNotMatch(await insight(),/covered \$10/);
    assert.doesNotMatch(await total(),/\$10\b/);
    const ag=page.locator('#usagePlanTable tr[data-inst="antigravity"]');
    await editPlan(ag,[['nextQty','0']]);
    assert.match(await bill(),/\$0 for November/);
    // Only the active days of October are covered, even when it becomes last month.
    google.days.push({d:'2026-10-16',r:[[0,0,-1,1,10,90,0,10,7,15]]});
    google.generatedAt='2026-10-22T12:00:00Z';
    google.range.first='2026-10-01';
    await page.evaluate(d=>fixture.load(d),google);
    assert.match(await insight(),/covered \$15/);
    assert.match(await ag.innerText(),/\$25\s+\$10 outside plan/);
    assert.match(await bill(),/\$0 for November/);
    google.generatedAt='2026-11-15T12:00:00Z';
    await page.evaluate(d=>fixture.load(d),google);
    assert.match(await total(),/\$15\b/);
    assert.match(await ag.innerText(),/\$25[\s\S]*\$10 outside plan/);
    assert.match(await bill(),/\$100 for December/);
    assert.equal(await ag.locator('[data-f="nextQty"]').inputValue(),'');
    // Uncovered activity stays visible without being billed to subscriptions or API.
    const ended=structuredClone(shared);
    ended.generatedAt='2026-10-18T12:00:00Z';
    ended.days.push({...ended.days[0],d:'2026-10-17'});
    await set({usagePlans:{codex:{qty:0,since:'2026-10-16',prevQty:1,fee:20}}});
    await page.evaluate(d=>fixture.load(d),ended);
    assert.match(await paid.innerText(),/\$20\s+\$10 outside plan/);
    assert.match(await page.locator('#usagePlanTable tr[data-inst="codex_lean"]').innerText(),/\$60\s+\$30 outside plan/);
    assert.match(await total(),/\$40\b/);
    assert.match(await page.locator('#usagePlanTable tfoot tr:last-child').innerText(),/paid ≈ \$120\b/);
    // A cached pre-comparison calculator cannot show results for the current upload.
    await page.evaluate(d=>{ delete window.PlanMath.weeklyPlanFit; fixture.load(d); },ended);
    assert.equal(await page.locator('#weekFit tr').count(),0);
    assert.match(await page.locator('#weekNote').innerText(),/Reload/);
    assert.equal(await page.locator('#weekLab:disabled,#weekSource:disabled').count(),2);
    await page.setViewportSize({width:390,height:844});
    await page.locator('#openSheet').click();
    await page.locator('#sidebar').evaluate(el=>el.scrollTop=el.scrollHeight);
    await page.waitForFunction(()=>document.querySelector('#sidebar').getBoundingClientRect().top<150);
    assert.ok(await page.locator('#sidebar').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert.deepEqual(errors,[]);
    console.log(browserType.name(),'effort chart and weekly plans passed');
  } finally { await browser.close(); }
}
(async()=>{for(const engine of [chromium,webkit])await check(engine)})().catch(e=>{console.error(e);process.exitCode=1});
