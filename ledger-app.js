const fmt = new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2});
const $ = id => document.getElementById(id);
const today = new Date().toISOString().slice(0,10);

const CONFIG = { EPS:1e-8, ALL_PAGE_SIZE:10, CHART:{w:720,h:200,pad:34,base:158,scale:120,labelY:188} };
const STORAGE_KEYS = { ENTRIES:'goldLedgerEntries', ALL_COLUMNS:'goldLedgerAllColumns', SCRATCHPAD:'goldLedgerScratchpad', UI_PREFS:'goldLedgerUiPrefs' };

let entries = JSON.parse(localStorage.getItem(STORAGE_KEYS.ENTRIES) || '[]');
if(!Array.isArray(entries)) entries = [];

let type='buy', editingId=null, showExcluded=false, fileHandle=null;
let allHighlightFilter='all', allPage=1, columnChooserOpen=false;
const ALL_COLUMN_PREF_KEY=STORAGE_KEYS.ALL_COLUMNS, SCRATCHPAD_KEY=STORAGE_KEYS.SCRATCHPAD;

const HIGHLIGHT_ORDER=['','yellow','green','blue','pink'];
const HIGHLIGHT_LABELS={'':'No highlight',yellow:'Yellow',green:'Green',blue:'Blue',pink:'Pink'};
const ALL_COLUMN_DEFS=[
  {key:'date',label:'Date'},{key:'type',label:'Type'},{key:'weight',label:'Weight'},
  {key:'costPerGram',label:'Cost / gram',className:'right'},{key:'application',label:'Application'},
  {key:'orderId',label:'Order ID'},{key:'account',label:'Account'},{key:'card',label:'Card'},
  {key:'amount',label:'Amount',className:'right'}
];

let chartPeriod='12', chartCustomFrom='', chartCustomTo='';
let allColumnVisibility=Object.fromEntries(ALL_COLUMN_DEFS.map(c=>[c.key,true]));
const activeEntries=()=>entries.filter(e=>!e.excluded);

if($('date')) $('date').value=today;
if($('month')) $('month').value=today.slice(0,7);

const n=v=>Number(v)||0;
const total=e=>e.grams*e.rate+e.charges;
const grams=v=>`${Number(v).toFixed(3).replace(/\.?0+$/,'')}g`;
const esc=s=>String(s||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const debounce=(fn,wait=150)=>{let t;return(...args)=>{clearTimeout(t);t=setTimeout(()=>fn(...args),wait)}};

function setUIState(patch={}, {renderNow=false,persist=true}={}){
  if('type' in patch) type=patch.type;
  if('editingId' in patch) editingId=patch.editingId;
  if('showExcluded' in patch) showExcluded=!!patch.showExcluded;
  if('allHighlightFilter' in patch) allHighlightFilter=patch.allHighlightFilter||'all';
  if('allPage' in patch) allPage=Math.max(1,Number(patch.allPage)||1);
  if('columnChooserOpen' in patch) columnChooserOpen=!!patch.columnChooserOpen;
  if('chartPeriod' in patch) chartPeriod=patch.chartPeriod||'12';
  if('chartCustomFrom' in patch) chartCustomFrom=patch.chartCustomFrom||'';
  if('chartCustomTo' in patch) chartCustomTo=patch.chartCustomTo||'';
  if(persist) saveUiPrefs();
  if(renderNow) render();
}
function saveUiPrefs(){
  localStorage.setItem(STORAGE_KEYS.UI_PREFS,JSON.stringify({
    showExcluded,
    allHighlightFilter,
    chartPeriod,
    chartCustomFrom,
    chartCustomTo,
    allPage,
    columnChooserOpen
  }));
}
function loadUiPrefs(){
  try{
    const p=JSON.parse(localStorage.getItem(STORAGE_KEYS.UI_PREFS)||'{}');
    setUIState({
      showExcluded:!!p.showExcluded,
      allHighlightFilter:p.allHighlightFilter||'all',
      chartPeriod:p.chartPeriod||'12',
      chartCustomFrom:p.chartCustomFrom||'',
      chartCustomTo:p.chartCustomTo||'',
      allPage:Number(p.allPage)||1,
      columnChooserOpen:!!p.columnChooserOpen
    },{persist:false});
  }catch{}
}
function normalizeEntry(raw){
  if(!raw||typeof raw!=='object') return null;
  const typeValue=raw.type==='sell'?'sell':'buy';
  const dateValue=String(raw.date||today).slice(0,10);
  return {
    id:Number(raw.id)||Date.now()+Math.floor(Math.random()*1000), type:typeValue,
    date:/^\d{4}-\d{2}-\d{2}$/.test(dateValue)?dateValue:today,
    grams:Math.max(0,n(raw.grams)), rate:Math.max(0,n(raw.rate)), charges:Math.max(0,n(raw.charges)),
    application:String(raw.application||''), orderId:String(raw.orderId||''), account:String(raw.account||''),
    card:String(raw.card||''), notes:String(raw.notes||''), excluded:!!raw.excluded,
    highlight:HIGHLIGHT_ORDER.includes(raw.highlight)?raw.highlight:''
  };
}
const normalizeEntries=list=>Array.isArray(list)?list.map(normalizeEntry).filter(e=>e&&e.grams>0):[];
entries=normalizeEntries(entries);

function migrateImportedData(parsed){
  if(Array.isArray(parsed)) return {version:1,entries:normalizeEntries(parsed),quickNotepad:''};
  if(parsed&&typeof parsed==='object'&&Array.isArray(parsed.entries)) return {version:Number(parsed.version)||2,entries:normalizeEntries(parsed.entries),quickNotepad:typeof parsed.quickNotepad==='string'?parsed.quickNotepad:''};
  throw new Error('Invalid file format');
}
const buildViewModel=sourceEntries=>{const sortedAsc=[...sourceEntries].sort((a,b)=>a.date.localeCompare(b.date)||a.id-b.id);return{sortedAsc,sortedDesc:[...sortedAsc].reverse()}};
const nextHighlight=current=>{const idx=HIGHLIGHT_ORDER.indexOf(current||'');return HIGHLIGHT_ORDER[((idx===-1?0:idx)+1)%HIGHLIGHT_ORDER.length]};

function saveScratchpad(showMessage=true){
  if(!$('scratchpadInput')) return;
  const value=$('scratchpadInput').value||'';
  localStorage.setItem(SCRATCHPAD_KEY,value);
  if(showMessage&&$('scratchpadStatus')) $('scratchpadStatus').textContent=`Saved at ${new Date().toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'})}`;
}
function loadScratchpad(){ if(!$('scratchpadInput')) return; $('scratchpadInput').value=localStorage.getItem(SCRATCHPAD_KEY)||''; if($('scratchpadStatus')) $('scratchpadStatus').textContent=''; }
const getScratchpadValue=()=>$('scratchpadInput')?($('scratchpadInput').value||''):(localStorage.getItem(SCRATCHPAD_KEY)||'');
const createBackupPayload=()=>({version:2,savedAt:new Date().toISOString(),entries,quickNotepad:getScratchpadValue()});
function applyImportedData(parsed){
  const payload=migrateImportedData(parsed);
  entries=payload.entries;
  if(typeof payload.quickNotepad==='string'){
    localStorage.setItem(SCRATCHPAD_KEY,payload.quickNotepad);
    if($('scratchpadInput')) $('scratchpadInput').value=payload.quickNotepad;
    if($('scratchpadStatus')) $('scratchpadStatus').textContent='Loaded from file';
  }
}

function loadAllColumnVisibility(){ try{const raw=localStorage.getItem(ALL_COLUMN_PREF_KEY);if(!raw)return;const parsed=JSON.parse(raw);if(!parsed||typeof parsed!=='object')return;ALL_COLUMN_DEFS.forEach(col=>{if(typeof parsed[col.key]==='boolean')allColumnVisibility[col.key]=parsed[col.key]})}catch{} }
const saveAllColumnVisibility=()=>localStorage.setItem(ALL_COLUMN_PREF_KEY,JSON.stringify(allColumnVisibility));
const getVisibleAllColumns=()=>ALL_COLUMN_DEFS.filter(col=>allColumnVisibility[col.key]!==false);
function renderAllHeader(){ if(!$('allHeaderRow')) return; $('allHeaderRow').innerHTML=`${getVisibleAllColumns().map(col=>`<th${col.className?` class="${col.className}"`:''}>${col.label}</th>`).join('')}<th></th>`; }
function renderAllColumnChooser(){
  if(!$('columnChooserMenu')) return;
  $('columnChooserMenu').innerHTML=ALL_COLUMN_DEFS.map(col=>`<label><input type="checkbox" data-col-key="${col.key}" ${allColumnVisibility[col.key]!==false?'checked':''}> ${col.label}</label>`).join('');
  $('columnChooserMenu').querySelectorAll('input[data-col-key]').forEach(input=>input.onchange=e=>{
    const key=e.target.dataset.colKey;if(!key)return;
    allColumnVisibility[key]=!!e.target.checked;
    if(getVisibleAllColumns().length===0){allColumnVisibility[key]=true;e.target.checked=true;}
    saveAllColumnVisibility();render();
  });
}

const monthToIndex=m=>{const [y,mm]=String(m||'').split('-').map(Number);if(!y||!mm)return NaN;return y*12+(mm-1)};
const indexToMonth=i=>`${Math.floor(i/12)}-${String((i%12)+1).padStart(2,'0')}`;
function getChartMonthRange(sourceEntries){
  const fallbackMonth=today.slice(0,7);
  const months=[...new Set(sourceEntries.map(e=>e.date.slice(0,7)).filter(Boolean))].sort();
  const latestMonth=months[months.length-1]||fallbackMonth;
  if(chartPeriod==='custom'){ let start=chartCustomFrom||months[0]||latestMonth; let end=chartCustomTo||latestMonth; if(start>end)[start,end]=[end,start]; return {start,end}; }
  const count=Number(chartPeriod)||6; const end=latestMonth; return {start:indexToMonth(monthToIndex(end)-(count-1)), end};
}
function toggleCustomChartRange(){
  if(!$('chartCustomRange')) return;
  const isCustom=chartPeriod==='custom';
  $('chartCustomRange').classList.toggle('is-hidden',!isCustom);
  if(!isCustom) return;
  if($('chartFrom')&&!$('chartFrom').value) $('chartFrom').value=chartCustomFrom;
  if($('chartTo')&&!$('chartTo').value) $('chartTo').value=chartCustomTo;
}

function analysis(sourceEntries=activeEntries()){
  const lots=[],shortLots=[],results={},EPS=CONFIG.EPS;
  [...sourceEntries].sort((a,b)=>a.date.localeCompare(b.date)||a.id-b.id).forEach(e=>{
    if(e.type==='buy'){
      let remaining=e.grams; const buyCost=total(e)/e.grams;
      while(remaining>EPS&&shortLots.length){
        const short=shortLots[0],matched=Math.min(remaining,short.grams);
        const r=results[short.id]||(results[short.id]={cost:0,profit:0,unmatched:0});
        r.cost+=matched*buyCost; r.profit+=matched*(short.rate-buyCost); r.unmatched=Math.max(0,(r.unmatched||0)-matched);
        short.grams-=matched; remaining-=matched; if(short.grams<=EPS) shortLots.shift();
      }
      if(remaining>EPS) lots.push({id:e.id,date:e.date,original:e.grams,grams:remaining,cost:buyCost});
    }else{
      let remaining=e.grams,cost=0,profit=0; const sellRate=total(e)/e.grams;
      for(const lot of lots){ if(remaining<=EPS) break; const used=Math.min(remaining,lot.grams); cost+=used*lot.cost; profit+=used*(sellRate-lot.cost); lot.grams-=used; remaining-=used; }
      remaining=Math.max(0,remaining); results[e.id]={cost,profit,unmatched:remaining}; if(remaining>EPS) shortLots.push({id:e.id,date:e.date,grams:remaining,rate:sellRate});
    }
  });
  const held=lots.reduce((s,l)=>s+l.grams,0)-shortLots.reduce((s,l)=>s+l.grams,0);
  const basis=lots.reduce((s,l)=>s+l.grams*l.cost,0);
  return {results,held,basis,lots};
}

function setType(t){ type=t; document.querySelectorAll('.tab').forEach(x=>x.classList.toggle('active',x.dataset.type===t)); $('saveBtn').textContent=t==='buy'?'Record purchase':'Record sale'; $('purchaseDetails').classList.toggle('hidden',t!=='buy'); }
function updateCostPerGramPreview(){ if(!$('costPerGramPreview')) return; const g=n($('grams')?.value), amt=n($('rate')?.value); $('costPerGramPreview').value=g>0?`${fmt.format(amt/g)}/g`:'—'; }

function renderCharts(a, sourceEntries){
  const monthLabel=m=>new Date(`${m}-02T00:00:00`).toLocaleDateString('en-IN',{month:'long',year:'numeric'});
  const {start,end}=getChartMonthRange(sourceEntries);
  const buys={}; sourceEntries.filter(e=>e.type==='buy').forEach(e=>{const m=e.date.slice(0,7);buys[m]=(buys[m]||0)+e.grams});
  const buyMonths=Object.keys(buys).sort().filter(m=>m>=start&&m<=end);
  const totalBoughtInRange=buyMonths.reduce((s,m)=>s+(buys[m]||0),0), avgBoughtPerMonth=buyMonths.length?(totalBoughtInRange/buyMonths.length):0;
  if($('inventoryAvgKpi')) $('inventoryAvgKpi').innerHTML=`Average gold purchased per month: <strong>${grams(avgBoughtPerMonth)}</strong>`;

  if(!buyMonths.length) $('inventoryChart').innerHTML='<div class="chart-empty">No purchases in the selected period.</div>';
  else{
    const {w,h,pad,base,scale}=CONFIG.CHART, step=(w-pad*2)/buyMonths.length, max=Math.max(...buyMonths.map(m=>buys[m]),1); // fix
    const grid=[.25,.5,.75].map(v=>`<line class="chart-grid" x1="${pad}" y1="${base-v*scale}" x2="${w-pad}" y2="${base-v*scale}"/>`).join('');
    const bars=buyMonths.map((m,i)=>{const v=buys[m],height=Math.max(3,v/max*scale),x=pad+i*step+step*.23,y=base-height;return `<rect class="chart-bar" x="${x}" y="${y}" width="${step*.54}" height="${height}" rx="5"><title>${monthLabel(m)}: ${grams(v)}</title></rect><text class="chart-value" x="${x+step*.27}" y="${y-6}" text-anchor="middle">${grams(v)}</text><text class="chart-label" x="${x+step*.27}" y="188" text-anchor="middle">${monthLabel(m)}</text>`}).join('');
    $('inventoryChart').innerHTML=`<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Monthly gold buying trend in grams">${grid}<line class="chart-axis" x1="${pad}" y1="${base}" x2="${w-pad}" y2="${base}"/>${bars}</svg>`;
  }

  const byMonth={}; sourceEntries.filter(e=>e.type==='sell').forEach(e=>{const m=e.date.slice(0,7);byMonth[m]=(byMonth[m]||0)+(a.results[e.id]?.profit||0)});
  const months=Object.keys(byMonth).sort().filter(m=>m>=start&&m<=end);
  const totalProfitInRange=months.reduce((s,m)=>s+(byMonth[m]||0),0), avgProfitPerMonth=months.length?(totalProfitInRange/months.length):0;
  if($('pnlAvgKpi')){$('pnlAvgKpi').innerHTML=`Average profit per month: <strong>${fmt.format(avgProfitPerMonth)}</strong>`;$('pnlAvgKpi').className='chart-kpi '+(avgProfitPerMonth>=0?'positive':'negative')}
  const avgProfitPerGram=avgBoughtPerMonth>1e-8?(avgProfitPerMonth/avgBoughtPerMonth):null;
  if($('profitPerGramKpi')){ if(avgProfitPerGram===null){$('profitPerGramKpi').innerHTML='Average profit per gram: <strong>—</strong>'; $('profitPerGramKpi').className='chart-kpi'} else {$('profitPerGramKpi').innerHTML=`Average profit per gram: <strong>${fmt.format(avgProfitPerGram)}/g</strong>`; $('profitPerGramKpi').className='chart-kpi '+(avgProfitPerGram>=0?'positive':'negative');} }

  if(!months.length) $('pnlChart').innerHTML='<div class="chart-empty">No sales in the selected period.</div>';
  else{
    const {w,h,pad,base,scale,labelY}=CONFIG.CHART, step=(w-pad*2)/months.length, max=Math.max(...months.map(m=>Math.abs(byMonth[m])),1); // fix
    const grid=[.25,.5,.75].map(v=>`<line class="chart-grid" x1="${pad}" y1="${base-v*scale}" x2="${w-pad}" y2="${base-v*scale}"/>`).join('');
    const bars=months.map((m,i)=>{const v=byMonth[m],hgt=Math.max(3,Math.abs(v)/max*scale),x=pad+i*step+step*.23,y=base-hgt;const color=v>=0?'#17845c':'#c53d3d',label=v>=0?`+${fmt.format(v)}`:`−${fmt.format(Math.abs(v))}`;return `<rect x="${x}" y="${y}" width="${step*.54}" height="${hgt}" rx="5" fill="${color}"><title>${monthLabel(m)}: ${label}</title></rect><text class="chart-value" x="${x+step*.27}" y="${y-6}" text-anchor="middle">${label}</text><text class="chart-label" x="${x+step*.27}" y="${labelY}" text-anchor="middle">${monthLabel(m)}</text>`}).join('');
    $('pnlChart').innerHTML=`<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Monthly realised profit and loss">${grid}<line class="chart-axis" x1="${pad}" y1="${base}" x2="${w-pad}" y2="${base}"/>${bars}</svg>`;
  }
}

function render(){
  if(!$('allRows')||!$('inventoryChart')||!$('pnlChart')) return;
  renderAllHeader();
  const considered=activeEntries(), a=analysis(considered), vm=buildViewModel(considered), sortedConsideredDesc=vm.sortedDesc;
  const sold=considered.filter(e=>e.type==='sell').reduce((s,e)=>s+(a.results[e.id]?.profit||0),0);
  $('goldHeld').textContent=grams(a.held); $('avgCost').textContent=fmt.format(a.held>0?a.basis/a.held:0); $('invested').textContent=fmt.format(a.basis); $('realized').textContent=fmt.format(sold); $('realized').className='number '+(sold>=0?'positive':'negative');

  const month=$('month').value, list=[...considered].filter(e=>e.date.startsWith(month)).sort((a,b)=>b.date.localeCompare(a.date)||b.id-a.id);
  const mpnl=list.filter(e=>e.type==='sell').reduce((s,e)=>s+(a.results[e.id]?.profit||0),0);
  $('monthPnlInline').textContent=fmt.format(mpnl); $('monthPnlInline').className='month-pnl-inline '+(mpnl>=0?'positive':'negative');

  function row(e,monthly){
    const r=a.results[e.id]||{profit:0,unmatched:0}, isExcluded=!!e.excluded, highlight=HIGHLIGHT_ORDER.includes(e.highlight)?e.highlight:'';
    const rowClass=`${isExcluded?'row-excluded':''} ${highlight?`row-highlight-${highlight}`:''}`.trim();
    const highlightLabel=HIGHLIGHT_LABELS[highlight]||HIGHLIGHT_LABELS[''], nextHighlightLabel=HIGHLIGHT_LABELS[nextHighlight(highlight)]||HIGHLIGHT_LABELS[''];
    const hideBtn=monthly?'':`<button class="exclude icon-btn" data-act="toggle-exclude" title="${isExcluded?'Unhide':'Hide'} transaction" aria-label="${isExcluded?'Unhide':'Hide'} transaction">${isExcluded?'↺':'🙈'}</button>`;
    if(monthly){
      const pnl=e.type==='sell'?`<td class="right ${r.profit>=0?'positive':'negative'}">${fmt.format(r.profit)}${r.unmatched?'<br><span class="small">partial cost</span>':''}</td>`:'<td class="right small">—</td>';
      return `<tr class="${rowClass}"><td>${e.date}</td><td><span class="badge ${e.type}">${e.type}</span>${isExcluded?'<span class="badge excluded">hidden</span>':''}</td><td>${grams(e.grams)}</td><td class="right">${fmt.format(e.rate)}</td><td class="right">${fmt.format(total(e))}</td>${pnl}<td class="right"><span class="actions" data-id="${e.id}"><button class="copy icon-btn" data-act="copy" title="Copy" aria-label="Copy transaction">⧉</button><button class="edit icon-btn" data-act="edit" title="Edit" aria-label="Edit transaction">✎</button><button class="danger icon-btn" data-act="remove" title="Delete" aria-label="Delete transaction">🗑</button></span></td></tr>`;
    }
    const allCells={date:`<td>${e.date}</td>`,type:`<td><span class="badge ${e.type}">${e.type}</span>${isExcluded?'<span class="badge excluded">hidden</span>':''}</td>`,weight:`<td>${grams(e.grams)}</td>`,costPerGram:`<td class="right">${fmt.format(e.rate)}</td>`,application:`<td>${esc(e.application)||'—'}</td>`,orderId:`<td>${esc(e.orderId)||'—'}</td>`,account:`<td>${esc(e.account)||'—'}</td>`,card:`<td>${esc(e.card)||'—'}</td>`,amount:`<td class="right">${fmt.format(total(e))}</td>`};
    const visibleCells=getVisibleAllColumns().map(col=>allCells[col.key]).join('');
    return `<tr class="${rowClass}">${visibleCells}<td class="right"><span class="actions" data-id="${e.id}"><button class="highlight icon-btn ${highlight?`is-${highlight}`:''}" data-act="cycle-highlight" title="Current highlight: ${highlightLabel}. Click to switch to ${nextHighlightLabel}." aria-label="Change highlight color">🎨</button>${hideBtn}<button class="copy icon-btn" data-act="copy" title="Copy" aria-label="Copy transaction">⧉</button><button class="edit icon-btn" data-act="edit" title="Edit" aria-label="Edit transaction">✎</button><button class="danger icon-btn" data-act="remove" title="Delete" aria-label="Delete transaction">🗑</button></span></td></tr>`;
  }

  $('monthlyRows').innerHTML=list.length?list.map(e=>row(e,true)).join(''):'<tr><td class="empty" colspan="7">Nothing recorded for this month.</td></tr>';
  const liveLots=a.lots.filter(l=>l.grams>1e-8);
  $('inventoryRows').innerHTML=liveLots.length?liveLots.map(l=>`<tr><td>${l.date}</td><td>${grams(l.original)}</td><td><strong>${grams(l.grams)}</strong></td><td class="right">${fmt.format(l.cost)}</td><td class="right">${fmt.format(l.grams*l.cost)}</td></tr>`).join(''):'<tr><td class="empty" colspan="5">No gold in inventory.</td></tr>';

  const allSourceBase=showExcluded?[...entries].sort((x,y)=>y.date.localeCompare(x.date)||y.id-x.id):sortedConsideredDesc;
  const allSource=allSourceBase.filter(e=>{const h=HIGHLIGHT_ORDER.includes(e.highlight)?e.highlight:''; if(allHighlightFilter==='all')return true; if(allHighlightFilter==='none') return h===''; return h===allHighlightFilter;});
  const allTotalPages=Math.max(1,Math.ceil(allSource.length/CONFIG.ALL_PAGE_SIZE)); if(allPage>allTotalPages)allPage=allTotalPages; if(allPage<1)allPage=1;
  const start=(allPage-1)*CONFIG.ALL_PAGE_SIZE, all=allSource.slice(start,start+CONFIG.ALL_PAGE_SIZE);

  $('allRows').innerHTML=all.length?all.map(e=>row(e,false)).join(''):`<tr><td class="empty" colspan="${getVisibleAllColumns().length+1}">No matching transactions for selected filters.</td></tr>`;
  if($('allPagination')&&$('allPrevPage')&&$('allNextPage')&&$('allPageInfo')){
    $('allPagination').hidden=allSource.length<=CONFIG.ALL_PAGE_SIZE; $('allPrevPage').disabled=allPage<=1; $('allNextPage').disabled=allPage>=allTotalPages; $('allPageInfo').textContent=allSource.length?`Page ${allPage} of ${allTotalPages}`:'Page 1 of 1';
  }

  renderCharts(a,considered);
  localStorage.setItem(STORAGE_KEYS.ENTRIES,JSON.stringify(entries));
}

function cancelEdit(){ setUIState({editingId:null},{persist:false}); $('entryForm').reset(); $('date').value=today; setType('buy'); updateCostPerGramPreview(); $('cancelEdit').hidden=true; }

window.copyEntry=id=>{const e=entries.find(x=>x.id===id);if(!e)return;editingId=null;setType(e.type);$('date').value=e.date;$('grams').value=e.grams;$('rate').value=e.grams*e.rate;$('application').value=e.application||'';$('orderId').value=e.orderId||'';$('account').value=e.account||'';$('card').value=e.card||'';$('notes').value=e.notes||'';updateCostPerGramPreview();$('saveBtn').textContent='Save copy';$('cancelEdit').hidden=false;document.querySelector('.grid').scrollIntoView({behavior:'smooth',block:'start'})};
window.editEntry=id=>{const e=entries.find(x=>x.id===id);if(!e)return;editingId=id;setType(e.type);$('date').value=e.date;$('grams').value=e.grams;$('rate').value=e.grams*e.rate;$('application').value=e.application||'';$('orderId').value=e.orderId||'';$('account').value=e.account||'';$('card').value=e.card||'';$('notes').value=e.notes||'';updateCostPerGramPreview();$('saveBtn').textContent='Save changes';$('cancelEdit').hidden=false;document.querySelector('.grid').scrollIntoView({behavior:'smooth',block:'start'})};
window.removeEntry=id=>{if(editingId===id)cancelEdit();entries=entries.filter(e=>e.id!==id);render()};
window.toggleExcludeEntry=id=>{entries=entries.map(e=>e.id===id?{...e,excluded:!e.excluded}:e);if(editingId===id&&entries.find(e=>e.id===id)?.excluded)cancelEdit();render()};
window.cycleHighlightEntry=id=>{entries=entries.map(e=>e.id===id?{...e,highlight:nextHighlight(e.highlight)}:e);render()};

$('entryForm').onsubmit=e=>{
  e.preventDefault();
  const existing=editingId?entries.find(x=>x.id===editingId):null, enteredGrams=n($('grams').value), enteredTotal=n($('rate').value);
  const entry={id:editingId||Date.now(),type,date:$('date').value,grams:enteredGrams,rate:enteredGrams>0?enteredTotal/enteredGrams:0,charges:0,application:type==='buy'?$('application').value:'',orderId:type==='buy'?$('orderId').value:'',account:type==='buy'?$('account').value:'',card:type==='buy'?$('card').value:'',notes:$('notes').value,excluded:existing?.excluded||false,highlight:existing?.highlight||''};
  if(editingId) entries=entries.map(x=>x.id===editingId?entry:x); else entries.push(entry);
  setUIState({allPage:1}); cancelEdit(); render();
};

const toCsv=rows=>rows.map(r=>r.map(v=>{const s=String(v??'');return /[",\n]/.test(s)?`"${s.replace(/"/g,'""')}"`:s}).join(',')).join('\n');
function download(name,type,content){const blob=new Blob([content],{type});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=name;a.click();URL.revokeObjectURL(url)}
$('exportExcelBtn').onclick=()=>{const list=activeEntries(),a=analysis(list),rows=[['Date','Type','Grams','Rate','Charges','Amount','Application','Order ID','Account','Card','Notes','Highlight','Profit/Loss']];[...list].sort((x,y)=>x.date.localeCompare(y.date)||x.id-y.id).forEach(e=>rows.push([e.date,e.type,e.grams,e.rate,e.charges,total(e),e.application||'',e.orderId||'',e.account||'',e.card||'',e.notes||'',HIGHLIGHT_LABELS[e.highlight||'']||'',e.type==='sell'?(a.results[e.id]?.profit||0):'']));download('gold-ledger.csv','text/csv;charset=utf-8',toCsv(rows));};
$('exportJpegBtn').onclick=async()=>{const target=document.querySelector('main');if(!target||!window.html2canvas)return;const canvas=await html2canvas(target,{backgroundColor:'#f8f7f3',scale:2,useCORS:true});const a=document.createElement('a');a.href=canvas.toDataURL('image/jpeg',0.95);a.download='gold-ledger.jpeg';a.click();};

async function openFromLocalFile(){ if(!window.showOpenFilePicker){alert('This browser does not support direct local file access.');return;} try{const [handle]=await window.showOpenFilePicker({multiple:false,types:[{description:'JSON Files',accept:{'application/json':['.json']}}]});const file=await handle.getFile();const parsed=JSON.parse(await file.text());applyImportedData(parsed);fileHandle=handle;setUIState({allPage:1});cancelEdit();render();}catch(err){if(err?.name!=='AbortError') alert('Could not open file.');}}
async function saveToLocalFile(){ if(!window.showSaveFilePicker){alert('This browser does not support direct local file access.');return;} try{if(!fileHandle){fileHandle=await window.showSaveFilePicker({suggestedName:'gold-ledger.json',types:[{description:'JSON Files',accept:{'application/json':['.json']}}]});}const writable=await fileHandle.createWritable();await writable.write(JSON.stringify(createBackupPayload(),null,2));await writable.close();}catch(err){if(err?.name!=='AbortError') alert('Could not save file.');}}

const debouncedCostPreview=debounce(updateCostPerGramPreview,100), debouncedScratchpadSave=debounce(()=>saveScratchpad(false),350);

// delegated action buttons (restored)
document.addEventListener('click',e=>{
  const btn=e.target.closest('[data-act]'); if(!btn) return;
  const wrap=btn.closest('.actions'); if(!wrap) return;
  const id=Number(wrap.dataset.id); if(!id) return;
  const act=btn.dataset.act;
  if(act==='copy') window.copyEntry(id);
  else if(act==='edit') window.editEntry(id);
  else if(act==='remove') window.removeEntry(id);
  else if(act==='toggle-exclude') window.toggleExcludeEntry(id);
  else if(act==='cycle-highlight') window.cycleHighlightEntry(id);
});

$('cancelEdit').onclick=cancelEdit;
$('month').onchange=render;
if($('grams')) $('grams').addEventListener('input',debouncedCostPreview);
if($('rate')) $('rate').addEventListener('input',debouncedCostPreview);
if($('showExcluded')){$('showExcluded').checked=false;$('showExcluded').onchange=e=>setUIState({showExcluded:e.target.checked,allPage:1},{renderNow:true});}
if($('highlightFilter')){$('highlightFilter').value='all';$('highlightFilter').onchange=e=>setUIState({allHighlightFilter:e.target.value||'all',allPage:1},{renderNow:true});}
if($('allPrevPage')) $('allPrevPage').onclick=()=>{ if(allPage>1) setUIState({allPage:allPage-1},{renderNow:true,persist:true}); };
if($('allNextPage')) $('allNextPage').onclick=()=> setUIState({allPage:allPage+1},{renderNow:true,persist:true});

document.querySelectorAll('.tab').forEach(x=>x.onclick=()=>setType(x.dataset.type));
document.querySelectorAll('.collapse-btn').forEach(button=>button.onclick=()=>{const panel=button.closest('.collapsible'),collapsed=panel.classList.toggle('is-collapsed');button.textContent=collapsed?'+':'−'});

if($('columnChooserBtn')&&$('columnChooserMenu')){
  const setColumnMenuOpen = (open)=>{
    const next=!!open;
    $('columnChooserMenu').hidden=!next;
    if(columnChooserOpen!==next) setUIState({columnChooserOpen:next},{renderNow:false,persist:true});
  };

  setColumnMenuOpen(columnChooserOpen);

  $('columnChooserBtn').onclick=e=>{
    e.stopPropagation();
    setColumnMenuOpen($('columnChooserMenu').hidden);
  };

  $('columnChooserMenu').onclick=e=>e.stopPropagation();

  document.addEventListener('click',()=>{
    if(!$('columnChooserMenu').hidden) setColumnMenuOpen(false);
  });
}

if($('chartPeriod')){
  const nowMonth=today.slice(0,7); if(!chartCustomTo) chartCustomTo=nowMonth; if(!chartCustomFrom) chartCustomFrom=indexToMonth(monthToIndex(nowMonth)-5);
  $('chartPeriod').value=chartPeriod; if($('chartFrom')) $('chartFrom').value=chartCustomFrom; if($('chartTo')) $('chartTo').value=chartCustomTo;
  $('chartPeriod').onchange=e=>{setUIState({chartPeriod:e.target.value});toggleCustomChartRange();render();};
  if($('chartFrom')) $('chartFrom').onchange=e=>setUIState({chartCustomFrom:e.target.value||chartCustomFrom},{renderNow:true});
  if($('chartTo')) $('chartTo').onchange=e=>setUIState({chartCustomTo:e.target.value||chartCustomTo},{renderNow:true});
  toggleCustomChartRange();
}

$('openFileBtn').onclick=openFromLocalFile;
$('saveFileBtn').onclick=saveToLocalFile;
if($('scratchpadSaveBtn')) $('scratchpadSaveBtn').onclick=()=>saveScratchpad(true);
if($('scratchpadClearBtn')) $('scratchpadClearBtn').onclick=()=>{if(!$('scratchpadInput'))return;$('scratchpadInput').value='';saveScratchpad(false);if($('scratchpadStatus')) $('scratchpadStatus').textContent='Cleared';};
if($('scratchpadInput')) $('scratchpadInput').addEventListener('keydown',e=>{if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='s'){e.preventDefault();saveScratchpad(true)}});
if($('scratchpadInput')) $('scratchpadInput').addEventListener('input',()=>debouncedScratchpadSave());

(function runSelfTests(){ console.assert(grams(5)==='5g','grams format failed'); console.assert(grams(5.5)==='5.5g','grams format failed'); console.assert(normalizeEntries([{type:'buy',date:'2025-01-01',grams:1,rate:100}]).length===1,'normalize failed'); })();

setType('buy');
loadUiPrefs();
loadAllColumnVisibility();
renderAllColumnChooser();
loadScratchpad();
if($('showExcluded')) $('showExcluded').checked=showExcluded;
if($('highlightFilter')) $('highlightFilter').value=allHighlightFilter;
updateCostPerGramPreview();
render();
