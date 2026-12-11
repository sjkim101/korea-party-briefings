'use strict';
const orgState = { rows:null, party:'', region:'', text:'', failed:false, pending:false };
const provinces = ['서울','부산','대구','인천','광주','대전','울산','세종','경기','강원','충북','충남','전북','전남','경북','경남','제주'];
async function readDirectory() {
  if(orgState.pending) return;
  orgState.pending=true;
  try {
    const response=await fetch(isPublic ? './organizations.json':'./api/organizations');
    if(!response.ok)throw new Error();
    const result=await response.json();
    if(!result.length)throw new Error();
    orgState.rows=result;orgState.failed=false;
  }catch{orgState.failed=true;}
  finally{orgState.pending=false;if(ui.tab==='org')paint(true);}
}
function orgSelect(id,label,options,value,onChange) {
  const wrap=el('label','org-field',label);wrap.htmlFor=id;
  const sel=el('select');sel.id=id;
  for(const [k,v] of options){const opt=el('option','',v);opt.value=k;sel.append(opt);}
  sel.value=value;sel.addEventListener('change',()=>{onChange(sel.value);updateDirectory();});wrap.append(sel);return wrap;
}
function orgView() {
  const box=el('section');
  box.append(header('정당 조직','7개 정당이 공개한 중앙당, 시·도당, 지역위원회·당원협의회의 홈페이지와 공식 자료를 연결합니다.'));
  if(!orgState.rows) {
    if(orgState.failed)box.append(action('조직 목록 다시 불러오기','refresh-org',readDirectory));
    else {box.append(el('p','meta','공식 연결 목록을 여는 중입니다.'));readDirectory();}
    return box;
  }
  const bars=el('div','org-filters');
  bars.append(orgSelect('org-party','정당',[['','전체 정당'],...ui.feed.sources.map(s=>[s.id,s.name])],orgState.party,k=>orgState.party=k));
  bars.append(orgSelect('org-region','시·도',[['','전국'],...provinces.map(p=>[p,p])],orgState.region,k=>orgState.region=k));
  const search=el('label','org-field','지역·조직명');
  const input=el('input');input.type='search';input.id='org-query';input.placeholder='예: 부천, 종로, 해운대';input.value=orgState.text;
  input.addEventListener('input',()=>{orgState.text=input.value;updateDirectory();});search.append(input);bars.append(search);box.append(bars);
  const results=el('div');results.id='org-results';results.append(orgResults());box.append(results);
  const tail=el('p','subnote','조직 링크 확인일 2026. 12. 11. · ');
  tail.append(link('전체 등록 정당 명부 (중앙선거관리위원회)','https://www.nec.go.kr/site/nec/ex/bbs/List.do?cbIdx=1239'));box.append(tail);
  return box;
}
function updateDirectory(){
  const args=new URLSearchParams();
  if(orgState.party)args.set('party',orgState.party);
  if(orgState.region)args.set('region',orgState.region);
  if(orgState.text.trim())args.set('q',orgState.text.trim());
  history.replaceState(null,'','#org'+(args.size?'?'+args.toString():''));
  const results=$('#org-results');if(results)results.replaceChildren(orgResults());
}
function orgLevel(label, entries, expand, fallback) {
  const box=el('div','org-level');box.append(el('h4','',label));
  if(!entries.length){box.append(el('p','meta',fallback));return box;}
  function row(d) {
    const a=link(d.name,d.url,'org-link');
    a.append(el('small','',d.type+' ↗'));return a;
  }
  const first=expand?8:3;entries.slice(0,first).forEach(d=>box.append(row(d)));
  if(entries.length>first){
    const more=el('details','org-more');more.append(el('summary','', '링크 '+(entries.length-first)+'개 더 보기'));
    more.addEventListener('toggle',()=>{if(more.open&&more.childElementCount===1)entries.slice(first).forEach(d=>more.append(row(d)));});
    box.append(more);
  }
  return box;
}
function orgResults() {
  const out=el('div','org-results');const terms=orgState.text.trim().split(/\s+/).filter(Boolean);
  for(const s of ui.feed.sources) {
    if(orgState.party && orgState.party!==s.id)continue;
    const rows=orgState.rows.filter(e=>e.party===s.id);
    const actual=rows.filter(e=> (!orgState.region || !e.region || e.region===orgState.region) &&
      terms.every(t=>(e.name+' '+e.region+' '+s.name).includes(t)));
    if(!actual.length && terms.length)continue;
    if(terms.length){
      const parents=new Set(actual.filter(d=>d.level==='local'&&d.region).map(d=>d.region));
      const present=new Set(actual);
      for(const row of rows)if(row.level==='regional'&&parents.has(row.region)&&!present.has(row))actual.push(row);
    }
    const block=el('section','org-party');
    const head=el('div','org-party-head');const h=el('h3');h.append(partyTag(s));head.append(h);
    const center=rows.find(d=>d.level==='central'&&d.type==='홈페이지')||rows.find(d=>d.level==='central');
    if(center) head.append(link('중앙당 홈페이지 ↗',center.url));block.append(head);
    const levels=el('div','org-levels');
    for(const [key,label] of [['regional','시·도당'],['local','지역위원회·당원협의회']]){
      const matching=actual.filter(d=>d.level===key && (!orgState.region || !!d.region));
      const entries=[...new Map(matching.map(d=>[d.name+'|'+d.type+'|'+d.url,d])).values()];
      levels.append(orgLevel(label,entries,!!orgState.region || !!terms.length,'이 조건에서 확인한 개별 링크가 없습니다.'));
    }
    block.append(levels);
    // A national directory remains useful when the party publishes a shared list.
    const national=rows.filter(d=>!d.region && d!==center && (d.level==='central' || orgState.region));
    if(national.length) {
      const fallback=el('div','org-fallback');
      national.forEach(d=>fallback.append(link(d.name+' ↗',d.url)));block.append(fallback);
    }
    out.append(block);
  }
  if(!out.childElementCount)out.append(empty('일치하는 조직 링크가 없습니다.','지역명을 줄여 검색하거나 시·도당 공식 명부를 확인하세요.'));
  return out;
}
