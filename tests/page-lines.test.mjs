// WORD-WYSIWYG-001: from a paragraph of the editor to its lines and to what is drawn for them (src/page-lines.ts, pure).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {addressBreaks,evenTies,flowPart,itemLabel,layParagraph,lineMends,lineRoom,printedMends,runsOf,signsOf,textParts,tightList} from '../src/page-lines.ts';
import {plainText,wordSchema as S} from '../src/word-syntax.ts';

const p=(...content)=>S.node('paragraph',null,content),t=(text,...marks)=>S.text(text,marks.map(m=>S.marks[m].create()));
// Every letter is 5 pt wide and a space 3 pt, so the lines can be counted by hand.
const width=text=>[...text].length*5,metrics={width,hyphen:()=>5,space:()=>({width:3,stretch:1.5,shrink:1}),slanted:()=>false,italic:()=>0};
const styleOf=marks=>({style:marks.map(m=>m.type.name).filter(n=>n!=='added').join('+')||'n',mono:marks.some(m=>m.type.name==='mono')});
const atomOf=node=>node.type.name==='math'?[{width:20}]:node.type.name==='raw'?[flowPart(node.attrs.source,'n',metrics,{hyphenate:word=>word.length>8?[4]:[]})]:null;
const lay=(paragraph,options={})=>layParagraph(paragraph,{width:100,indent:0,justify:true,engine:'xetex',tolerance:9999,...options},metrics,width,styleOf,atomOf);

test('A paragraph becomes runs with the places of the document',()=>{
  const runs=runsOf(p(t('ab '),t('cd','bold'),S.node('math',{tex:'x'}),t(' ef')),styleOf,atomOf);
  assert.deepEqual(runs.map(r=>[r.kind,r.from,r.text??r.width,r.style]),[['text',0,'ab ','n'],['text',3,'cd','bold'],['atom',5,20,undefined],['text',6,' ef','n']]);
  assert.deepEqual(runsOf(p(t('a'),S.node('hard_break'),t('b')),styleOf,atomOf).map(r=>r.kind),['text','break','text']);
});
test('A piece that cannot be measured leaves its paragraph to the browser',()=>{
  const paragraph=p(t('ab '),S.node('footnote',{text:'x'}));
  assert.equal(runsOf(paragraph,styleOf,atomOf),null);
  assert.equal(lay(paragraph),null);
});
test('An empty paragraph has no lines',()=>assert.deepEqual(lay(p()),{lines:[],mends:[],end:0}));
test('The space behind a command that prints nothing at the start of a paragraph is no space in the PDF',()=>{
  const raw=source=>S.node('raw',{source}),none=node=>node.type.name==='raw'?[{width:0,open:true}]:null;
  const laid=paragraph=>layParagraph(paragraph,{width:100,indent:0,justify:true,engine:'xetex',tolerance:9999},metrics,width,styleOf,none);
  const words='aaaa bbbb cccc dddd eeee ffff',plain=laid(p(t(words)));
  for(const source of ['\\label{sec:x}','\\vspace{4mm}','\\vspace*{4mm}','\\medskip ','\\index{x}']){
    const {lines,mends}=laid(p(raw(source),t(' '+words)));
    assert.deepEqual(lines.map(l=>[l.to-2,l.spacing]),plain.lines.map(l=>[l.to,l.spacing]),source);
    assert.deepEqual(mends.filter(m=>m.spacing!==undefined&&m.from<2),[{from:1,to:2,spacing:-5}],source);
    assert.ok(mends.some(m=>m.from===2&&m.to===lines[0].to&&m.spacing===lines[0].spacing),source);
  }
  // More of them beside each other, and one before a formula or bold text; behind \hspace, a formula and in \noindent it stays.
  const gone=(...content)=>laid(p(...content)).mends.filter(m=>m.spacing===-5).map(m=>[m.from,m.to]);
  assert.deepEqual(gone(raw('\\label{x}'),t(' '),raw('\\index{y}'),t(' '+words)),[[1,2],[3,4]]);
  assert.deepEqual(gone(raw('\\label{x}'),t(' '),raw('$a$'),t(' '+words)),[[1,2]]);
  assert.deepEqual(gone(raw('\\label{x}'),t(' '),t('aaaa','bold'),t(' '+words)),[[1,2]]);
  assert.deepEqual(gone(raw('\\label{x}'),t(' '),raw('\\vspace{4mm}'),t('\n'),raw('\\noindent'),t('\n'+words)),[[1,2],[3,4]]);
  assert.deepEqual(gone(raw('\\hspace{4mm}'),t(' '+words)),[]);
});
test('Around a command that prints nothing in the middle of a sentence TeX prints one space',()=>{
  const raw=source=>S.node('raw',{source}),none=node=>node.type.name==='raw'?[{width:0,open:true}]:null;
  const laid=paragraph=>layParagraph(paragraph,{width:100,indent:0,justify:true,engine:'xetex',tolerance:9999},metrics,width,styleOf,none);
  const gone=(...content)=>laid(p(...content)).mends.filter(m=>m.spacing===-5).map(m=>[m.from,m.to]),words='bbbb cccc dddd eeee ffff';
  for(const source of ['\\label{x}','\\index{x}','\\vspace{2mm}','\\medskip'])assert.deepEqual(gone(t('aaaa '),raw(source),t(' '+words)),[[6,7]],source);
  // Without a space in front of it, or behind a command of another kind, the space is printed.
  assert.deepEqual(gone(t('aaaa'),raw('\\label{x}'),t(' '+words)),[]);
  assert.deepEqual(gone(t('aaaa '),raw('\\phantomsection'),t(' '+words)),[]);
  assert.deepEqual(laid(p(t('aaaa '),raw('\\label{x}'),t(' '+words))).lines.map(l=>l.to-2),laid(p(t('aaaa '+words))).lines.map(l=>l.to));
});
test('A line may end at \\hspace, which is then gone; \\hspace* stays',()=>{
  const raw=source=>S.node('raw',{source}),of=node=>node.type.name!=='raw'?null:node.attrs.source.includes('*')?[{width:0},{width:30,skip:true,kept:true}]:[{width:30,skip:true}];
  const laid=paragraph=>layParagraph(paragraph,{width:100,indent:0,justify:true,engine:'xetex',tolerance:9999},metrics,width,styleOf,of);
  // Four words fill the line (20+3+20+3+20+3+20=89): the space behind them does not fit.
  const {lines,mends}=laid(p(t('aaaa bbbb cccc dddd '),raw('\\hspace{1cm}'),t(' eeee ffff')));
  assert.equal(lines[0].to,22);
  assert.ok(Math.abs(lines[0].spacing-11/3)<0.001,'The other spaces fill the line: '+lines[0].spacing);
  assert.deepEqual(mends.filter(m=>m.cls==='pdf-lost').map(m=>[m.from,m.to]),[[20,21]]);
  assert.deepEqual(mends.filter(m=>m.cls==='pdf-s').map(m=>[m.from,m.to]),[[21,22]]);
  const kept=laid(p(t('aaaa bbbb cccc dddd '),raw('\\hspace*{1cm}'),t(' eeee ffff')));
  assert.equal(kept.lines[0].to,20);
  assert.equal(kept.mends.some(m=>m.cls==='pdf-lost'),false);
});
test('Lines with tall formulas stand as far apart as TeX sets them',()=>{
  const line=(from,to,inside)=>({from,to,hyphen:false,spacing:0,...inside===undefined?{}:{inside}}),math=tex=>S.node('math',{tex});
  // Pitch 14.5, letters of 12 pt: p goes 2.4 pt under the line, l 8.33 pt above it.
  const of=heights=>node=>node.type.name==='math'?{heights:heights[node.attrs.tex],cuts:[{at:1,cls:'base'}]}:null,room=(paragraph,lines,heights)=>[...lineRoom(paragraph,lines,14.5,12,of(heights))].map(([at,by])=>[at,by.map(b=>b.map(v=>+v.toFixed(2)))]);
  const two=p(t('text p '),math('a'),t(' text p '),math('b'),t(' text')),lines=[line(0,9),line(9,22)];
  // Both lines have one: the depth of the first and the height of the second, and 1 pt.
  assert.deepEqual(room(two,lines,{a:[[8,6.9]],b:[[13,3]]}),[[7,[[0,0]]],[16,[[6.4,0]]]]);
  // They do not touch, so nothing moves, not even by the 1 pt.
  assert.deepEqual(room(two,lines,{a:[[8,2.9]],b:[[11.5,3]]}),[[7,[[0,0]]],[16,[[0,0]]]]);
  // Only the upper line has one: the room is under it.
  assert.deepEqual(room(p(t('text '),math('a'),t(' text lll')),[line(0,7),line(7,15)],{a:[[8,7]]}),[[5,[[0,1.83]]]]);
  // A formula of two pieces that goes over the end of the line.
  assert.deepEqual(room(p(t('text '),math('a'),t(' text')),[line(0,6,0),line(6,11)],{a:[[8,3],[13,3]]}),[[5,[[0,0],[2.5,0]]]]);
});
test('A line ends at its space, which stays in the document',()=>{
  const text='aaaa bbbb cccc dddd eeee ffff gggg hhhh',{lines,mends}=lay(p(t(text)));
  assert.equal(lines[0].from,0);assert.equal(lines.at(-1).to,text.length);
  const ends=mends.filter(m=>m.cls==='pdf-s');
  assert.equal(ends.length,lines.length-1);
  for(const [i,end] of ends.entries()){assert.equal(end.to,lines[i].to);assert.equal(text.slice(end.from,end.to),' ');}
  // Word spacing of a justified line: 4 words of 20 pt and 3 spaces of 3 pt leave 11 pt.
  assert.ok(Math.abs(lines[0].spacing-11/3)<0.001);
  assert.ok(mends.some(m=>m.spacing===lines[0].spacing&&m.from===0&&m.to===lines[0].to));
});
test('A divided word gets a drawn hyphen, a typed hyphen only an end of the line; the repeated one is drawn too',()=>{
  const hyphenate=word=>word.length>8?[4]:[];
  const divided=lay(p(t('aaaa bbbb cccc ddddeeeeffff gggg')),{hyphenate}),at=divided.lines.findIndex(l=>l.hyphen);
  assert.ok(at>=0);
  assert.deepEqual(divided.mends.filter(m=>m.cls==='pdf-h').map(m=>m.to),[divided.lines[at].to]);
  const typed=lay(p(t('aaaaaa bbbbbbbbbbbb-cccccc dd')),{czech:true}),repeat=typed.lines.findIndex(l=>l.repeat);
  assert.ok(repeat>0);
  assert.deepEqual(typed.mends.filter(m=>m.cls==='pdf-r').map(m=>[m.from,m.to]),[[typed.lines[repeat].from,typed.lines[repeat].from+1]]);
});
test('A typed line end needs nothing',()=>{
  assert.deepEqual(lay(p(t('aa'),S.node('hard_break'),t('bb'))).mends.filter(m=>m.cls),[]);
});
test('A deleted text goes over the end of a line inside its atom',()=>{
  const source='cccc dddd eeee ffff',{lines,mends}=lay(p(t('aaaa bbbb '),S.node('raw',{source}),t(' gggg')));
  assert.ok(lines.length>1);
  const [atom,...more]=mends.filter(m=>m.atom);
  assert.deepEqual([atom.from,atom.to,more.length],[10,11,0]);
  // The atom draws its own line ends: at the very space, and each of its lines with the spacing of that line.
  assert.deepEqual(atom.atom.cuts.map(c=>[source.slice(0,c.at),c.cls]),[['cccc dddd ','pdf-s']]);
  assert.deepEqual(atom.atom.spacing,[lines[0].spacing,lines[1].spacing]);
  assert.equal(mends.some(m=>m.cls),false);
});
test('A long piece at the very end of a paragraph has its line ends too',()=>{
  const source='cccc dddd eeee ffff gggg hhhh iiii jjjj kkkk',{lines,mends}=lay(p(t('aaaa '),S.node('raw',{source})));
  assert.ok(lines.length>=3);
  const {cuts,spacing}=mends.find(m=>m.atom).atom;
  assert.equal(cuts.length,lines.length-1);assert.equal(spacing.length,lines.length);
  for(const cut of cuts)assert.equal(source[cut.at-1],' ');
});
test('A word inside such a piece is divided with a hyphen, a typed hyphen stays the only one',()=>{
  const cutsOf=(source,width)=>lay(p(t('aaaa '),S.node('raw',{source})),{width,hyphenate:()=>[]}).mends.find(m=>m.atom)?.atom.cuts.map(c=>[source.slice(0,c.at),c.cls]);
  assert.deepEqual(cutsOf('bbbbcccccccc',50),[['bbbb','pdf-h']]);
  assert.deepEqual(cutsOf('bbbbb-ccccccc',55),[['bbbbb-','pdf-b']]);
});
test('Ties inside a piece: a fixed space and, in XeTeX, a word of one letter',()=>{
  const spots=(text,options)=>flowPart(text,'n',metrics,options).cuts.map(c=>c.at);
  assert.deepEqual(spots('ab v cd e\u00a0f'),[3,5,8]);
  assert.deepEqual(spots('ab v cd (k ef',{vlna:true}),[3,8]);
  // Counted from the start of what the atom draws, and never at its start.
  assert.deepEqual(spots('ab cd',{skip:4}),[7]);assert.deepEqual(spots(' ab'),[]);
  assert.deepEqual(flowPart('a, b','n',metrics,{penalty:at=>at===2?1000:0}).breaks.map(b=>b.penalty),[1000]);
});
test('A line end written in a piece ends the line, an own paragraph of the source too',()=>{
  const laid=layParagraph(p(t('aa '),S.node('raw',{source:'x'}),t(' bb')),{width:100,indent:0,justify:true,engine:'xetex',tolerance:9999},metrics,width,styleOf,()=>[{width:20},{newline:true},{width:20}]);
  assert.equal(laid.lines.length,2);
  assert.equal(laid.mends.some(m=>m.cls),false);
});
test('The label of a caption is a part of its first line',()=>{
  const text='aaaa bbbb cccc dddd eeee ffff',laid=layParagraph(p(t(text)),{width:90,indent:0,justify:true,engine:'xetex',tolerance:9999},metrics,width,styleOf,atomOf,{text:'Tab.\u00a01: ',style:'n'});
  // "Tab. 1: " is 6 letters and 2 spaces; with it only two words fit, and all three spaces stretch alike.
  assert.equal(text.slice(0,laid.lines[0].to),'aaaa bbbb ');
  assert.equal(laid.lines[0].from,0);assert.ok(laid.lead>0);assert.equal(laid.lead,laid.lines[0].spacing);
  assert.ok(Math.abs(laid.lead-(90-14*5-3*3)/3)<0.001);
});
test('The title of \\paragraph breaks into lines with its text, with a space of 1 em behind it',()=>{
  const title=(text,run,options={})=>layParagraph(p(...text?[t(text)]:[]),{width:90,indent:0,justify:true,engine:'xetex',tolerance:9999,...options},metrics,width,styleOf,atomOf,{text:run,style:'bold',gap:12});
  // 4 letters and 12 pt before the text: "aaaaa bbbbb" still fits, all with the spaces of the line.
  const text='aaaaa bbbbb cccc dddd eeee',short=title(text,'Xxxx');
  assert.equal(text.slice(0,short.lines[0].to),'aaaaa bbbbb ');
  assert.deepEqual([short.title.shown,short.title.goesOn,short.title.rest],['Xxxx',true,0]);
  assert.equal(short.title.first,short.lines[0].spacing);
  // A title longer than the line: its first line has no text, the second goes on with it.
  const long=title(text,'Xxxx yyyy zzzz uuuu vvvv'),[first,second]=long.lines;
  assert.deepEqual([first.from,first.to,second.from],[0,0,0]);
  assert.equal(long.title.shown,'Xxxx yyyy zzzz uuuu\nvvvv');
  assert.ok(second.to>0&&long.title.goesOn);
  assert.equal(long.title.first,first.spacing);assert.equal(long.title.rest,second.spacing);
  // Every line of the text says how wide its spaces are, or it would have those of the title.
  for(const line of long.lines.filter(l=>l.to>l.from))assert.ok(long.mends.some(m=>m.spacing===line.spacing&&m.from===line.from&&m.to===line.to));
  // The line ends behind the title: the space there disappears and the text begins the next one.
  const whole=title('aaaaaaaaaaaaaa bbbb','Xxxx yyyy zzzz uu');
  assert.deepEqual([whole.title.shown,whole.title.goesOn,whole.lines[0].to],['Xxxx yyyy zzzz uu\n',false,0]);
  assert.equal(whole.lines[0].inside,undefined);
  // Divided words of the title have their hyphen.
  assert.equal(title(text,'Xxxx yyyy zzzz uuuuuuuuuu',{hyphenate:word=>word.length>8?[4]:[]}).title.shown.split('\n')[0],'Xxxx yyyy zzzz uuuu-');
  assert.equal(title('','Xxxx').title.shown,'Xxxx');
});
test('Dashes and quotes are drawn over the typed characters, as wide as printed',()=>{
  const {mends}=lay(p(t('a -- b ,,c`` d --- <<e>>')),{width:1000}),shown=mends.filter(m=>m.shown);
  assert.deepEqual(shown.map(m=>[m.shown,m.to-m.from]),[['–',2],['„',2],['“',2],['—',3],['«',2],['»',2]]);
  // Two letters of 5 pt become one: each gives back half of it.
  assert.equal(shown[0].tracking,-2.5);
  // In typewriter letters nothing changes.
  assert.deepEqual(printedMends(runsOf(p(t('a -- b','mono')),styleOf,atomOf),'xetex',width,width),[]);
});
test('pdfLaTeX prints three full stops for …, each with the stretch of a space behind it',()=>{
  const {mends,lines}=lay(p(t('a … b')),{width:1000,engine:'pdftex'}),dots=mends.find(m=>m.shown==='...'),{stretch}=metrics.space('');
  assert.ok(stretch>0);assert.deepEqual([dots.from,dots.to,dots.apart],[2,3,stretch]);
  // One letter of 5 pt becomes three of them with their spaces.
  assert.equal(dots.tracking,10+3*stretch);
  assert.equal(lay(p(t('a … b')),{width:1000}).mends.some(m=>m.shown),false);
  assert.deepEqual(printedMends(runsOf(p(t('a … b','mono')),styleOf,atomOf),'pdftex',width,width),[]);assert.ok(lines.length);
});
test('A mark of a review does not divide the text',()=>{
  assert.equal(S.marks.added===undefined||runsOf(p(t('ab '),t('cd','added'),t(' ef')),styleOf,atomOf).length===1,true);
});
test("The author's initials stand behind every change that the PDF signs, and only there",()=>{
  const change=(text,options,...marks)=>S.text(text,[...marks.map(m=>S.marks[m].create()),S.marks.added.create({options})]),raw=(source,...marks)=>S.node('raw',{source},null,marks);
  const signs=(...content)=>signsOf(p(...content)).map(s=>s.to+s.id);
  assert.deepEqual(signs(t('ab '),change('cd','[id=JT]'),t(' ef')),['5JT']);
  // One command goes over all formats in it: the initials are behind the last of them.
  assert.deepEqual(signs(change('ab','[id=JT]'),change('cd','[id=JT]','bold'),change('e','[id=JT]'),t('f')),['5JT']);
  assert.deepEqual(signs(change('ab','[id=JT]'),change('cd','[id=AK]')),['2JT','4AK']);
  assert.deepEqual(signs(raw('\\deleted[id=JT]{x}'),change('ab','[id=JT]')),['1JT','3JT']);
  assert.deepEqual(signs(raw('\\replaced[id=JT]{x}{y}'),t('a'),raw('\\added[id=JT]{x}')),['1JT','3JT']);
  // Without an author, with a comment, and a comment alone the PDF prints none.
  assert.deepEqual(signs(change('ab',''),t(' '),raw('\\deleted{x}'),change('cd','[id=JT, comment={p}]'),raw('\\deleted[id=JT,comment={p}]{x}'),raw('\\comment[id=JT]{x}'),S.text('ef',[S.marks.highlight.create({options:'[id=JT, comment={p}]'})])),[]);
  // A piece that is not on the page cannot carry them.
  const label=raw('\\label{x}',S.marks.added.create({options:'[id=JT]'})),seen=n=>n.isText;
  assert.deepEqual(signsOf(p(change('ab','[id=JT]'),label,t('c')),seen).map(s=>s.to),[2]);
  assert.deepEqual(signsOf(p(t('ab'),label,t('c')),seen),[]);
});
test("The author's initials hang on one whole letter, in the format around the change",()=>{
  const add=(text,...marks)=>S.text(text,[...marks.map(m=>S.marks[m].create()),S.marks.added.create({options:'[id=JT]'})]),last=(...content)=>signsOf(p(...content)).map(s=>s.to-s.from);
  // A caret would stop inside a letter that is divided: 𝑥 and 😀 have two units, a letter from a PDF its accent apart, 👩‍🔬 five.
  for(const [letter,size] of [['x',1],['\u{1D465}',2],['😀',2],['e\u0301',2],['c\u030c\u0323',3],['❤\ufe0f',2],['👩\u200d🔬',5]])
    for(const before of ['','a ','a '.repeat(80)])assert.deepEqual(last(t('ab '),add(before+letter),t(' c')),[size],letter);
  assert.deepEqual(last(add('ab'),add('e\u0301','bold')),[2]);
  // \textbf{\deleted[id=JT]{x}}: bold initials; what is written inside the change does not count, as in the PDF.
  const raw=(source,...marks)=>S.node('raw',{source},null,marks.map(m=>S.marks[m].create())),around=(...content)=>signsOf(p(...content)).map(s=>s.marks.map(m=>m.type.name).join());
  assert.deepEqual(around(raw('\\deleted[id=JT]{x}','bold'),t('a'),raw('\\added[id=JT]{x}','italic','mono'),raw('\\deleted[id=JT]{\\textbf{x}}'),add('ab','bold')),['bold','italic,mono','','']);
});
test("The author's initials have their place on the line and nothing in the document",()=>{
  // aaaa bbbb cccc: 20 + 3 + 20 + 3 + 20 pt; with 10 pt of initials behind the second word the third one does not fit any more.
  const added=S.marks.added.create({options:'[id=JT]'}),paragraph=p(t('aaaa '),S.text('bbbb',[added]),t(' cccc dd')),set=initials=>layParagraph(paragraph,{width:68,indent:0,justify:false,engine:'xetex',tolerance:9999},metrics,width,styleOf,atomOf,undefined,initials);
  const ends=laid=>laid.lines.map(l=>l.to),signs=signsOf(paragraph).map(s=>({...s,width:10}));
  assert.deepEqual(ends(set([])),[15,17]);assert.deepEqual(ends(set()),[15,17]);
  assert.deepEqual(ends(set(signs)),[10,17]);
  // A change that ends with a space: the line may end there and the initials open the next one.
  const open=p(t('aaaaaaaa '),S.text('bb ',[added]),t('cc'));
  assert.deepEqual(layParagraph(open,{width:60,indent:0,justify:false,engine:'xetex',tolerance:9999},metrics,width,styleOf,atomOf,undefined,[{to:12,id:'JT',width:10}]).lines.map(l=>l.to),[12,14]);
});
test('Lines without a change draw nothing but their ends',()=>assert.deepEqual(lineMends(p(t('ab')),[{from:0,to:2,hyphen:false,spacing:0}]),[]));
test('An address is divided where url.sty divides it',()=>{
  const cut=a=>{let from=0;return [...addressBreaks(a).map(b=>{const s=a.slice(from,b.at);from=b.at;return s;}),a.slice(from)].join('|');};
  assert.equal(cut('https://www.tul.cz/'),'https:|//|www.|tul.|cz/');
  assert.equal(cut('a//b?c=d'),'a/|/b?|c=|d');
  assert.equal(cut(''),'');
});
test('Labels of numbered lists',()=>{
  assert.deepEqual([0,1,2,3].map(level=>itemLabel(4,level)),['4.','(d)','iv.','D.']);
  assert.equal(itemLabel(2,0,'[label=\\alph*)]'),'b)');
  assert.equal(itemLabel(3,0,'[noitemsep, label={(\\roman*)}]'),'(iii)');
  assert.equal(itemLabel(3,0,'[label=\\textbf{\\arabic*}]'),'3.');
  assert.equal(tightList('[noitemsep]'),true);assert.equal(tightList(''),false);
});
const font=['2026','2025','2024','2023'].map(y=>`C:/texlive/${y}/texmf-dist/fonts/opentype/public/lm/lmroman12-regular.otf`).find(f=>fs.existsSync(f));
test('In the font for the browser a tie has the glyph of the space, nothing else changes',{skip:font?false:'písma nejsou: na tomto počítači není TeX Live'},()=>{
  const bytes=fs.readFileSync(font),before=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length),after=evenTies(before);
  const a=new Uint8Array(before),b=new Uint8Array(after),changed=a.reduce((n,x,i)=>n+(x!==b[i]),0);
  assert.equal(b.length,a.length);
  assert.ok(changed>=1&&changed<=4,`${changed}`);
});

test("only the text of \\multirow is shown", () => {
  assert.equal(plainText("\\multirow{2}{*}{Materiál}"), "Materiál");
  assert.equal(plainText("\\multirow[t]{2}*{Síla}"), "Síla");
  assert.equal(plainText("\\multirow{3}{2cm}[1pt]{Posun}"), "Posun");
});
