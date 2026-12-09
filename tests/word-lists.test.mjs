import test from 'node:test';
import assert from 'node:assert/strict';
import {EditorState,TextSelection} from 'prosemirror-state';
import {wordSchema} from '../src/word-syntax.ts';
import {encodeGroup,structuralRuns} from '../src/word-structure.ts';
import {decodeList,encodeList,flatten,indent,joinBackward,joinForward,listTransaction,outdent,rebuild,splitItem,toggleList} from '../src/word-lists.ts';

const p=text=>wordSchema.node('paragraph',null,text?[wordSchema.text(text)]:[]);
const doc=(...blocks)=>wordSchema.node('doc',null,blocks);
const B='\\begin{itemize}', E='\\end{itemize}', BE='\\begin{enumerate}', EE='\\end{enumerate}';
const lines=(...l)=>l.join('\n');

test('canonical itemize/enumerate round trip byte for byte, including nesting, formatting and empty items',()=>{
  for(const source of [
    lines(B,'    \\item První položka','    \\item Druhá položka',E),
    lines(BE,'    \\item První','    \\item \\textbf{\\textit{Tučná}} 50 \\% \\& \\_ \\#','    \\item',EE),
    lines(B,'    \\item A','    \\begin{enumerate}','        \\item A1','        \\begin{itemize}','            \\item A1a','        \\end{itemize}','    \\end{enumerate}','    \\item B\\newline druhý řádek',E),
  ]){
    const list=decodeList(source);
    assert.ok(list,source);
    assert.equal(encodeList(list),source);
  }
});

test('other list spellings are protected, never rewritten',()=>{
  for(const source of [
    lines(B,'  \\item dvě mezery',E),
    lines(B,'\t\\item tabulátor',E),
    lines(B,'    \\item[a] štítek',E),
    lines('\\begin{description}','    \\item x','\\end{description}'),
    lines(B,'    \\item  dvojitá mezera',E),
    lines(B,'',  '    \\item prázdný řádek',E),
    lines(B,'    \\item A',EE),
    lines(B,E),
    lines(B,'    \\item A','    \\begin{itemize}','        \\item B','        \\begin{itemize}','            \\item C','            \\begin{itemize}','                \\item D','            \\end{itemize}','        \\end{itemize}','    \\end{itemize}',E),
  ])assert.equal(decodeList(source),null,source);
});

// Projection as Rust produces it: one block per non-empty line.
function project(source){
  const blocks=[];let at=0;
  for(const line of source.split('\n')){
    const from=at;at+=line.length+1;
    const body=line.trim();
    if(!body)continue;
    const start=from+line.indexOf(body);
    const list=/^\\(begin|end)\{(itemize|enumerate)\}$|^\\item( |$)/u.test(body);
    const anchor={from,to:from+line.length,expected:line};
    const edit={from:start,to:start+body.length,expected:body};
    blocks.push({kind:list?'list':'text',anchor,text:body,image:null,edit,level:0});
  }
  return blocks;
}

test('a list between paragraphs joins the structural group; a non-canonical list stays protected',()=>{
  const source=lines('Úvod.','',B,'    \\item Jedna','    \\item Dvě',E,'','Závěr.','');
  const runs=structuralRuns(source,project(source));
  assert.equal(runs.length,1);
  assert.equal(encodeGroup(runs[0].model),source.trimEnd());
  const odd=lines('Úvod.','',B,'  \\item Jedna',E,'','Závěr.');
  const kinds=structuralRuns(odd,project(odd)).map(r=>[r.block.kind,!!r.model]);
  assert.deepEqual(kinds,[['text',true],['opaque',false],['text',true]]);
});

function run(state,edit){
  const tr=listTransaction(state,edit);
  if(typeof tr==='string')throw Error(tr);
  return state.apply(tr);
}
const at=(state,text,offset=0)=>{
  let pos=-1;
  state.doc.descendants((node,p)=>{if(pos<0&&node.isTextblock&&node.textContent===text){pos=p+1+offset;}});
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc,pos)));
};

test('bullets, numbering, levels, Enter and joins edit the list in single transactions',()=>{
  let state=EditorState.create({doc:doc(p('Úvod'),p('Jedna'),p('Dvě'),p('Konec'))});
  state=state.apply(state.tr.setSelection(TextSelection.create(state.doc,7,state.doc.content.size-7)));
  state=run(state,toggleList('bullet_list'));
  assert.equal(encodeGroup(state.doc),lines('Úvod','',B,'    \\item Jedna','    \\item Dvě',E,'','Konec'));
  state=run(at(state,'Dvě'),toggleList('ordered_list'));
  assert.equal(encodeGroup(state.doc),lines('Úvod','',BE,'    \\item Jedna','    \\item Dvě',EE,'','Konec'));
  state=run(at(state,'Dvě'),indent);
  assert.equal(encodeGroup(state.doc),lines('Úvod','',BE,'    \\item Jedna','    \\begin{enumerate}','        \\item Dvě','    \\end{enumerate}',EE,'','Konec'));
  state=run(at(state,'Dvě'),toggleList('bullet_list'));
  assert.equal(encodeGroup(state.doc),lines('Úvod','',BE,'    \\item Jedna','    \\begin{itemize}','        \\item Dvě','    \\end{itemize}',EE,'','Konec'));
  state=run(at(state,'Dvě'),outdent);
  assert.equal(encodeGroup(state.doc),lines('Úvod','',BE,'    \\item Jedna','    \\item Dvě',EE,'','Konec'));
  // Enter splits an item at the cursor, Enter on the new empty item leaves the list.
  state=run(at(state,'Dvě',3),splitItem(at(state,'Dvě',3)));
  state=run(state,splitItem(state));
  assert.equal(encodeGroup(state.doc),lines('Úvod','',BE,'    \\item Jedna','    \\item Dvě',EE,'','','','Konec').replace('\n\n\n\n','\n\n\\mbox{}\n\n'));
  // Backspace at the start of that paragraph joins it into the last item; numbering stays LaTeX's job.
  state=run(at(state,''),joinBackward);
  assert.equal(encodeGroup(state.doc),lines('Úvod','',BE,'    \\item Jedna','    \\item Dvě',EE,'','Konec'));
  state=run(at(state,'Dvě',3),joinForward);
  assert.equal(encodeGroup(state.doc),lines('Úvod','',BE,'    \\item Jedna','    \\item DvěKonec',EE));
  state=run(at(state,'Jedna'),joinBackward);
  assert.equal(encodeGroup(state.doc),lines('Úvod','','Jedna','',BE,'    \\item DvěKonec',EE));
  state=run(at(state,'Jedna'),toggleList('ordered_list'));
  state=run(at(state,'Jedna'),toggleList('ordered_list'));
  assert.equal(encodeGroup(state.doc),lines('Úvod','','Jedna','',BE,'    \\item DvěKonec',EE));
});

test('commands refuse what LaTeX lists here cannot express',()=>{
  const heading=wordSchema.nodes.heading.create({level:1},wordSchema.text('Nadpis'));
  let state=EditorState.create({doc:doc(heading,p('A'))});
  state=state.apply(state.tr.setSelection(TextSelection.create(state.doc,2)));
  assert.match(listTransaction(state,toggleList('bullet_list')),/odstavců/u);
  state=EditorState.create({doc:doc(p('A'))});
  state=run(state.apply(state.tr.setSelection(TextSelection.create(state.doc,1))),toggleList('bullet_list'));
  assert.match(listTransaction(at(state,'A'),indent),/První položku/u);
  const units=flatten(state.doc);
  assert.equal(rebuild(units).length,1);
});
