import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {EditorState,TextSelection} from 'prosemirror-state';
import {wordSchema} from '../src/word-syntax.ts';
import {encodeGroup} from '../src/word-structure.ts';
import {LIMITS,keepsHeadings,richPaste,richSlice} from '../src/word-paste.ts';

// Minimal HTML reader for tests only; the app uses the browser's DOMParser.
const VOID=new Set(['br','img','meta','link','hr','input','col','wbr']);
const RAW=new Set(['style','script','title','xml']);
const ENTITY={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:String.fromCharCode(160)};
const decode=s=>s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/giu,(m,e)=>e[0]==='#'?String.fromCodePoint(e[1]==='x'||e[1]==='X'?parseInt(e.slice(2),16):Number(e.slice(1))):ENTITY[e]??m);
function parse(html){
  const make=(name,attrs={})=>({nodeType:1,nodeName:name.toUpperCase(),nodeValue:null,childNodes:[],attrs,getAttribute:n=>attrs[n.toLowerCase()]??null});
  const root={nodeType:9,nodeName:'#document',nodeValue:null,childNodes:[]};
  const stack=[root];
  let i=0;
  const top=()=>stack[stack.length-1];
  while(i<html.length){
    if(html.startsWith('<!--',i)){const end=html.indexOf('-->',i);i=end<0?html.length:end+3;continue;}
    if(html.startsWith('<!',i)||html.startsWith('<?',i)){i=html.indexOf('>',i)+1;continue;}
    if(html[i]==='<'&&html[i+1]==='/'){
      const end=html.indexOf('>',i);const name=html.slice(i+2,end).trim().toUpperCase();
      const at=stack.map(n=>n.nodeName).lastIndexOf(name);
      if(at>0)stack.length=at;
      i=end+1;continue;
    }
    if(html[i]==='<'&&/[a-z]/iu.test(html[i+1])){
      const end=html.indexOf('>',i);const body=html.slice(i+1,end);
      const name=/^[^\s/>]+/u.exec(body)[0].toLowerCase();
      const attrs={};
      for(const m of body.slice(name.length).matchAll(/([^\s=/]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/gu))
        attrs[m[1].toLowerCase()]=decode((m[2]??'').replace(/^["']|["']$/gu,''));
      const el=make(name,attrs);
      if(name==='p'&&top().nodeName==='P')stack.pop();
      top().childNodes.push(el);
      i=end+1;
      if(RAW.has(name)){const close=html.toLowerCase().indexOf(`</${name}`,i);el.childNodes.push({nodeType:3,nodeName:'#text',nodeValue:html.slice(i,close),childNodes:[]});i=close;continue;}
      if(!VOID.has(name)&&!body.endsWith('/'))stack.push(el);
      continue;
    }
    const next=html.indexOf('<',i+1);const end=next<0?html.length:next;
    top().childNodes.push({nodeType:3,nodeName:'#text',nodeValue:decode(html.slice(i,end)),childNodes:[]});
    i=end;
  }
  return root;
}
const latex=result=>encodeGroup(wordSchema.node('doc',null,result.blocks));
const evidence=name=>JSON.parse(readFileSync(new URL(`../../../WORD-UX-001/evidence/${name}`,import.meta.url),'utf8'));
const nb=String.fromCharCode(160);

test('real Word clipboard: paragraphs from HTML, Shift+Enter becomes \\newline in the same paragraph',()=>{
  const result=richPaste(parse(evidence('fix/paste-probe-word.json').html));
  assert.equal(latex(result),'Žluťoučký kůň úpěl ďábelské ódy.\n\nPřesnost 50 \\% \\& měření.\\newline Řádek po zalomení.');
  assert.deepEqual(result.simplified,[]);
});

test('real Edge clipboard: font-weight 400 on paragraphs is not bold',()=>{
  const result=richPaste(parse(evidence('fix/paste-probe-edge.json').html));
  assert.equal(latex(result),'Žluťoučký kůň úpěl ďábelské ódy.\n\nPřesnost 50 \\% \\& měření.');
  assert.deepEqual(result.simplified,[]);
});

test('real Word clipboard with heading, bold, italic, Shift+Enter and a bullet (WORD-UX-001 capture)',()=>{
  const result=richPaste(parse(evidence('rich/paste-probe-word-formatted.json').html));
  assert.equal(latex(result),[
    '\\section{Úvod testu}',
    `Text s${nb}\\textbf{tučným} a \\textit{kurzívou} písmem, 50 \\% \\& dost.\\newline Druhý řádek.`,
    '\\begin{itemize}\n    \\item Položka seznamu\n\\end{itemize}',
  ].join('\n\n'));
  assert.deepEqual(result.simplified,[]);
});

test('Word bold, italic, combined styles, headings, Word lists and invisible characters',()=>{
  const html=`<html xmlns:w="urn:schemas-microsoft-com:office:word"><head><style>p.MsoNormal{font-weight:bold}</style></head><body>
<h1>Úvod<o:p></o:p></h1>
<p class=MsoNormal>Text s <b><span lang=CS>tučným</span></b> a <i>kurzívou</i>, <b><i>obojím</i></b>, <i><b>obráceně</b></i> a v${nb}Praze.<o:p></o:p></p>
<p class=MsoNormal><span style='font-weight:700'>Silné</span> <span style="font-style:italic">šikmé</span>${String.fromCharCode(173)}x${String.fromCharCode(8203)}<o:p></o:p></p>
<p class=MsoNormal><o:p>&nbsp;</o:p></p>
<h2>Metoda <span style='display:none'>skryté</span></h2>
<p class=MsoListParagraphCxSpFirst style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>·<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp; </span></span></span><![endif]>První <b>tučně</b></p>
<p class=MsoListParagraphCxSpMiddle style='mso-list:l0 level2 lfo1'><span style='mso-list:Ignore'>a.<span>&nbsp;&nbsp; </span></span>Vnořená 50 % &amp; _ #</p>
<p class=MsoListParagraphCxSpLast style='mso-list:l0 level1 lfo1'><span style='mso-list:Ignore'>·<span>&nbsp;&nbsp; </span></span>Druhá</p>
<p class=MsoNormal>Mezi seznamy.</p>
<p class=MsoListParagraph style='mso-list:l1 level1 lfo2'><span style='mso-list:Ignore'>1.<span>&nbsp;&nbsp; </span></span>Číslo jedna</p>
<p class=MsoListParagraph style='mso-list:l1 level1 lfo2'><span style='mso-list:Ignore'>2.<span>&nbsp;&nbsp; </span></span>Číslo dvě</p>
<h4>Detail</h4><img src="https://example.invalid/x.png"><table><tr><td>A</td><td>B</td></tr></table>
</body></html>`;
  const result=richPaste(parse(html));
  assert.equal(latex(result),[
    '\\section{Úvod}',
    `Text s \\textbf{tučným} a \\textit{kurzívou}, \\textbf{\\textit{obojím}}, \\textit{\\textbf{obráceně}} a v${nb}Praze.`,
    '\\textbf{Silné} \\textit{šikmé}x',
    '\\subsection{Metoda}',
    '\\begin{itemize}\n    \\item První \\textbf{tučně}\n    \\begin{enumerate}\n        \\item Vnořená 50 \\% \\& \\_ \\#\n    \\end{enumerate}\n    \\item Druhá\n\\end{itemize}',
    'Mezi seznamy.',
    '\\begin{enumerate}\n    \\item Číslo jedna\n    \\item Číslo dvě\n\\end{enumerate}',
    'Detail','A','B',
  ].join('\n\n'));
  assert.deepEqual(result.simplified.sort(),['nadpisy nižší než 3. úrovně jako odstavce','obrázky','tabulky jako odstavce']);
  assert.equal(richPaste(parse('<p> </p><!-- x -->')),null);
});

test('HTML ul/ol/li: nesting, separate lists, formatting inside items, breaks and limits',()=>{
  const html=`<ul><li>Jedna <i>kurzíva</i></li><li>Dvě<ol><li>Pod <b>tučně</b><br>řádek</li></ol></li></ul>
<ul><li>Jiný seznam</li></ul><p>- Pomlčka není seznam</p><p>1. Ani číslo</p>
<ol><li><p>Odstavec v položce</p></li></ol><ul><li><ul><li><ul><li><ul><li>Čtvrtá úroveň</li></ul></li></ul></li></ul></li></ul>`;
  const result=richPaste(parse(html));
  assert.equal(latex(result),[
    '\\begin{itemize}\n    \\item Jedna \\textit{kurzíva}\n    \\item Dvě\n    \\begin{enumerate}\n        \\item Pod \\textbf{tučně}\\newline řádek\n    \\end{enumerate}\n\\end{itemize}',
    '\\begin{itemize}\n    \\item Jiný seznam\n\\end{itemize}',
    '- Pomlčka není seznam','1. Ani číslo',
    '\\begin{enumerate}\n    \\item Odstavec v položce\n\\end{enumerate}',
    '\\begin{itemize}\n    \\item Čtvrtá úroveň\n\\end{itemize}',
  ].join('\n\n'));
  assert.ok(result.simplified.some(s=>s.includes('zploštěn')));
  // Repeated <br>, breaks at the edges and spaces around them.
  assert.equal(latex(richPaste(parse('<p><br>A <br><br> B<br></p>'))),'A\\newline B');
  // Oversized or too deep HTML is refused, the editor then pastes plain text.
  let deep='x';for(let i=0;i<300;i++)deep=`<span>${deep}</span>`;
  assert.throws(()=>richPaste(parse(`<p>${deep}</p>`)),/rozsáhlý/u);
  assert.equal(LIMITS.html,2_000_000);
  // Script, style and event handlers are never part of the result.
  assert.equal(latex(richPaste(parse('<p onclick="alert(1)">A<script>alert(2)</script><style>p{}</style>\\input{x}</p>'))),
    'A\\textbackslash{}input\\{x\\}');
});

test('pasting into an empty paragraph keeps a leading heading; one block merges inline at the cursor',()=>{
  const p=t=>wordSchema.node('paragraph',null,t?[wordSchema.text(t)]:[]);
  const blocks=richPaste(parse('<h1>Nový</h1><p>Odstavec <b>tučně</b></p>')).blocks;
  let state=EditorState.create({doc:wordSchema.node('doc',null,[p('Před'),p(''),p('Po')])});
  state=state.apply(state.tr.setSelection(TextSelection.create(state.doc,7)).replaceSelection(richSlice(blocks)));
  assert.equal(encodeGroup(state.doc),'Před\n\n\\section{Nový}\n\nOdstavec \\textbf{tučně}\n\nPo');
  // A trailing heading in the middle of a paragraph does not swallow the text after the cursor.
  state=EditorState.create({doc:wordSchema.node('doc',null,[p('AZ')])});
  state=state.apply(state.tr.setSelection(TextSelection.create(state.doc,2))
    .replaceSelection(richSlice(richPaste(parse('<p>Text</p><h2>Konec</h2>')).blocks)));
  assert.equal(encodeGroup(state.doc),'AText\n\n\\subsection{Konec}\n\nZ');
  state=EditorState.create({doc:wordSchema.node('doc',null,[p('AZ')])});
  const one=richPaste(parse('<p><i>vloženo</i></p>')).blocks;
  state=state.apply(state.tr.setSelection(TextSelection.create(state.doc,2)).replaceSelection(richSlice(one)));
  assert.equal(encodeGroup(state.doc),'A\\textit{vloženo}Z');
});

test('a paste may add headings but never drop, reorder or relevel existing ones',()=>{
  assert.equal(keepsHeadings([1,2],[1,1,2]),true);
  assert.equal(keepsHeadings([],[2]),true);
  assert.equal(keepsHeadings([1,2],[1]),false);
  assert.equal(keepsHeadings([1,2],[2,1]),false);
  assert.equal(keepsHeadings([2],[3]),false);
});

test('WORD-MVP-003 real Word and Edge captures: headings, bold+italic, Shift+Enter, nested lists',()=>{
  for(const name of ['word','edge']){
    const probe=JSON.parse(readFileSync(new URL(`../../../WORD-MVP-003/evidence/real/paste-probe-${name}.json`,import.meta.url),'utf8'));
    const expected=readFileSync(new URL(`../../../WORD-MVP-003/evidence/real/${name}-inserted.tex`,import.meta.url),'utf8').trim();
    const result=richPaste(parse(probe.html));
    assert.equal(latex(result),expected,name);
    assert.deepEqual(result.simplified,[],name);
  }
});
