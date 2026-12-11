'use strict';

// All editorial claims are tied to a particular source URL in the current issue.
const issueReading = (() => {
  const fields = [
    {key:'evaluation', title:'사건 평가', cueLabel:'평가 표현', question:'이 발표는 사건을 어떻게 규정하나요?'},
    {key:'basis', title:'제시한 근거', cueLabel:'이유·근거 표현', question:'어떤 사례·자료·규정을 들어 그 평가를 뒷받침하나요?'},
    {key:'value', title:'강조한 가치', cueLabel:'가치 관련 표현', question:'어떤 원칙이나 권리를 우선하며, 그렇게 읽은 이유는 무엇인가요?'}
  ];
  const selections = new Map();
  const activeFields = new Map();
  const panelChoices = new Map();
  const memory = new Map();
  let caseRequest;

  function loadCases() {
    if (!caseRequest) {
      caseRequest = fetch('./analysis_cases.json', {cache:'no-cache'})
        .then(response => {
          if (!response.ok) throw new Error('analysis cases');
          return response.json();
        })
        .then(data => {
          if (!Array.isArray(data.cases)) throw new Error('analysis cases');
          return data.cases;
        })
        .catch(error => { caseRequest = null; throw error; });
    }
    return caseRequest;
  }

  function noteKey(url, field) {
    return 'party-briefing.note.v1/' + field + '/' + url;
  }

  function readNote(key) {
    if (memory.has(key)) return memory.get(key);
    try { return localStorage.getItem(key) || ''; }
    catch { return ''; }
  }

  function saveNote(key, value) {
    memory.set(key, value);
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
      return true;
    } catch { return false; }
  }

  function addNote(host, row, field) {
    const key = noteKey(row.url, field.key);
    const note = el('details','analysis-note');
    note.dataset.key = 'note-'+field.key+'-'+row.url;
    const summary = el('summary','');
    const input = el('textarea','');
    input.value = readNote(key);
    input.rows = 3;
    input.setAttribute('aria-label', row.title+' · '+field.title+' 개인 메모');
    input.placeholder = field.question;
    const state = el('small','analysis-save','이 브라우저에만 저장됩니다.');
    state.setAttribute('role','status');
    function label() {summary.textContent=input.value?'내 메모 읽기·수정':'내 메모 쓰기';}
    label();
    input.addEventListener('input', () => {
      const saved = saveNote(key, input.value);
      state.textContent = saved ? '이 브라우저에 저장했습니다.' : '브라우저 저장소를 사용할 수 없어 이 탭을 열어 둔 동안만 보관합니다.';
      label();
    });
    note.append(summary,input,state);
    host.append(note);
  }

  function documentCell(source, rows, selected, review, onSelect) {
    const cell = el('div','analysis-document');
    const name = el('strong','analysis-party',source.name);
    name.style.setProperty('--accent',source.color);
    cell.append(name);
    if (rows.length > 1) {
      const select = el('select','');
      select.setAttribute('aria-label',source.name+' 분석할 발표');
      for (const row of rows) {
        const option = el('option','',row.date+' · '+row.title);
        option.value = row.url;
        select.append(option);
      }
      select.value = selected.url;
      select.addEventListener('change',()=>onSelect(select.value));
      cell.append(select);
    }
    const date = review?.statementDate && review.statementDate !== selected.date
      ? '발언 '+review.statementDate+' · 게시 '+selected.date : selected.date;
    cell.append(el('small','analysis-meta',[date,review?.byline || selected.speaker].filter(Boolean).join(' · ')),
      link(selected.title,selected.url,'analysis-source'));
    return cell;
  }

  function sourceCues(row) {
    const cues = Array.isArray(row.cues) ? row.cues : [];
    return fields.flatMap(field=>{
      const cue = cues.find(c=>c?.kind===field.key && typeof c.anchor==='string' && c.anchor.trim())
        || (row.reading?.kind===field.key && typeof row.reading.anchor==='string' && row.reading);
      return cue ? [cue] : [];
    });
  }

  function showCues(cell, row, field) {
    const cues = sourceCues(row);
    if (!cues.length) {
      cell.append(el('p','analysis-muted','이 발표는 아직 원문 대조 해설이 없습니다. 수집된 원문 단서도 없습니다.'));
      return;
    }
    const group = el('div','analysis-cue');
    group.append(el('strong','','원문에서 찾은 표현'));
    const list = el('dl','');
    for (const f of fields) {
      const cue = cues.find(c=>c.kind===f.key);
      const line = el('div',f.key===field.key?'cue-active':'');
      const detail = el('dd',cue?'':'analysis-muted');
      detail.append(cue?el('q','',cue.anchor):document.createTextNode('수집한 구절 없음'));
      line.append(el('dt','',f.cueLabel),detail);
      list.append(line);
    }
    group.append(list,el('small','analysis-meta','표현을 자동으로 찾았습니다. 글쓴이의 주장인지, 인용하거나 반박한 말인지는 원문에서 확인하세요.'));
    cell.append(group);
  }

  function interpretationCell(row, reading, field) {
    const cell = el('div','analysis-reading');
    if (reading) {
      const value = reading[field.key];
      cell.append(el('p',value?'':'analysis-muted',value || '이 분석에서는 해당 항목의 근거를 특정하지 못했습니다.'));
      if (reading.anchor) {
        const proof = el('details','analysis-proof');
        proof.dataset.key='anchor-'+row.url;
        proof.append(el('summary','','원문 표현 확인'),el('q','',reading.anchor));
        if(reading.locator) proof.append(el('small','analysis-meta',reading.locator));
        cell.append(proof);
      }
    } else {
      showCues(cell,row,field);
    }
    addNote(cell,row,field);
    return cell;
  }

  function attach(issue, rows, directory, hidden) {
    const section = el('section','analysis');
    section.setAttribute('aria-label','발표문 비교 분석');
    const intro = el('div','analysis-intro');
    const heading = el('h3','','발표문 비교 분석');
    const description = el('p','analysis-description','선정한 발표를 불러오고 있습니다.');
    const scope = el('p','analysis-scope');
    intro.append(heading,description,scope);
    const inner = el('details','analysis-detail');
    inner.dataset.key='analysis-'+issue.id;
    const toggle = el('summary','','정당별 평가·근거·가치 비교');
    toggle.addEventListener('click',()=>panelChoices.set(issue.id,!inner.open));
    const content = el('div','analysis-body');
    inner.append(toggle,content);
    section.append(intro,inner);
    let matches = [];
    let selectedField = activeFields.get(issue.id) || 'evaluation';

    function render() {
      const field = fields.find(f=>f.key===selectedField);
      const bar = el('div','analysis-fields');
      bar.setAttribute('role','group');
      bar.setAttribute('aria-label','비교할 항목');
      for (const f of fields) {
        const button = action(f.title,'',()=>{
          selectedField=f.key;
          activeFields.set(issue.id,f.key);
          render();
          content.querySelector('[aria-pressed="true"]').focus();
        });
        button.setAttribute('aria-pressed',String(f.key===selectedField));
        bar.append(button);
      }
      const items = el('div','analysis-rows');
      content.replaceChildren(bar,el('p','analysis-question',field.question),items);
      for (const source of directory) {
        const partyRows = rows.filter(r=>r.party===source.id);
        if (!partyRows.length) continue;
        const key = issue.id+'/'+source.id;
        const selected = partyRows.find(r=>r.url===selections.get(key))
          || partyRows.find(r=>matches.some(m=>m.party===source.id && m.url===r.url))
          || partyRows.find(r=>sourceCues(r).length)
          || partyRows[0];
        const review = matches.find(r=>r.url===selected.url && r.party===source.id);
        const entry = el('div','analysis-row');
        entry.id='analysis-party-'+source.id;
        entry.hidden=hidden.has(source.id);
        const choose = url=>{
          selections.set(key,url);
          render();
          document.getElementById('analysis-party-'+source.id)?.querySelector('select')?.focus();
        };
        entry.append(documentCell(source,partyRows,selected,review,choose),interpretationCell(selected,review,field));
        items.append(entry);
      }
    }

    function populate(cases, failed=false) {
      const corpus = new Map(rows.map(r=>[r.url,r]));
      const sameDocument = reading => {
        const source = corpus.get(reading.url);
        return source?.party===reading.party && (!reading.date || source.date===reading.date);
      };
      // An episode ID can change when the rolling feed gains a newer publication.
      // Require an actual source match even when the ID and label are identical.
      const candidates = cases.filter(c=>c.label===issue.label && Array.isArray(c.rows))
        .map(record=>({record, rows:record.rows.filter(sameDocument)}))
        .filter(candidate=>candidate.rows.length)
        .sort((a,b)=>b.rows.length-a.rows.length);
      const exact = candidates.find(candidate=>candidate.record.issueId===issue.id);
      const unique = candidates.length === 1 || candidates[0]?.rows.length>candidates[1]?.rows.length;
      const selected = exact || (unique && candidates[0]);
      const record = selected?.record;
      matches = selected?.rows || [];
      if (record && matches.length===record.rows.length) {
        description.textContent=record.summary;
        scope.textContent=record.scope || '선정한 발표 '+matches.length+'건을 원문과 대조했습니다.';
      } else if (matches.length) {
        description.textContent='이 묶음의 발표 '+matches.length+'건에 원문 대조 해설이 있습니다.';
        scope.textContent='선정 사례 중 현재 묶음에 포함된 발표의 해설을 표시합니다.';
      } else {
        const count = rows.filter(r=>sourceCues(r).length).length;
        description.textContent=failed?'저장된 해설을 불러오지 못했습니다.':'이 이슈는 아직 원문 대조 해설이 없습니다.';
        scope.textContent=count?'발표 '+count+'건에서 찾은 원문 표현을 항목별로 비교할 수 있습니다.':'발표를 골라 원문과 함께 평가·근거·가치를 기록할 수 있습니다.';
        if(count)inner.open=panelChoices.get(issue.id) ?? true;
      }
      render();
    }
    loadCases().then(cases=>populate(cases)).catch(()=>populate([],true));
    return section;
  }

  return {attach};
})();
