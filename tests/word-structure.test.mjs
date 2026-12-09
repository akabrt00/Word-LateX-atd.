import test from 'node:test';
import assert from 'node:assert/strict';
import {EditorState,TextSelection} from 'prosemirror-state';
import {applyTransaction} from '../src/document-core.ts';
import {inlinePatch,wordSchema} from '../src/word-syntax.ts';
import {encodeGroup,isWordClipboard,plainSlice,splitPlainPaste,structuralRuns} from '../src/word-structure.ts';

const paragraph=text=>wordSchema.node('paragraph',null,text?[wordSchema.text(text)]:[]);
const doc=(...blocks)=>wordSchema.node('doc',null,blocks);
const project=lines=>{
  let at=0;
  return lines.flatMap(line=>{
    const from=at;
    at+=line.length+1;
    if(!line.trim())return [];
    const match=/^\\(section|subsection|subsubsection)\{(.*)\}$/u.exec(line);
    const anchor={from,to:from+line.length,expected:line};
    const opaque=line.startsWith('%')||line==='\\par';
    const level=match?['section','subsection','subsubsection'].indexOf(match[1])+1:0;
    const edit=opaque?null:match?{from:from+match[1].length+2,to:anchor.to-1,expected:match[2]}:anchor;
    return [{kind:opaque?'opaque':match?'heading':'text',anchor,text:line,image:null,edit,level}];
  });
};

test('structural runs retain LF, whitespace, comments, explicit par and soft-line boundaries',()=>{
  const lines=['\\section{Část 🧪}','','Jedna.','','Dvě.','','% chráněný','','Tři.',
    'Čtyři.','','\\par','','Pět.','  ','Šest.',''];
  const source=lines.join('\n');
  const runs=structuralRuns(source,project(lines));
  assert.deepEqual(runs.map(r=>r.model?.childCount??0),[3,0,0,0,0,1,1]);
  for(const {model,block} of runs){
    assert.equal(source.slice(block.anchor.from,block.anchor.to),block.anchor.expected);
    if(model)assert.equal(encodeGroup(model),block.anchor.expected);
  }
  assert.equal(structuralRuns(' Text ',project([' Text ']))[0].model,null);
  assert.equal(structuralRuns('\\section{Krátký\\label{ref}}',project(['\\section{Krátký\\label{ref}}']))[0].model,null);
});

test('clipboard boundaries are independent of line-ending encoding and plaintext has literal TeX characters',()=>{
  const pasted=String.fromCharCode(92)+'input{práce} #$%&_~^\r\njedna\t dvě\r\n \r\n🧪 e\u0301';
  const parts=splitPlainPaste(pasted);
  assert.deepEqual(parts,['\\input{práce} #$%&_~^ jedna  dvě','🧪 e\u0301']);
  assert.deepEqual(parts,splitPlainPaste(pasted.replaceAll('\r\n','\n')));
  const state=EditorState.create({doc:doc(paragraph('A  Z'))});
  const tr=state.tr.setSelection(TextSelection.create(state.doc,3)).replaceSelection(plainSlice(pasted));
  assert.deepEqual(tr.doc.content.content.map(n=>n.textContent),['A '+parts[0],parts[1]+' Z']);
  const encoded=encodeGroup(tr.doc);
  assert(!encoded.includes('\\input{'));
  assert(encoded.includes('\\textbackslash{}input\\{práce\\} \\#\\$\\%\\&\\_\\textasciitilde{}\\textasciicircum{}'));
});

test('Microsoft Word clipboard separates paragraphs by one line ending; other sources keep the blank-line rule',()=>{
  // Text/plain exactly as captured from Word on 2. 12. 2026 (Ctrl+A, Ctrl+C), see WORD-UX-001/evidence.
  const word='Žluťoučký kůň úpěl ďábelské ódy.\r\nPřesnost 50 % & měření.\r\n';
  const html='<html xmlns:w="urn:schemas-microsoft-com:office:word"><body><p class=MsoNormal>…</p></body></html>';
  assert.equal(isWordClipboard(html),true);
  assert.equal(isWordClipboard('<p>Žluťoučký</p><p>Přesnost</p>'),false);
  assert.equal(isWordClipboard(undefined),false);
  assert.deepEqual(splitPlainPaste(word,true),['Žluťoučký kůň úpěl ďábelské ódy.','Přesnost 50 % & měření.']);
  assert.deepEqual(splitPlainPaste('A\r\n\r\nB\r\n',true),['A','B']);
  assert.deepEqual(splitPlainPaste('Řádek\u000bdalší',true),['Řádek další']);
  // Without the Word marker a single line ending still joins with a space, minus the trailing one.
  assert.deepEqual(splitPlainPaste(word),['Žluťoučký kůň úpěl ďábelské ódy. Přesnost 50 % & měření.']);
  assert.equal(encodeGroup(doc(...splitPlainPaste(word,true).map(paragraph))),
    'Žluťoučký kůň úpěl ďábelské ódy.\n\nPřesnost 50 \\% \\& měření.');
});

test('empty paragraphs, heading levels and seeded small changes preserve protected bytes',()=>{
  assert.equal(encodeGroup(doc(paragraph(''),wordSchema.nodes.heading.create({level:3},wordSchema.text('Život')))),
    '\\mbox{}\n\n\\subsubsection{Život}');
  const prefix='\uFEFF% český komentář 🧪\n\\newcommand{\\labmetric}{RMSE}\n\n';
  const suffix='\n\n\\cite{zdroj}\n% koncový komentář\n';
  let seed=2174;
  const random=max=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%max;};
  let blocks=['První 🧪 e\u0301','Poslední'];
  let source=prefix+encodeGroup(doc(...blocks.map(paragraph)))+suffix;
  for(let i=0;i<512;i++){
    const slot=random(blocks.length), chars=Array.from(blocks[slot]), pos=random(chars.length+1);
    const editType=random(6);
    if(editType===0&&blocks.length<10)blocks.splice(slot,1,chars.slice(0,pos).join(''),chars.slice(pos).join(''));
    else if(editType===1&&slot+1<blocks.length)blocks.splice(slot,2,blocks[slot]+blocks[slot+1]);
    else if(editType===2)chars.splice(pos,1);
    else chars.splice(pos,0,['č','🧪','e\u0301','%', '\\', '{'][random(6)]);
    if(editType>1)blocks[slot]=chars.join('');
    const next=encodeGroup(doc(...blocks.map(paragraph)));
    const prior=source.slice(prefix.length,source.length-suffix.length);
    const edit=inlinePatch(prefix.length,prior,next);
    source=applyTransaction(source,{base:source,edits:[edit]});
    for(const eol of ['\n','\r\n'])assert.deepEqual(Buffer.from(source.replaceAll('\n',eol)),
      Buffer.from((prefix+next+suffix).replaceAll('\n',eol)));
    if(prior!==next)assert.throws(()=>applyTransaction(source,{base:prefix+prior+suffix,edits:[edit]}));
  }
});
