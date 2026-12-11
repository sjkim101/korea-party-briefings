'use strict';
const $ = selector => document.querySelector(selector);
const panel = $('#panel');
const isPublic = $('meta[name="briefing-mode"]')?.content === 'public';
const publicApi = isPublic ? $('meta[name="briefing-api"]')?.content || '' : '';
if(isPublic) {
  $('#refresh').title=publicApi?'누구나 7개 정당의 공식 게시판을 확인할 수 있습니다.':'마지막으로 공개된 자료를 다시 불러옵니다.';
  $('label[for="query"]').textContent='제목·발언자·정당 검색';
}
const ui = { tab: 'compare', selected: '', query: '', filter: '', limit: 36, feed: null, lastRender: '' };
const hiddenParties=new Set();
let tag = '', offline = false, flash = 0;

function el(type, cls, value) {
  const node = document.createElement(type);
  if (cls) node.className = cls;
  if (value !== undefined && value !== null) node.textContent = value;
  return node;
}
function link(value, href, cls) {
  const a = el('a', cls, value);
  a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer';
  return a;
}
function action(value, cls, fn) {
  const btn = el('button', cls, value);
  btn.type = 'button'; btn.addEventListener('click', fn);
  return btn;
}
function ktime(iso) {
  return iso ? new Intl.DateTimeFormat('ko-KR', {timeZone:'Asia/Seoul', month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(iso)) : '확인 대기';
}
function dayLabel(day) {return day.slice(5).replace('-', '. ') + '.';}
function issueCount(n) {return n + '개 정당';}
function header(title, meta) {
  const head = el('div','head'); head.append(el('h2','',title), el('p','meta',meta)); return head;
}
function notice(message, ms = 6000) {
  clearTimeout(flash); $('#message').textContent = message;
  flash = setTimeout(() => { if (!offline) $('#message').textContent = ''; }, ms);
}
function setTab(tab) {
  ui.tab = tab; ui.limit = 36;
  if(location.hash.slice(1).split('?')[0]!==tab) history.replaceState(null,'','#'+tab);
  if (tab !== 'compare') {ui.query=''; $('#query').value='';}
  paint(true); window.scrollTo(0,0);
}
function selectIssue(id) {
  history.replaceState(null,'','#compare');
  ui.selected=id; ui.query=''; $('#query').value=''; ui.tab='compare'; paint(true);
}
function search() {
  history.replaceState(null,'','#compare');
  ui.tab='compare'; ui.query=$('#query').value.trim();
  paint(true);
}
function matches(row, text) {
  const doc=[row.title,row.speaker,row.excerpt,row.kind,sources().get(row.party).name].filter(Boolean).join(' ').normalize('NFKC').toLowerCase();
  return text.normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean).every(t=>doc.includes(t));
}
function sources() {return new Map(ui.feed.sources.map(s=>[s.id,s]));}
function partyTag(s) {
  const tag=el('span','party-tag'); tag.style.setProperty('--accent',s.color);
  tag.append(el('span','dot'),document.createTextNode(s.name));return tag;
}
function article(row, withParty=false) {
  const body=el('article','post');
  const meta=el('div','byline');
  if (withParty) meta.append(partyTag(sources().get(row.party)));
  const date=el('time','',row.published_at?ktime(row.published_at):dayLabel(row.date));date.dateTime=row.published_at||row.date;date.title='공식 게시판 등록일 '+(row.published_at||row.date);
  meta.append(date);
  if(row.speaker) meta.append(el('span','',row.speaker));
  if(row.kind && row.kind!==row.speaker) meta.append(el('span','',row.kind));
  body.append(meta,link(row.title,row.url,'post-title'));
  if(row.excerpt) body.append(el('p','excerpt',row.excerpt));
  body.append(link('원문 보기 ↗',row.url,'post-link'));
  return body;
}
function partyColumn(s, entries) {
  const card=el('section','party-card');card.style.setProperty('--accent',s.color);
  const bar=el('div','card-h');
  bar.append(el('span','dot'),el('h3','',s.name),el('small','',entries.length+'건'));card.append(bar);
  entries.slice(0,1).forEach(row=>card.append(article(row)));
  if(entries.length>1) {
    const more=el('details','more');more.dataset.key='more-'+s.id;
    more.append(el('summary','', '다른 발표 '+(entries.length-1)+'건 보기'));
    entries.slice(1).forEach(row=>more.append(article(row)));card.append(more);
  }
  return card;
}
function empty(title, hint) {
  const box=el('div','empty');box.append(el('strong','',title),el('p','',hint));return box;
}
function compare() {
  const {items,issues, sources: directory}=ui.feed;
  const box=el('div','workbench');
  const rail=el('aside','rail');const title=el('h2','rail-title','함께 다룬 이슈');
  title.append(el('span','',issues.length));rail.append(title);
  const list=el('div','issue-list');list.id='issue-list';
  const chosen=issues.find(g=>g.id===ui.selected) || issues[0];
  if(chosen) ui.selected=chosen.id;
  for(const g of issues) {
    const b=action('','issue-btn',()=>selectIssue(g.id));
    b.dataset.key=g.id;b.setAttribute('aria-pressed',String(!ui.query && chosen.id===g.id));
    b.append(el('strong','',g.label),el('small','',issueCount(g.parties.length)+' · '+g.urls.length+'건 · '+dayLabel(g.latest)));
    list.append(b);
  }
  if(!issues.length)list.append(el('span','meta','두 정당 이상이 함께 다룬 이슈 묶음이 없습니다.'));
  rail.append(list);box.append(rail);
  const detail=el('section','detail');detail.setAttribute('aria-label','선택한 이슈의 정당별 발표');box.append(detail);
  const terms=ui.query;
  const urls=new Set(chosen?.urls || []);
  const rows=terms ? items.filter(row=>matches(row,terms)) : items.filter(row=>urls.has(row.url));
  const represented=new Set(rows.map(r=>r.party));
  const dates=rows.map(r=>r.date).sort();
  const period=dates.length ? dates[0]+(dates.at(-1)!==dates[0]?' ~ '+dates.at(-1):'') : '';
  detail.append(header(terms?'“'+terms+'” 검색 결과':(chosen?.label || '이슈별 비교'),
    [period,issueCount(represented.size),rows.length+'건'].filter(Boolean).join(' · ')));
  if(rows.length) {
    const options=el('details','compare-options');options.dataset.key='chosen-parties';
    options.append(el('summary','','비교할 정당 선택'));
    const controls=el('div','checklist');
    for(const s of directory.filter(s=>represented.has(s.id))){
      const label=el('label');const check=el('input');check.type='checkbox';check.checked=!hiddenParties.has(s.id);
      check.addEventListener('change',()=>{
        if(check.checked)hiddenParties.delete(s.id);else hiddenParties.add(s.id);
        const target=document.getElementById('column-'+s.id);if(target)target.hidden=!check.checked;
        const reading=document.getElementById('analysis-party-'+s.id);if(reading)reading.hidden=!check.checked;
        const help=document.getElementById('choose-party');if(help)help.hidden=[...represented].some(p=>!hiddenParties.has(p));
      });
      label.append(check,document.createTextNode(s.name));controls.append(label);
    }
    options.append(controls);detail.append(options);
    if(chosen && !terms)detail.append(issueReading.attach(chosen,rows,directory,hiddenParties));
    const helper=el('p','meta','표시할 정당을 하나 이상 선택하세요.');helper.id='choose-party';helper.hidden=[...represented].some(p=>!hiddenParties.has(p));detail.append(helper);
    const cards=el('div','cards');cards.id='comparison';
    for(const s of directory) if(represented.has(s.id)){
      const card=partyColumn(s,rows.filter(r=>r.party===s.id));card.id='column-'+s.id;card.hidden=hiddenParties.has(s.id);cards.append(card);
    }
    detail.append(cards);
    const missing=directory.filter(s=>!represented.has(s.id)).map(s=>s.name);
    if(missing.length) detail.append(el('p','subnote','이 묶음에서 관련 글을 찾지 못한 정당: '+missing.join(', ')));
  } else {
    const hint=terms ? (isPublic?'발표 제목에 쓰인 인물명·법안명이나 발언자로 다시 찾아보세요.':'제목이나 발췌문에 쓰인 인물명·법안명으로 다시 찾아보세요.') : '최근 발표는 최신 발표에서 확인할 수 있습니다.';
    const no=empty(terms?'일치하는 발표가 없습니다.':'아직 비교할 이슈가 없습니다.',hint);
    no.append(action('최신 발표 보기','text-button',()=>setTab('feed')));detail.append(no);
  }
  const method=el('details','method');method.dataset.key='method';
  const matching=isPublic
    ? '14일 안에 두 정당 이상이 다룬 발표를 인물·법안·사건 표현으로 묶습니다. 검색에서는 공개된 제목·발언자·정당을 찾습니다.'
    : '같은 인물·법안·사건 표현이 제목이나 발췌문에 나타난 발표 중, 14일 안에 두 정당 이상이 다룬 글을 자동으로 묶습니다. 검색은 저장된 제목·발언자·발췌문을 함께 찾습니다.';
  method.append(el('summary','','이슈를 묶는 기준'),el('p','',matching+' 묶이지 않은 글은 최신 발표에서 볼 수 있습니다.'));
  detail.append(method);return box;
}
function feedView() {
  const box=el('section');
  const rows=ui.feed.items.filter(r=>!ui.filter || r.party===ui.filter);
  box.append(header('최신 발표','공식 게시판 등록일 순으로 표시합니다. 같은 날짜의 글은 발표 시각 순서를 알 수 없는 경우가 있습니다.'));
  const filters=el('div','filters');const label=el('label','','정당');label.htmlFor='party-filter';
  const select=el('select');select.id='party-filter';
  for(const [id,name] of [['','전체 정당'],...ui.feed.sources.map(s=>[s.id,s.name])]) {
    const opt=el('option','',name);opt.value=id;select.append(opt);
  }
  select.value=ui.filter;
  select.addEventListener('change',()=>{ui.filter=select.value;ui.limit=36;paint(true);});
  filters.append(label,select,el('span','meta',rows.length+'건'));box.append(filters);
  const timeline=el('div','feed');
  for(const row of rows.slice(0,ui.limit)) {const slot=el('div','feed-entry');slot.append(article(row,true));timeline.append(slot);}
  if(!rows.length)timeline.append(empty('수집된 발표가 없습니다.','수집 현황에서 공식 게시판의 연결 상태를 확인하세요.'));
  box.append(timeline);
  if(ui.limit<rows.length)box.append(action('발표 더 보기 ('+(rows.length-ui.limit)+'건)','load',()=>{ui.limit+=36;paint(true);}));
  return box;
}
function sourceView() {
  const box=el('section');
  const description=publicApi?'누구나 업데이트를 누르면 7개 정당의 공식 게시판에서 새 글을 확인합니다. 1분 안에 다시 누르면 직전 결과를 함께 봅니다.':isPublic?'현재 저장된 공개본을 표시합니다.':'업데이트를 누르면 7개 중앙당 게시판을 확인합니다.';
  box.append(header('수집 현황',description+' 시각은 한국 시간입니다.'));
  const grid=el('div','source-list');
  for(const s of ui.feed.sources) {
    const block=el('article'); const h=el('h3');h.append(partyTag(s));block.append(h);
    const count=ui.feed.items.filter(r=>r.party===s.id).length;
    block.append(el('p',s.error?'status-bad':'',s.error?'목록 확인 실패 · 마지막 수집분 표시':s.success?'목록 확인 성공':'첫 확인 대기'));
    block.append(el('p','','마지막 성공 '+ktime(s.success)+' · 보관 '+count+'건'));
    if(s.error)block.append(el('p','','최근 시도 '+ktime(s.checked)));
    block.append(link('공식 게시판 ↗',s.url));grid.append(block);
  }
  const note=isPublic
    ? '공개 자료에는 발표 제목·발언자·원문 링크가 담깁니다.'+(ui.feed.publishedAt?' 최근 공개 '+ktime(ui.feed.publishedAt)+'.':'')
    : '첫 업데이트에서 최신 목록과 최근 7일의 이전 페이지를 확인합니다. 수집한 글은 최근 '+ui.feed.retentionDays+'일간 보관합니다. 본문 발췌는 목록보다 늦게 표시될 수 있습니다.';
  box.append(grid,el('p','subnote',note));
  return box;
}
function paint(force=false) {
  if(!ui.feed)return;
  document.querySelectorAll('nav button').forEach(b=>{
    const on=b.dataset.tab===ui.tab;b.classList.toggle('nav-on',on);on ? b.setAttribute('aria-current','page') : b.removeAttribute('aria-current');
  });
  const key=[ui.tab,ui.query,ui.filter,ui.selected,ui.limit,ui.tab==='org'?'directory':ui.feed.revision].join('|');
  if(!force && ui.lastRender===key)return;
  const open=force?[]:[...panel.querySelectorAll('details[open]')].map(e=>e.dataset.key);
  const focused=panel.contains(document.activeElement)?document.activeElement:null;
  const oldX=['issue-list','comparison'].map(id=>document.getElementById(id)?.scrollLeft || 0);
  const oldY=document.getElementById('issue-list')?.scrollTop || 0;
  const view=ui.tab==='org'?orgView():ui.tab==='sources'?sourceView():ui.tab==='feed'?feedView():compare();
  panel.replaceChildren(view);ui.lastRender=key;
  if(!force) panel.querySelectorAll('details').forEach(e=>{e.open=open.includes(e.dataset.key);});
  ['issue-list','comparison'].forEach((id,i)=>{const node=document.getElementById(id);if(node)node.scrollLeft=force&&i===1?0:oldX[i];});
  if(document.getElementById('issue-list'))document.getElementById('issue-list').scrollTop=oldY;
  if(focused && focused !== panel) {
    const equivalents=[...panel.querySelectorAll('button,a,select,summary')];
    const replacement=equivalents.find(x=>focused.dataset.key ? x.dataset.key===focused.dataset.key :
      focused.id ? x.id===focused.id : (x.href||x.textContent)===(focused.href||focused.textContent));
    if(replacement)replacement.focus({preventScroll:true});
  }
}
function showLastCheck() {
  const sources=ui.feed?.sources || [];
  const checked=sources.map(source=>source.checked).filter(Boolean).sort().at(-1);
  const failed=sources.filter(source=>source.error);
  $('#signal').className=!offline && checked && !failed.length ? 'ok':'';
  const label=$('#live-label');
  if(offline) {
    label.textContent='연결 끊김';
    label.title=checked ? '마지막 확인 '+ktime(checked):'';
    return;
  }
  label.textContent=checked ? '마지막 확인 '+ktime(checked):'아직 업데이트 전';
  label.title=failed.length ? '최근 확인 실패: '+failed.map(s=>s.name).join(', ') :
    '수집 현황에서 정당별 마지막 확인 시각을 볼 수 있습니다.';
}
async function loadFeed(url = isPublic ? './feed.json' : './api/feed') {
  const resp=await fetch(url,{
    headers:!isPublic && tag?{'If-None-Match':tag}:{}, cache:isPublic?'no-store':'no-cache', signal:AbortSignal.timeout(14000)
  });
  if(resp.status!==304) {
    if(!resp.ok)throw new Error();
    const previous=ui.feed;
    const next=await resp.json();
    if(!Array.isArray(next.items) || !Array.isArray(next.issues) || !next.sources?.length)throw new Error();
    ui.feed=next;
    tag=resp.headers.get('etag') || '';
    if(isPublic && previous && previous.publishedAt!==ui.feed.publishedAt){
      orgState.rows=null;
      orgState.failed=false;
    }
    if(isPublic)ui.lastRender='';
    paint();
  }
  offline=false;
  showLastCheck();
}
function updateResult() {
  const sources=ui.feed.sources;
  const passed=sources.filter(source=>source.success && !source.error);
  const failed=sources.filter(source=>source.error).map(source=>source.name);
  const message=passed.length+'곳 확인 완료';
  return failed.length ? message+' · 확인 실패: '+failed.join(', ') : message;
}
const waitForCheck = () => new Promise(resolve=>setTimeout(resolve,1800));
async function gateway(path,method='GET') {
  const response=await fetch(publicApi+path,{method,cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(12000)});
  if(!response.ok)throw new Error();
  return response.json();
}
async function publicRefresh() {
  let status=await gateway('/refresh','POST');
  const recent=!status.updating && status.retryAfter>0;
  const until=Date.now()+120000;
  while(status.updating) {
    $('#message').textContent='7개 정당의 공식 게시판을 확인하고 있습니다.';
    if(Date.now()>=until)throw new Error('아직 수집 결과를 받지 못했습니다. 잠시 뒤 다시 확인해 주세요.');
    await waitForCheck();
    status=await gateway('/status');
  }
  await loadFeed(publicApi+'/feed');
  if(status.lastError)throw new Error(status.lastError);
  const result=(recent?'1분 이내에 확인한 결과 · ':'')+updateResult();
  notice(result,12000);
}
async function openFeed(requestUpdate=false) {
  const button=$('#refresh');
  button.disabled=true;
  clearTimeout(flash);
  $('#message').textContent='';
  try {
    if(requestUpdate)button.textContent='업데이트 중…';
    if(publicApi) {
      if(requestUpdate)await publicRefresh();
      else {
        try {await loadFeed(publicApi+'/feed');}
        catch {
          await loadFeed();
          notice('수집기에 연결할 수 없어 저장된 공개본을 표시합니다.',12000);
        }
      }
      return;
    }
    if(requestUpdate && !isPublic) {
      const resp=await fetch('./api/check',{
        method:'POST', headers:{'X-Briefing-Action':'refresh'}, signal:AbortSignal.timeout(10000)
      });
      if(!resp.ok)throw new Error();
    }
    await loadFeed();
    const trackUpdate=requestUpdate || ui.feed.updating;
    if(!isPublic && ui.feed.updating) {
      button.textContent='업데이트 중…';
      $('#message').textContent='공식 게시판과 원문을 확인하고 있습니다.';
      do {await waitForCheck();await loadFeed();} while(ui.feed.updating);
    }
    if(trackUpdate)notice(isPublic?'저장된 공개본을 불러왔습니다.':updateResult());
  } catch(error) {
    if(!ui.feed && isPublic)try {await loadFeed();}catch {}
    offline=true;
    showLastCheck();
    const hint=isPublic?'새 자료를 확인하지 못했습니다. 잠시 뒤 업데이트를 눌러 주세요.':'수집기에 연결할 수 없습니다. Mac에서 ‘정당 논평 열기.command’를 실행한 뒤 업데이트를 눌러 주세요.';
    $('#message').textContent=(/^[가-힣]/.test(error?.message||'')?error.message:hint)+(ui.feed?' 마지막으로 불러온 자료를 표시합니다.':'');
  } finally {
    button.textContent=isPublic && !publicApi?'공개본 다시 읽기':'업데이트';
    button.disabled=false;
  }
}
document.querySelectorAll('nav button').forEach(b=>b.addEventListener('click',()=>setTab(b.dataset.tab)));
$('#search-form').addEventListener('submit',ev=>{ev.preventDefault();search();});
$('#query').addEventListener('input',()=>{if(ui.query && !$('#query').value)search();});
$('#refresh').addEventListener('click',()=>{
  if(!$('#refresh').disabled)openFeed(true);
});
function readHash(){
  const [tab,params]=location.hash.slice(1).split('?');
  if(tab==='org'){
    const p=new URLSearchParams(params);
    orgState.party=p.get('party')||'';
    orgState.region=provinces.includes(p.get('region'))?p.get('region'):'';
    orgState.text=p.get('q')||'';
  }
  if(['compare','feed','sources','org'].includes(tab))setTab(tab);
}
window.addEventListener('hashchange',readHash);readHash();
openFeed();
