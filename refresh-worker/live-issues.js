// Share the event patterns with the local and GitHub collectors (issues.py).
import rules from "../issue-rules.json";
import reviewed from "../analysis_cases.json";
const reviewedSources = new Map(reviewed.cases.flatMap(c =>
  c.rows.map(row => [row.url, {label:c.label, party:row.party, date:row.date}])));
const named = Object.entries(rules.named).map(([label, tests])=>[label,tests.map(s=>new RegExp(s))]);
const excluded = new Set([...rules.generic,...rules.qualifiers]);
const qualifiers = new Set(rules.qualifiers);
const particle = new RegExp(rules.particles), law = new RegExp('^(?:'+rules.law+')$'), event = new RegExp('^(?:'+rules.event+')$');
const meta = new RegExp(rules.meta,'g'), byline = new RegExp(rules.byline);
function clean(s){return (s||'').normalize('NFKC').replaceAll('\u200b','').replace(meta,' ').replace(byline,'');}
function specific(s){return s && s.length>=2 && s.length<=28 && !excluded.has(s) && !/^\d+$|(?:니다|하는|되는|적인|했던|대변인|습니다)$/.test(s);}
function stem(s){const shorter=s.replace(particle,'');return shorter.length>=2?shorter:s;}
function phrases(title){
  const labels=new Set();
  for(const [,name,years] of title.matchAll(/(?:故|고\s+)?([가-힣]{2,4})\s+(?:노동자\s+|열사\s+|의원\s+)?(\d{1,3})\s*주기/g))
    if(specific(name))labels.add(name+' '+years+'주기');
  for(const [,occasion] of title.matchAll(/([가-힣]{2,12})의\s*날/g))
    if(specific(occasion))labels.add(occasion+'의 날');
  for(const clause of title.split(/[,;:.!?…—|\[\]【】()]/)){
    const words=(clause.match(/[가-힣A-Za-z0-9]+/g)||[]).map(stem);
    words.forEach((word,i)=>{
      if(law.test(word)&&!excluded.has(word))labels.add(word);
      if(!event.test(word))return;
      if(specific(words[i-1]))labels.add(words[i-1]+' '+word);
      if(qualifiers.has(words[i-1])&&specific(words[i-2]))labels.add(words.slice(i-2,i+1).join(' '));
    });
  }
  return labels;
}
function windows(rows,days){
  const sorted=[...rows].sort((a,b)=>b.date.localeCompare(a.date)||b.url.localeCompare(a.url));
  const slices=[];let chunk=[],limit='';
  for(const row of sorted){
    if(!chunk.length||row.date<limit){
      chunk=[];slices.push(chunk);
      limit=new Date(Date.parse(row.date+'T00:00:00Z')-(days-1)*86400000).toISOString().slice(0,10);
    }
    chunk.push(row);
  }
  return slices;
}
async function topicId(key){
  const d=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key));
  return Array.from(new Uint8Array(d).slice(0,8),b=>b.toString(16).padStart(2,'0')).join('');
}
export async function groupIssues(items,previous={}){
  const candidates=new Map();
  function add(label,rank,item){
    let g=candidates.get(label);
    if(!g){g={label,rank,rows:new Map()};candidates.set(label,g);}
    g.rank=Math.min(g.rank,rank);g.rows.set(item.url,item);
  }
  const oldRows=new Map((previous.items||[]).map(i=>[i.url,i])), membership=new Map();
  for(const g of previous.issues||[])for(const u of g.urls)membership.set(u,g.label);
  for(const item of items){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(item.date))continue;
    const reviewedSource=reviewedSources.get(item.url);
    if(reviewedSource?.party===item.party && reviewedSource.date===item.date) {
      add(reviewedSource.label,-1,item);
      continue;
    }
    const title=clean(item.title), excerpt=clean(item.excerpt);
    let matches=named.filter(([,tests])=>tests.every(t=>t.test(title)));
    if(!matches.length)matches=named.filter(([label,tests])=>tests.every(t=>t.test(excerpt))&&
      (label!=='12·3 비상계엄 2주년'||/(?:2\s*주년|2\s*년)[을를]?\s*맞/.test(excerpt)));
    if(matches.length>1)continue;
    if(matches.length)add(matches[0][0],0,item);
    else {
      const old=oldRows.get(item.url), prevLabel=membership.get(item.url);
      if(prevLabel&&old?.title===item.title&&old?.date===item.date&&old?.party===item.party)add(prevLabel,1,item);
    }
    for(const label of phrases(title))add(label,2,item);
  }
  const ranked=[...candidates.values()].sort((a,b)=>a.rank-b.rank||b.label.split(' ').length-a.label.split(' ').length||b.rows.size-a.rows.size||a.label.localeCompare(b.label));
  const used=new Set(), result=[];
  for(const {label,rows} of ranked){
    const days=label==='북한 미사일 발사'?1:14;
    for(const [i,slice] of windows(rows.values(),days).entries()){
      const subset=slice.filter(r=>!used.has(r.url)), parties=[...new Set(subset.map(r=>r.party))].sort();
      if(parties.length<2)continue;
      const urls=subset.map(r=>r.url), latest=subset[0].date;
      for(const u of urls)used.add(u);
      result.push({id:await topicId(i||days===1?label+'/'+latest:label),label,urls,parties,latest});
    }
  }
  return result.sort((a,b)=>b.latest.localeCompare(a.latest)||b.parties.length-a.parties.length||b.urls.length-a.urls.length||a.label.localeCompare(b.label));
}
