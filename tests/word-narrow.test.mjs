// AUDIT-001: an edit of more distant places changes only them; what the editor writes stays editable when read again.
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {EditorState,TextSelection} from 'prosemirror-state';
import {hunks} from '../src/word-diff.ts';
import {paperEdit,readPaper,readRules} from '../src/word-paper.ts';
import {encodeGroup} from '../src/word-structure.ts';
import {setThesis} from '../src/word-headings.ts';
import {setPaper,wordSchema as S} from '../src/word-syntax.ts';
import {listTransaction,setImportedLists,toggleList} from '../src/word-lists.ts';
import {reviewAt} from '../src/word-review-edit.ts';

const paper=run=>()=>{setThesis(true);setPaper(true);setImportedLists(true);try{return run();}finally{setThesis(false);setPaper(false);setImportedLists(false);}};
const HEAD='\\documentclass[FM,BP]{tulthesis}\n\\begin{document}\n', TAIL='\n\\end{document}\n';
const texts=p=>p.runs.filter(r=>r.model);
const raws=doc=>{const out=[];doc.descendants(n=>{if(n.type===S.nodes.raw)out.push(n.attrs.source);});return out;};
const find=(doc,text)=>{let at=-1;doc.descendants((n,pos)=>{if(at<0&&n.isText&&n.text.includes(text))at=pos+n.text.indexOf(text);});assert.ok(at>=0,text);return at;};
/** One editor change of the first text, written through the checked whole-file edit; returns the new body and its reading. */
function write(body,change){
  const file=HEAD+body+TAIL, p=readPaper(file,[]), {block,model}=texts(p)[0];
  const state=EditorState.create({doc:model});
  const next=state.apply(change(state));
  const edit=paperEdit(file,[],block,encodeGroup(next.doc),readRules(file,[]));
  const out=file.slice(0,edit.from)+edit.insert+file.slice(edit.to);
  assert.ok(out.startsWith(HEAD)&&out.endsWith(TAIL));
  return {body:out.slice(HEAD.length,-TAIL.length),paper:readPaper(out,[]),state:next};
}
const all=(body,...marks)=>write(body,s=>marks.reduce((tr,m)=>tr.addMark(1,s.doc.content.size-1,m),s.tr));
const bold=S.marks.bold.create();

test('bold over more paragraphs leaves the comments and line ends between and inside them',paper(()=>{
  const body='První odstavec práce\nna dvou řádcích.\n% TODO: doplnit zdroj\n\nDruhý odstavec % poznámka vedoucího\nmá komentář.\n\n%%%% 02 — METODIKA %%%%\nTřetí odstavec.';
  const out=write(body,s=>s.tr.addMark(find(s.doc,'odstavec práce'),find(s.doc,'Třetí')+5,bold));
  assert.equal(out.body,'První \\textbf{odstavec práce\nna dvou řádcích.}\n% TODO: doplnit zdroj\n\n\\textbf{Druhý odstavec % poznámka vedoucího\nmá komentář.}\n\n%%%% 02 — METODIKA %%%%\n\\textbf{Třetí} odstavec.');
  // And back: byte for byte the author's file.
  assert.equal(write(out.body,s=>s.tr.removeMark(1,s.doc.content.size-1,S.marks.bold)).body,body);
}));

test('two words changed at once are the same bytes as a plain replace of the text',paper(()=>{
  const body='Vzorek A\nbyl suchý. % ověřit\nVzorek B ne.\n\n%%%% 02 — METODIKA %%%%\n\\section{Vzorek}\n  Každý Vzorek se váží.\n\\begin{itemize}\n\\item Vzorek % první\n\\item jiný\n\\end{itemize}';
  const out=write(body,s=>{
    const at=[];s.doc.descendants((n,pos)=>{if(n.isText)for(const m of n.text.matchAll(/Vzorek/gu))at.push(pos+m.index);});
    return at.reverse().reduce((tr,pos)=>tr.insertText('Kus skla',pos,pos+6),s.tr);
  });
  assert.equal(out.body,body.replaceAll('Vzorek','Kus skla'));
}));

test('numbering instead of bullets changes only the two names of the environment',paper(()=>{
  const body='Úvod.\n\n\\begin{itemize}\n\\item První\n% celý řádek\n\\item Druhá % poz\n  \\item Třetí\n    pokračuje\n\\end{itemize}';
  const out=write(body,s=>{
    const state=s.apply(s.tr.setSelection(TextSelection.create(s.doc,find(s.doc,'Druhá'))));
    return listTransaction(state,toggleList('ordered_list'));
  });
  assert.equal(out.body,body.replaceAll('itemize','enumerate'));
}));

test('changed places are exact for any two texts',()=>{
  const words=['a','b','\\textbf{','}',' ','\n\n','slovo','🙂','\n    \\item ','%'];
  let seed=7;const rnd=n=>(seed=(seed*1103515245+12345)&0x7fffffff)%n;
  for(let i=0;i<3000;i++){
    const make=()=>Array.from({length:rnd(14)},()=>words[rnd(words.length)]);
    const a=make(), b=rnd(2)?make():a.flatMap(w=>rnd(4)?[w]:rnd(2)?[]:[w,words[rnd(words.length)]]);
    const before=a.join(''), after=b.join(''), found=hunks(before,after);
    let out='', at=0;
    for(const h of found){out+=before.slice(at,h.from);assert.equal(out.length,h.at);out+=h.insert;at=h.to;}
    assert.equal(out+before.slice(at),after);
  }
  // A long text with everything changed is given up quickly; the same lines are still compared one by one.
  const many=Array.from({length:3000},(_,i)=>'slovo'+i).join(' ');
  assert.equal(hunks(many,many.replaceAll('slovo','x')+'\n\ny'),null);
  assert.equal(hunks(many+'\n\nstejné\n\n'+many,many.replaceAll('slovo','x')+'\n\nstejné\n\n'+many.replaceAll('slovo','y')).length,2);
});

test('a format over a comment or an addition goes inside it, so it can still be edited and resolved',paper(()=>{
  const body='Text a \\highlight[id=A, comment={x}]{pozn cislo} dal \\added[id=B]{nove} konec.';
  const out=all(body,bold);
  assert.equal(out.body,'\\textbf{Text a }\\highlight[id=A, comment={x}]{\\textbf{pozn cislo}}\\textbf{ dal }\\added[id=B]{\\textbf{nove}}\\textbf{ konec.}');
  const {model}=texts(out.paper)[0];
  assert.deepEqual(raws(model),[]);
  for(const [word,kind] of [['cislo','highlight'],['nove','added']]){
    const s=EditorState.create({doc:model});
    assert.equal(reviewAt(s.apply(s.tr.setSelection(TextSelection.create(s.doc,find(s.doc,word)+1)))).kind,kind);
  }
}));

test('a bracket typed behind a command is text, letter by letter and inside a format',paper(()=>{
  for(const [body,raw] of [['A \\uv{b} c.','\\uv{b}{}'],['A \\LaTeX{} c.','\\LaTeX{}'],['\\textbf{tucne \\LaTeX} c.','\\LaTeX{}']]){
    let now=body, typed='';
    for(const c of '[1]'){
      const out=write(now,s=>{
        let at=-1;s.doc.descendants((n,pos)=>{if(n.type===S.nodes.raw)at=pos+n.nodeSize;});
        return s.tr.insertText(c,at+typed.length);
      });
      now=out.body;typed+=c;
      const {model}=texts(out.paper)[0];
      assert.deepEqual(raws(model),[raw],now);
      assert.ok(model.textContent.includes(typed),now);
    }
  }
  // Two arguments of one command are still one piece.
  assert.deepEqual(raws(texts(readPaper(HEAD+'A \\foo{}[x]{y} c.'+TAIL,[]))[0].model),['\\foo{}[x]{y}']);
}));

test('a paragraph with only a space stays a part of the text',paper(()=>{
  const p=readPaper(HEAD+'A.\n\n\\space{}\n\nB.'+TAIL,[]);
  assert.equal(texts(p).length,1);
  assert.equal(texts(p)[0].model.childCount,3);
  assert.equal(texts(readPaper(HEAD+'A.\n\n\\foo\n\nB.'+TAIL,[])).length,2);
}));

test('the whole title of a heading can be deleted and typed again',paper(()=>{
  const body='\\section[Kr]{Název}\n  \\label{sec:a}\nText.';
  const empty=write(body,s=>s.tr.delete(1,6));
  assert.equal(empty.body,'\\section[Kr]{}\n  \\label{sec:a}\nText.');
  assert.equal(texts(empty.paper)[0].model.firstChild.type,S.nodes.heading);
  assert.equal(write(empty.body,s=>s.tr.insertText('Měření',1)).body,body.replace('Název','Měření'));
}));

const MANUAL=new URL('../../../../../sources/satrapa-original/rozbaleno/manual-tulthesis.tex',import.meta.url);
test('the original TUL template: formats over long stretches keep every comment where it was',{skip:!existsSync(MANUAL)},paper(()=>{
  const source=readFileSync(MANUAL,'utf8').replace(/\r\n/gu,'\n'), rules=readRules(source,[]);
  const comments=text=>text.split('\n').map(l=>/(?<!\\)%.*$/u.exec(l)?.[0]).filter(Boolean).sort();
  let seed=11, done=0;const rnd=n=>(seed=(seed*1103515245+12345)%2147483648)%n;
  const list=texts(readPaper(source,[]));
  for(let i=0;i<120;i++){
    const {block,model}=list[rnd(list.length)], state=EditorState.create({doc:model});
    const a=1+rnd(model.content.size-1), b=Math.min(model.content.size-1,a+rnd(4000));
    const mark=[S.marks.bold,S.marks.italic,S.marks.underline][rnd(3)].create();
    const tr=rnd(5)?state.tr.addMark(a,b,mark):state.tr.removeMark(1,model.content.size-1,S.marks.bold).removeMark(1,model.content.size-1,S.marks.italic);
    let next;try{next=encodeGroup(state.apply(tr).doc);}catch{continue;}
    if(next===block.layout.n)continue;
    let edit;try{edit=paperEdit(source,[],block,next,rules);}catch(e){assert.match(String(e),/bezpečně/u);continue;}
    const out=source.slice(0,edit.from)+edit.insert+source.slice(edit.to);
    assert.deepEqual(comments(out),comments(source));
    // Every line the edit did not reach is the same; only lines with a changed format differ.
    const old=source.split('\n'), now=out.split('\n');
    assert.equal(now.length,old.length);
    for(let k=0;k<old.length;k++)if(old[k]!==now[k])assert.equal(now[k].replace(/\\text(?:bf|it)\{|\\underline\{|\\emph\{|[{}]/gu,''),old[k].replace(/\\text(?:bf|it)\{|\\underline\{|\\emph\{|[{}]/gu,''),now[k]);
    done++;
  }
  assert.ok(done>60,String(done));
}));
