// Keep the small verbatim window, including any internal punctuation and spaces.
import patterns from './reading-patterns.json' with {type:'json'};

const kinds = Object.entries(patterns).map(([kind, pattern])=>[kind,new RegExp(pattern,'u')]);
const sentenceEnd = /[.!?…。！？]["'”’」』)\]]*$/u;

export function extractCues(text) {
  if(typeof text !== 'string' || !text.trim())return [];
  const body=text.slice(0,16000);
  const found=new Map();
  let words=[];

  function readSentence() {
    if(words.length<3)return;
    const offset=words[0].index;
    const sentence=body.slice(offset,words.at(-1).index+words.at(-1)[0].length);
    for(const [kind,pattern] of kinds) {
      if(found.has(kind))continue;
      const match=pattern.exec(sentence);
      if(!match)continue;
      const start=offset+match.index;
      const end=start+match[0].length;
      const first=words.findIndex(word=>word.index+word[0].length>start);
      const last=words.findIndex(word=>word.index+word[0].length>=end);
      if(last-first>=6)continue;
      const length=Math.min(6,words.length);
      const left=Math.min(words.length-length,Math.max(0,first-2,last-length+1));
      const right=words[left+length-1];
      const anchor=body.slice(words[left].index,right.index+right[0].length);
      if(anchor.length<=100 && !/[<>]|https?:\/\//iu.test(anchor))found.set(kind,anchor);
    }
  }
  for(const word of body.matchAll(/\S+/gu)) {
    const previous=words.at(-1);
    if(previous && (sentenceEnd.test(previous[0]) ||
        /[\r\n]/u.test(body.slice(previous.index+previous[0].length,word.index)))) {
      readSentence();
      if(found.size===kinds.length)break;
      words=[];
    }
    words.push(word);
  }
  readSentence();
  return kinds.filter(([kind])=>found.has(kind)).map(([kind])=>({kind,anchor:found.get(kind)}));
}
