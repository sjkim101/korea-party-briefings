import { DurableObject } from 'cloudflare:workers';
import { boards, collectBoard } from './boards.js';
import { groupIssues } from './live-issues.js';
import { articleText } from './article-text.js';
import { extractCues } from './reading-cues.js';

const origin = 'https://sjkim101.github.io';
const baselineUrl = origin + '/korea-party-briefings/feed.json';
const cooldown = 60_000;
const oneDay = 86_400_000;
const initialState = {updating:false, startedAt:null, checkedAt:null, lastError:null};
const publicFields = ['party','title','url','date','speaker','kind','published_at'];
const boardHosts = new Map(boards.map(b => [b.id,new URL(b.url).hostname]));
const send = (body, status=200) => Response.json(body, {status, headers:{
  'Access-Control-Allow-Origin':origin, 'Vary':'Origin', 'Cache-Control':'no-store',
  'X-Content-Type-Options':'nosniff'
}});

function publicItem(row) {
  const item=Object.fromEntries(publicFields.filter(k=>typeof row[k]==='string' && row[k]).map(k=>[k,row[k]]));
  const hint=row.reading;
  if(hint && ['evaluation','basis','value'].includes(hint.kind) && typeof hint.anchor==='string'
    && hint.anchor.trim() && hint.anchor.length<=100) {
    item.reading={kind:hint.kind,anchor:hint.anchor.trim()};
  }
  if(Array.isArray(row.cues)) {
    const found=new Map();
    for(const cue of row.cues) {
      if(!cue || typeof cue.anchor!=='string' || cue.anchor.length>100 || found.has(cue.kind))continue;
      if(extractCues(cue.anchor).some(c=>c.kind===cue.kind && c.anchor===cue.anchor))
        found.set(cue.kind,{kind:cue.kind,anchor:cue.anchor});
    }
    if(found.size)item.cues=[...found.values()];
  }
  return item;
}
function sameArticle(a,b) {
  return a && b && ['url','party','title','date'].every(k=>a[k]===b[k]);
}
function available(row, cutoff) {
  if(!row?.title || !/^\d{4}-\d{2}-\d{2}$/.test(row.date) || row.date<cutoff)return false;
  try {
    const url = new URL(row.url);
    return url.protocol==='https:' && !url.username && !url.password && url.hostname===boardHosts.get(row.party);
  } catch { return false; }
}
function cutoffDate() {
  return new Date(Date.now()+9*3_600_000-29*oneDay).toISOString().slice(0,10);
}
function emptyFeed() {
  return {publishedAt:null,revision:null,updating:false,retentionDays:30,
    sources:boards.map(b=>({...b,checked:null,success:null,error:null})),items:[],issues:[]};
}
function stateView(state) {
  const remaining = state.checkedAt ? Math.ceil((Date.parse(state.checkedAt)+cooldown-Date.now())/1000) : 0;
  return {...state,retryAfter:state.updating ? 0 : Math.max(0,remaining)};
}
function diagnostic(reason) {
  return reason instanceof Error && reason.message.startsWith('공식') ? reason.message.slice(0,150)
    : '공식 게시판 요청에 실패했습니다.';
}

export class PartyFeed extends DurableObject {
  constructor(ctx, env) {
    super(ctx,env);
    this.storage=ctx.storage;
    this.sql=ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY, json TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS feed (seq INTEGER PRIMARY KEY, chunk TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS readings (url TEXT PRIMARY KEY, title TEXT, day TEXT, retry TEXT)');
  }
  state() {
    const [row]=this.sql.exec('SELECT json FROM state WHERE id=1').toArray();
    const state=row ? JSON.parse(row.json) : {...initialState};
    if(state.updating && Date.now()-Date.parse(state.startedAt)>5*60_000) {
      state.updating=false;
      state.lastError='이전 업데이트가 중단됐습니다. 다시 시도할 수 있습니다.';
      this.setState(state);
    }
    return state;
  }
  setState(state) {
    this.sql.exec('INSERT OR REPLACE INTO state(id,json) VALUES(1,?)', JSON.stringify(state));
  }
  saved() {
    if(this.savedValue===undefined) {
      const rows=this.sql.exec('SELECT chunk FROM feed ORDER BY seq').toArray();
      this.savedValue=rows.length ? JSON.parse(rows.map(r=>r.chunk).join('')) : null;
    }
    return this.savedValue;
  }
  commit(feed, state) {
    const json=JSON.stringify(feed);
    this.storage.transactionSync(()=>{
      this.sql.exec('DELETE FROM feed');
      let seq=0;
      for(let start=0;start<json.length;) {
        let end=Math.min(start+24_000,json.length);
        if(end<json.length && /[\uD800-\uDBFF]/.test(json[end-1]))end--;
        this.sql.exec('INSERT INTO feed(seq,chunk) VALUES(?,?)', seq++, json.slice(start,end));
        start=end;
      }
      this.setState(state);
    });
    this.savedValue=feed;
  }
  async baseline() {
    if(!this.seedPromise || Date.now()>=this.seedExpiry) {
      this.seedExpiry=Date.now()+cooldown;
      this.seedPromise=(async()=>{
        const res=await fetch(baselineUrl, {signal:AbortSignal.timeout(10000),headers:{Accept:'application/json'}});
        if(!res.ok)throw Error('저장된 공개본을 가져오지 못했습니다.');
        const seed=await res.json();
        if(!Array.isArray(seed.items)||!Array.isArray(seed.issues)||!Array.isArray(seed.sources))throw Error('저장된 공개본의 형식이 잘못되었습니다.');
        return seed;
      })().catch(err=>{ this.seedPromise=null; throw err; });
    }
    return this.seedPromise;
  }
  async fetch(request) {
    const {pathname}=new URL(request.url);
    const state=this.state();
    if(pathname==='/status')return send(stateView(state));
    if(pathname==='/feed') {
      const feed=this.saved() || await this.baseline();
      return send({...feed,updating:state.updating});
    }
    const view=stateView(state);
    if(view.updating || view.retryAfter) return send({...view,started:false},view.updating?202:200);
    const active={...state,startedAt:new Date().toISOString(),updating:true,lastError:null};
    // The persistent alarm belongs only to this click. It survives a closed browser.
    // Persist the alarm before the state so an interrupted request cannot strand a running flag.
    let started=false;
    await this.ctx.blockConcurrencyWhile(async()=>{
      const current=stateView(this.state());
      if(current.updating || current.retryAfter)return;
      await this.storage.setAlarm(Date.now()+100);
      this.setState(active);
      started=true;
    });
    const latest=stateView(this.state());
    return send({...latest,started},latest.updating?202:200);
  }
  async readArticles(entries, known, ranks, cutoff) {
    this.sql.exec('DELETE FROM readings WHERE day<?',cutoff);
    const now=new Date().toISOString();
    const attempts=new Map(this.sql.exec('SELECT * FROM readings').toArray().map(r=>[r.url,r]));
    const latest=[...ranks.keys()].map(url=>entries.get(url)).filter(Boolean);
    for(const row of latest) {
      if(row.excerpt)row.cues=extractCues(row.excerpt);
    }
    const perBoard=boards.flatMap(board=>latest.filter(row=>{
      if(row.party!==board.id || row.excerpt || row.cues?.length)return false;
      const prior=attempts.get(row.url);
      return !prior || prior.title!==row.title || prior.day!==row.date || prior.retry<=now;
    }).sort((a,b)=>Number(known.has(a.url))-Number(known.has(b.url)) || b.date.localeCompare(a.date)).slice(0,2));
    await Promise.all(perBoard.map(async row=>{
      const excerpt=await articleText(row);
      if(excerpt) {
        row.excerpt=excerpt;
        row.cues=extractCues(excerpt);
      }
      const retry=new Date(Date.now()+(excerpt?30*oneDay:oneDay)).toISOString();
      this.sql.exec('INSERT OR REPLACE INTO readings(url,title,day,retry) VALUES(?,?,?,?)',row.url,row.title,row.date,retry);
    }));
  }
  async alarm() {
    const state=this.state();
    if(!state.updating)return;
    try {
      const saved=this.saved();
      const seed=await this.baseline().catch(()=>null);
      const previous=saved || seed || emptyFeed();
      const cutoff=cutoffDate();
      const oldItems=[...(saved?.items||[]),...(seed?.items||[])].filter(r=>available(r,cutoff));
      const known=new Set(oldItems.map(r=>r.url));
      const results=await Promise.allSettled(boards.map(b=>collectBoard(b.id,known,cutoff)));
      const stamp=new Date().toISOString();
      const earlier=new Map(previous.sources.map(b=>[b.id,b]));
      const sources=boards.map((b,i)=>({
        ...b,checked:state.startedAt,
        success:results[i].status==='fulfilled' ? stamp : earlier.get(b.id)?.success || null,
        error:results[i].status==='rejected' ? diagnostic(results[i].reason) : null
      }));
      const entries=new Map();
      for(const row of oldItems){
        const saved=entries.get(row.url);
        if(!saved)entries.set(row.url,publicItem(row));
        else if(sameArticle(saved,row)) {
          const baseline=publicItem(row);
          if(!saved.reading && baseline.reading)saved.reading=baseline.reading;
          if(!saved.cues?.length && baseline.cues)saved.cues=baseline.cues;
        }
      }
      const ranks=new Map();
      results.forEach((result)=>{
        if(result.status!=='fulfilled')return;
        result.value.forEach((row,rank)=>{
          if(!available(row,cutoff))return;
          const old=entries.get(row.url);
          const next={...old,...row};
          if(!sameArticle(old,row)){delete next.reading;delete next.cues;}
          entries.set(row.url,next);
          ranks.set(row.url,rank);
        });
      });
      await this.readArticles(entries,known,ranks,cutoff);
      const rows=[...entries.values()].sort((a,b)=>b.date.localeCompare(a.date) ||
        (ranks.get(a.url)??10000)-(ranks.get(b.url)??10000));
      const issues=await groupIssues(rows,previous);
      const allFailed=sources.every(b=>b.error);
      const completed={...state,updating:false,checkedAt:stamp,lastError:allFailed?'모든 공식 게시판 요청에 실패했습니다.':null};
      if(this.state().startedAt!==state.startedAt)return;
      if(allFailed && !saved && !seed) { this.setState(completed); return; }
      this.commit({publishedAt:stamp,revision:stamp,updating:false,retentionDays:30,
        sources,items:rows.map(publicItem),issues},completed);
    } catch(error) {
      console.error('refresh failed', error?.name || 'Error', String(error?.message || '').slice(0,160));
      if(this.state().startedAt===state.startedAt) {
        this.setState({...state,updating:false,checkedAt:new Date().toISOString(),lastError:'새 결과를 저장하지 못했습니다. 기존 공개본을 유지합니다.'});
      }
    }
  }
}

export default {
  async fetch(request,env) {
    const {pathname,search}=new URL(request.url);
    const allowed=['/status','/feed','/refresh'].includes(pathname);
    if(!allowed || search)return send({error:'주소를 확인해 주세요.'},404);
    const site=request.headers.get('Origin');
    if(site && site!==origin)return send({error:'허용되지 않은 출처입니다.'},403);
    if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{
      'Access-Control-Allow-Origin':origin,'Vary':'Origin','Access-Control-Allow-Methods':'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers':'Content-Type, X-Briefing-Action','Access-Control-Max-Age':'600'
    }});
    if(request.method!==(pathname==='/refresh'?'POST':'GET'))return send({error:'지원하지 않는 요청 방식입니다.'},405);
    if(pathname==='/refresh') {
      if(!site)return send({error:'비교 화면의 업데이트 버튼을 이용해 주세요.'},403);
      if(request.body) {
        const reader=request.body.getReader();
        const chunk=await reader.read();
        if(!chunk.done){await reader.cancel();return send({error:'게시판 주소와 요청 본문을 받지 않습니다.'},400);}
      }
    }
    try {
      return await env.FEED.get(env.FEED.idFromName('public-feed')).fetch(request.url,{method:request.method});
    } catch {
      return send({error:'저장된 공개본에 연결하지 못했습니다.'},503);
    }
  }
};
