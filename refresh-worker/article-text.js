// These are article routes emitted by the official board collectors.
const articles = {
  minjoo: {
    url: /^https:\/\/theminjoo\.kr\/main\/sub\/news\/view\.php\?brd=11&post=\d+$/u,
    body: '.board-view__contents',
  },
  ppp: {
    url: /^https:\/\/www\.peoplepowerparty\.kr\/news\/comment_view\/BBSDD0001\/\d+\/?$/u,
    body: '.tbl-view dd.conts',
  },
  jinbo: {
    url: /^https:\/\/www\.jinboparty\.com\/pages\/\?p=15&b=B_1_2&m=read&bn=\d+$/u,
    body: '.content_box',
  },
  reform: {
    url: /^https:\/\/reformparty\.kr\/news\/briefing\/\d+(?:-[\p{L}\p{N}%_-]+)?\/?$/u,
    body: 'article .a-body',
  },
  basic: {
    url: /^https:\/\/www\.basicincomeparty\.kr\/bikr\/press\/\d+\/?$/u,
    body: '#bo_v_con',
  },
};

const limit = 2400;
const entities = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };

function normalize(text) {
  return text.replace(/&(amp|quot|apos|lt|gt|nbsp|#\d+|#x[\da-f]+);/gi, (raw, key) => {
    if (key[0] !== '#') return entities[key.toLowerCase()];
    const hex = key[1].toLowerCase() === 'x';
    const point = Number.parseInt(key.slice(hex ? 2 : 1), hex ? 16 : 10);
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff)
      ? String.fromCodePoint(point) : raw;
  }).replace(/[\u200b\ufeff]/g, '').split('\n')
    .map(line => line.replace(/\s+/gu, ' ').trim()).filter(Boolean).join('\n').trim();
}

async function readBody(response, selector) {
  let text = '';
  let hidden = 0;
  function boundary() {
    if (!hidden && text.length < limit && text && !text.endsWith('\n')) text += '\n';
  }
  const parser = new HTMLRewriter().on(selector, {
    text(chunk) {
      if (hidden || text.length >= limit) return;
      text += chunk.text.replace(/\s+/gu, ' ').slice(0, limit - text.length);
    },
  });
  for (const tag of ['script', 'style', 'noscript', 'template']) {
    parser.on(selector + ' ' + tag, { element(el) {
      hidden++;
      el.onEndTag(() => { hidden--; });
    } });
  }
  for (const tag of ['p', 'div', 'li']) {
    parser.on(selector + ' ' + tag, { element(el) {
      boundary();
      el.onEndTag(boundary);
    } });
  }
  parser.on(selector + ' br', { element: boundary });

  const reader = parser.transform(response).body.getReader();
  try {
    while (text.length < limit) {
      if ((await reader.read()).done) break;
    }
  } finally {
    await reader.cancel();
  }
  return normalize(text);
}

export async function articleText(row) {
  if (row?.party === 'rebuild' || row?.party === 'social') {
    return typeof row.excerpt === 'string' ? row.excerpt.slice(0, limit) : '';
  }
  const spec = Object.hasOwn(articles, row?.party) ? articles[row.party] : null;
  if (!spec || typeof row.url !== 'string' || !spec.url.test(row.url)) return '';
  try {
    const response = await fetch(row.url, {
      headers: {Accept: 'text/html'},
      redirect: 'manual',
      signal: AbortSignal.timeout(5500),
    });
    if (!response.ok || response.redirected || !response.body) {
      await response.body?.cancel();
      return '';
    }
    return await readBody(response, spec.body);
  } catch {
    return '';
  }
}
