import test from 'node:test';
import assert from 'node:assert/strict';
import {encodeObject,decodeObject,newTable,mathOk,encodePlain,decodePlain} from '../src/word-objects.ts';
import {decodeInline,encodeInline,wordSchema} from '../src/word-syntax.ts';

// WORD-INSERT-001: exact LaTeX of the Insert tab; anything else stays protected.
const B=String.fromCharCode(92);
test('table round trip, header and escapes',()=>{
  const t=newTable(3,2,true);
  t.rows[1]=['50 % & víc','x_1'];t.caption='Měření {A}';
  const line=encodeObject(t);
  assert.ok(line.startsWith(B+'begin{table}[htbp]'+B+'centering'+B+'begin{tabular}{|l|l|}'+B+'hline '+B+'textbf{Sloupec 1} & '+B+'textbf{Sloupec 2} '+B+B+' '+B+'hline'));
  assert.ok(line.includes('50 '+B+'% '+B+'& víc & x'+B+'_1'));
  assert.deepEqual(decodeObject(line),t);
  const plain={...newTable(1,1,false),rows:[['']]};
  assert.deepEqual(decodeObject(encodeObject(plain)),plain);
});

test('non-canonical tables and figures are not objects',()=>{
  const line=encodeObject(newTable(2,2,false));
  for(const bad of [line.replace('{|l|l|}','{|l|l|l|}'),line.replace(' & ','&'),line.replace('[htbp]','[t]'),line+' ',
    line.replace(B+'caption{Popisek tabulky}',B+'caption{a & b}')])
    assert.equal(decodeObject(bad),null,bad);
  const fig={type:'figure',file:'kalibrace.png',width:'0.75',caption:'Kalibrační předloha',placement:'h!'};
  const fline=encodeObject(fig);
  assert.equal(fline,B+'begin{figure}[h!]'+B+'centering'+B+'includegraphics[width=0.75'+B+'textwidth]{obrazky/kalibrace.png}'+B+'caption{Kalibrační předloha}'+B+'end{figure}');
  assert.deepEqual(decodeObject(fline),fig);
  assert.equal(decodeObject(fline.replace('kalibrace.png','../x.png')),null);
  assert.equal(decodeObject(fline.replace('0.75','0.6')),null);
  assert.throws(()=>encodeObject({...fig,file:'a/b.png'}));
});

test('equations: numbered, display, denied commands',()=>{
  const tex=B+'sigma = '+B+'sqrt{'+B+'frac{1}{n-1}}';
  assert.deepEqual(decodeObject(B+'begin{equation}'+tex+B+'end{equation}'),{type:'equation',tex,numbered:true});
  assert.deepEqual(decodeObject(B+'['+tex+B+']'),{type:'equation',tex,numbered:false});
  assert.deepEqual(decodeObject(B+'begin{equation} E = mc^2 '+B+'end{equation}'),{type:'equation',tex:' E = mc^2 ',numbered:true});
  for(const bad of [B+'input{x}','a$b','{a','a}','50%',B+'def'+B+'x{1}','a^^5c',B+'begin{x}','a & b','  '])
    assert.equal(mathOk(bad),false,bad);
  assert.equal(mathOk(B+'alpha + '+B+','+B+'mu'),true);
});

test('plain text escapes',()=>{
  const s='a\\b {c} #1 50 % & $ _ ~ ^';
  assert.equal(decodePlain(encodePlain(s)),s);
  assert.equal(decodePlain(B+'textbf{x}'),null);
  assert.throws(()=>encodePlain('a'+String.fromCharCode(10)+'b'));
});

test('footnote and inline maths inside a paragraph',()=>{
  const src='Text'+B+'footnote{Kamera byla zaostřena ručně '+B+'& rychle.} a $'+B+'alpha^2$ dál '+B+'textbf{tučně}.';
  const doc=decodeInline(src,true);
  assert.ok(doc);
  const kinds=[];doc.firstChild.forEach(n=>kinds.push(n.type.name));
  assert.deepEqual(kinds,['text','footnote','text','math','text','text','text']);
  assert.equal(doc.firstChild.child(1).attrs.text,'Kamera byla zaostřena ručně & rychle.');
  assert.equal(encodeInline(doc,true),src);
  // Not inside formats, not in headings, not empty, maths must be allowed.
  for(const bad of [B+'textbf{a'+B+'footnote{x}}',B+'textbf{$x$}',B+'footnote{}','$'+B+'input{a}$','cena 5$',B+'footnote{'+B+'textbf{x}}'])
    assert.equal(decodeInline(bad,true),null,bad);
  assert.equal(decodeInline('Nadpis $x$',false,false),null);
  // Escaped dollar stays text.
  assert.equal(decodeInline('cena 5'+B+'$',true).firstChild.textContent,'cena 5$');
  const p=wordSchema.node('doc',null,[wordSchema.node('paragraph',null,[wordSchema.text('A'),wordSchema.nodes.math.create({tex:B+'Omega'})])]);
  assert.equal(encodeInline(p),'A$'+B+'Omega$');
});
