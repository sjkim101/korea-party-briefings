// Each request reads a fixed public bulletin. No URLs or selectors come from visitors.
const definitions = {
  minjoo: ['더불어민주당', 'https://theminjoo.kr/main/sub/news/list.php?brd=11', '#254cad'],
  ppp: ['국민의힘', 'https://www.peoplepowerparty.kr/news/comment/BBSDD0001', '#b83843'],
  rebuild: ['조국혁신당', 'https://rebuildingkoreaparty.kr/news/commentary-briefing', '#245991'],
  jinbo: ['진보당', 'https://www.jinboparty.com/pages/?p=15&b=B_1_2', '#963857'],
  reform: ['개혁신당', 'https://reformparty.kr/news/briefing', '#a2541f'],
  basic: ['기본소득당', 'https://www.basicincomeparty.kr/bikr/press', '#08786e'],
  social: ['사회민주당', 'https://www.samindang.kr/news/briefing', '#825b24'],
};

export const boards = Object.entries(definitions).map(([id, [name, url, color]]) => ({id, name, url, color}));

// Row selector, link selector/attribute, then the text selectors within each row.
const layouts = {
  minjoo: {row:'.board-item', link:'a[href*="view.php"]', title:'a[href*="view.php"]', date:'time', kind:'.category'},
  ppp: {row:'tr', link:'td.sbj a', title:'td.sbj a', date:'td.date', kind:'td.class'},
  jinbo: {row:'section.table', link:'.tb_title_area a', title:'.tb_title_area .title', date:'.wid_140'},
  reform: {row:'.news-list a.news-item', selfLink:'href', title:'.ni-title', date:'.ni-meta', kind:'.ni-badge'},
  basic: {row:'tr', link:'.bo_tit a', title:'.bo_tit a', date:'.td_datetime', kind:'.bo_cate_link'},
  social: {row:'.briefingList li[data-url]', selfLink:'data-url', title:'.title', date:'.date', kind:'.label', excerpt:'.content'},
};

const entities = {amp:'&', quot:'"', apos:"'", lt:'<', gt:'>', nbsp:' '};
function clean(value) {
  return String(value || '').replace(/&(amp|quot|apos|lt|gt|nbsp|#x[\da-f]+|#\d+);/gi, (raw,key) => {
    if (key[0] !== '#') return entities[key.toLowerCase()] || raw;
    const value = key[1].toLowerCase() === 'x' ? parseInt(key.slice(2),16) : Number(key.slice(1));
    return value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : raw;
  }).replace(/[\u200b\uFEFF]/g,'').replace(/\s+/g,' ').trim();
}

function day(value) {
  const m=String(value).match(/(?:^|\D)(\d{4}|\d{2})[.-](\d{1,2})[.-](\d{1,2})(?:\D|$)/);
  if (!m) return '';
  const stamp=[m[1].length===2 ? '20'+m[1] : m[1],m[2].padStart(2,'0'),m[3].padStart(2,'0')].join('-');
  const parsed=Date.parse(stamp+'T00:00:00Z');
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0,10)===stamp ? stamp : '';
}

function articleUrl(id, raw) {
  const board=definitions[id][1];
  if (id==='jinbo') {
    const m=raw.match(/^javascript:js_board_view\('(\d+)'\);?$/);
    return m ? board+'&m=read&bn='+m[1] : '';
  }
  let u;
  try { u=new URL(clean(raw),board); } catch { return ''; }
  if (u.origin!==new URL(board).origin) return '';
  switch (id) {
    case 'minjoo': {
      const post=u.searchParams.get('post');
      return /\/view\.php$/.test(u.pathname) && /^\d+$/.test(post||'')
        ? new URL('view.php?brd=11&post='+post,board).href : '';
    }
    case 'ppp': return /^\/news\/comment_view\/BBSDD0001\/\d+\/?$/.test(u.pathname) ? u.origin+u.pathname : '';
    case 'reform': return /^\/news\/briefing\/\d+(?:-[^/]*)?\/?$/.test(u.pathname) ? u.href : '';
    case 'basic': return /^\/bikr\/press\/\d+\/?$/.test(u.pathname) ? u.href : '';
    case 'social': return /^\/news\/briefing\/\d+\/?$/.test(u.pathname) ? u.href : '';
    default: return '';
  }
}

function extractByline(id, row) {
  let m;
  if (id==='minjoo' && (m=row.title.match(/^\[([^\]]*대변인)\]\s*(.+)$/u))) {
    row.speaker=m[1]; row.title=m[2];
  } else if (id==='ppp' && (m=row.title.match(/^(.*?)\s*\[국민의힘\s+([^\]]+?대변인)\s+논평\]\s*$/u))) {
    row.speaker=m[2]; row.title=m[1];
  } else if (id==='jinbo') {
    row.kind='논평';
    if ((m=row.title.match(/^\[([^\]]+?)\s+(서면브리핑|브리핑|논평|성명)\]\s*(.+)$/u))) {
      row.speaker=m[1]; row.kind=m[2]; row.title=m[3];
    }
  } else if (id==='reform' && (m=row.title.match(/^(.*?)\s*[ㅣ|｜]\s*([^ㅣ|｜]{2,32}(?:대변인|대표|위원장|의원))$/u))) {
    row.speaker=m[2]; row.title=m[1];
  } else if ((id==='basic'||id==='rebuild') && (m=row.title.match(/^\[([^\]]{1,48})\]\s*(.+)$/u))
             && /대변인|대표|위원장|위원회|의원|사무총장/.test(m[1])) {
    row.speaker=m[1]; row.title=m[2];
  }
}

function parseHtml(id, body) {
  const fields=layouts[id];
  const rows=[];
  const stack=[];
  const writer=new HTMLRewriter().on(fields.row,{
    element(element) {
      const row={href:fields.selfLink ? element.getAttribute(fields.selfLink) : ''};
      stack.push(row);
      element.onEndTag(()=>{stack.pop(); if(row.href && row.title)rows.push(row);});
    }
  });
  if (fields.link) writer.on(fields.row+' '+fields.link,{
    element(element) { const row=stack.at(-1); if(row)row.href=element.getAttribute('href'); }
  });
  for (const key of ['title','date','kind','excerpt']) {
    if (!fields[key]) continue;
    writer.on(fields.row+' '+fields[key],{text(chunk) {
      const row=stack.at(-1);
      if(row && (row[key] || '').length<3000) row[key]=(row[key]||'')+chunk.text;
    }});
  }
  return writer.transform(body).arrayBuffer().then(()=>{
    const items=[];
    for (const raw of rows) {
      const record={party:id,title:clean(raw.title),url:articleUrl(id,raw.href),date:day(raw.date)};
      if(!record.title || !record.url || !record.date) continue;
      if(raw.kind)record.kind=clean(raw.kind);
      if(raw.excerpt)record.excerpt=clean(raw.excerpt).slice(0,240);
      extractByline(id,record);
      items.push(record);
    }
    if(!items.length) throw Error('공식 목록의 제목·날짜·원문 링크를 확인하지 못했습니다.');
    return items;
  });
}

function parseRebuild(payload) {
  if(!payload.success || !Array.isArray(payload.list) || !payload.list.length) throw Error('공식 목록을 읽지 못했습니다.');
  return payload.list.map(r=>{
    if(!/^\d+$/.test(String(r.id)) || !r.title || !day(r.createdAt))throw Error('게시글 형식을 확인하지 못했습니다.');
    const row={party:'rebuild',title:clean(r.title),url:definitions.rebuild[1]+'/'+r.id,
      date:day(r.createdAt),kind:clean(r.categoryTitle)};
    if(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(r.createdAt))row.published_at=r.createdAt.replace(' ','T')+'+09:00';
    if(r.descriptionText)row.excerpt=clean(r.descriptionText.replace(/^\s*<[^>]{1,250}>\s*/, '')).slice(0,240);
    extractByline('rebuild',row);
    return row;
  });
}

function pageRequest(id,page) {
  const u=new URL(definitions[id][1]);
  if(id==='rebuild')return ['https://api.rebuildingkoreaparty.kr/api/board/list',{
    method:'POST',body:JSON.stringify({page,categoryId:7,recordSize:30,pageSize:5,order:'recent'}),
    headers:{'Content-Type':'application/json','Accept':'application/json'}
  }];
  if(page>1){
    if(id==='minjoo')u.searchParams.set('sno',(page-1)*20);
    else if(id==='jinbo'){u.pathname='/pages/index.php';u.searchParams.set('nPage',page);}
    else u.searchParams.set('page',page);
  }
  const headers={Accept:'text/html,application/xhtml+xml'};
  if(id==='basic') {
    headers.Accept='text/html, application/xhtml+xml, */*;q=0.8';
    headers['Accept-Language']='ko, en;q=0.5';
    headers['User-Agent']='KoreaPartyBriefings/1.0 (+https://github.com/sjkim101/korea-party-briefings)';
  }
  return [u.href,{method:'GET',headers}];
}

async function readPage(id,page) {
  let [url,options]=pageRequest(id,page);
  const domain=new URL(url).hostname.replace(/^(?:www\.|api\.)/,'');
  const timeout=AbortSignal.timeout(20000);
  const cookies=new Map();
  for(let hop=0;hop<=3;hop++){
    const headers=new Headers(options.headers);
    if(cookies.size)headers.set('Cookie',[...cookies].map(([k,v])=>k+'='+v).join('; '));
    const response=await fetch(url,{...options,headers,redirect:'manual',signal:timeout,cache:'no-store'});
    if([301,302,303,307,308].includes(response.status)){
      const location=response.headers.get('Location');
      const setCookies=response.headers.getSetCookie?.() || response.headers.getAll?.('Set-Cookie') || [];
      for(const line of setCookies){
        const m=/^([^\s;=]+)=([^;]*)/.exec(line);
        if(m)cookies.set(m[1],m[2]);
      }
      await response.body?.cancel();
      if(!location || options.method!=='GET')throw Error('공식 게시판 주소를 확인할 수 없습니다.');
      const next=new URL(location,url);
      if(next.protocol!=='https:' || !(next.hostname===domain || next.hostname.endsWith('.'+domain)))throw Error('공식 도메인 밖으로 이동했습니다.');
      url=next.href;
      continue;
    }
    if(!response.ok){await response.body?.cancel();throw Error('공식 게시판 HTTP '+response.status);}
    return id==='rebuild' ? parseRebuild(await response.json()) : parseHtml(id,response);
  }
  throw Error('공식 게시판이 리디렉션을 반복했습니다.');
}

export async function collectBoard(id, known, cutoff) {
  const items=new Map();
  for(let page=1;page<=3;page++){
    // Publish the fresh first page even when a later archive page is unavailable.
    let rows;
    try { rows=await readPage(id,page); }
    catch(error){if(page===1)throw error;break;}
    for(const r of rows){
      if(r.date>=cutoff && (id!=='basic' || ['논평','발언','성명','브리핑'].includes(r.kind)))items.set(r.url,r);
    }
    if(rows.some(r=>known.has(r.url)||r.date<cutoff))break;
  }
  return [...items.values()];
}
