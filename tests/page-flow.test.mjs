import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {arrange,fillOf,FLOAT,floatLines,glueOf,listLines,matchPages,pageLines,paginate,startsStillValid} from '../src/page-flow.ts';

// ---- paginate: two real documents (invented Czech text, both templates, compiled with TeX Live 2025) ----
// h0-h3 heading (x2 = two lines, ^ = letters above \topskip), p paragraph, l list with items by commas, m/s formula below a
// long/short line, c text after a formula, ! = \newpage. Lines: "." or "-" (divided word); a number = lines of its footnote.
const DOCS={
  thesis:{height:654.41,starts:[0,35,76,88,104,138,173,192,220,258,299,333,370,375,410,449],
    text:'h0 p.-.-.-.-.-.. p--..-.. m c-.--..... p-. p-..-...-.-. p. p.-.. l.,----.,-.-.,-..,..-.. p--.... p-...--..-... h1 p... !p...-.--.-..-.... h0 p-. p... p....-.---..-..-. s c.-.-. p-. m c..... p. l--..-..,-.....,-.,..,..,-. p... h1 p-.-.... h3 p-. h2 p.-.-.-..-. m c. p... h0 h1 p-.. m c-....-.-.. p...6-. p--.--.. l.,.,.,-. p-.. p.... p-. l.,...,.,....,... p.... p.-. p..-..-......-...... h2 p--...-... m c---.. p..-........ h0 p..-.--.-. h1 p.-.. p--.-.-.-....-... p...... m c. h2 p..--.-...-.-.. h1 p.-.-....... p... p.-1.. h1 p.. h0 h1 p-.-..-.-.... p.. p-.. p-.-...-..... p... p. l.,-.-....,.,.,.-.. p.--.-.... p.3 p-..-.-.-... p..-..--...-...'},
  semester:{height:628.81,starts:[0,39,76,109,149,179,218,251,288,328,364,392,423,461,496,529,560,593],
    text:'h1^ p-.....-.-.. p-.-.... m c...-.-.. p.. p....-...... p. p.... l.,....,....,.-.,.--.. p--.... p....-....-. h1 p--. p-..-....-...-.. h2 p-.. h1^ p-.--.. p.. p--..... p.-.....-..-...-. p.--...-...-.. m c... p... p...-.. h3 p.. h2 p...-.-.-. m c. p-.. h1^ h2 p-.-....-.-.-.-.-. p-.-.-.-.-.. p-....... p. p.--..-.-.. s c..... h1^ p.. m c.-.-. h3 p-.... p..2. p--.-. m c.. p---. h2 p-..--.-.. m c.-. p.--... p---..-.-. m c.. p..-...... p--..-.-......-.. p. p.-..-..--.-.-.. h1 p---..... p--... p--....--3.-.-.-.. p.-..3-.. h1^ p-..--.....-.. p-... !p-..--.... h1^ p.-...-..... h1^ h2 p---. h1^ p.-.--.. p.-...... p...---.-...... p-. h1^ p--.... p.---.-...-..-. p. m c... p-.. p.....-..... h1^ h2 p.-. p-..-..... m c...-.. h2 p.-.. h1^ p.. m c-. p--. p-..-.-. p. l.,-...-.,..,-..,. p-.... p.. s c... h1^ p. h2 p-.-....-..-..-. h1 h2 p..-.-.-.... p... p. h1^ p... p. h1 p.-....'},
};
// Distances between baselines: [space above, line, space below]; the page of the app measures the same from its CSS.
const HEAD={thesis:[[0,26.5,40.94],[18.1,22,13.45],[16.81,18,7.76],[16.81,14.5,7.76]],semester:[null,[18.08,22,11.88],[16.79,18,7.75],[16.79,14.5,7.75]]};
function itemsOf(template,text){
  const par=template==='thesis'?0:6,items=[];let above=null,after=0,shift=0;
  for(const word of text.split(' ')){
    const forced=word[0]==='!',code=word.replace('!',''),kind=code[0];
    if(kind==='h'){
      const level=+code[1],[before,line,below]=HEAD[template][level],role={role:'heading',level:template==='thesis'?level:level-1},down=.3*line-4.35;
      const {stretch,shrink}=glueOf(role,above,template);
      const space=above?.role==='heading'?after-shift:above?.role==='item'?Math.max(13,before):before;
      items.push({kind:'heading',before:space+down+par,stretch,shrink,height:line*(code.includes('x2')?2:1)+(level?0:69.95),depth:.3*line,rise:.7*line,
        top:level?undefined:true,forced:forced||!level,ascent:template==='thesis'?.7*line:code.includes('^')?12.3:undefined});
      above=role;after=below;shift=down;continue;
    }
    if(kind==='m'||kind==='s'){
      const role={role:'formula',short:kind==='s'};
      items.push({kind:'box',before:kind==='s'?0:12,height:20.3,depth:6,...glueOf(role,above,template)});above=role;continue;
    }
    for(const [n,part] of code.slice(1).split(',').entries()){
      const lines=[...part.matchAll(/([.-])(\d*)/g)],role={role:kind==='l'?'item':'paragraph'};
      const space=above?.role==='formula'?(above.short?6.5:12):kind==='l'?(n?10:13+par):(above?.role==='heading'?after-shift:above?.role==='item'?13:0)+par;
      lines.forEach(([,end,note],i)=>items.push({kind:'line',height:14.5,first:!i,last:i===lines.length-1,hyphen:end==='-',note:note?note*12:undefined,
        forced:forced&&!i||undefined,before:i?0:space,...(i?{}:glueOf(role,above,template))}));
      above=role;
    }
  }
  return items;
}

for(const [template,doc] of Object.entries(DOCS)) test('pages of a compiled '+template+' document: every one begins with the same line as in the PDF',()=>{
  assert.deepEqual(paginate(itemsOf(template,doc.text),doc.height),doc.starts);
});

const line=(more={})=>({kind:'line',height:14.5,before:0,...more});
const para=(n,more={})=>Array.from({length:n},(_,i)=>line({first:!i,last:i===n-1,...(i?{}:more)}));
const H=14.5*9+12; // ten lines

test('nothing, one item, exactly full pages',()=>{
  assert.deepEqual(paginate([],H),[]);
  assert.deepEqual(paginate(para(1),H),[0]);
  assert.deepEqual(paginate(para(10),H),[0]);
  assert.deepEqual(paginate(para(11).map(l=>({...l,first:false,last:false})),H),[0,10]);
});
test('space above disappears on top of a page and counts elsewhere',()=>{
  const two=[...para(10),...para(5,{before:40})];
  assert.deepEqual(paginate(two,H),[0,10]);
  assert.equal(Math.round(fillOf(two,[0,10])[1]*10)/10,12+4*14.5);
});
test('a heading stays with the first two lines of its text',()=>{
  const items=[...para(8),{kind:'heading',before:0,height:14.5,ascent:0},...para(4)];
  assert.deepEqual(paginate(items,H),[0,8]);
  const two=[...para(7),{kind:'heading',before:0,height:14.5},{kind:'heading',before:0,height:14.5},...para(4)];
  assert.deepEqual(paginate(two,H),[0,7]);
});
test('no lonely line when the page can stretch; without anything to stretch TeX does leave one',()=>{
  const stretch=[...para(3),...para(3,{stretch:20}),...para(5)]; // the last line would be alone on the next page
  assert.deepEqual(paginate(stretch,H),[0,9]);
  assert.deepEqual(paginate([...para(3),...para(3),...para(5)],H),[0,10]);
});
test('forced pages, chapter with its space, and a box higher than the page',()=>{
  const chapter={kind:'heading',before:30,height:96,depth:8,top:62,forced:true};
  assert.deepEqual(paginate([chapter,...para(2),chapter,...para(2)],H),[0,3]);
  assert.equal(fillOf([chapter,...para(1)],[0])[0]>96,true);
  assert.deepEqual(paginate([...para(3),{kind:'box',before:14,height:400},...para(3)],H),[0,3,4]);
  assert.deepEqual(paginate([...para(3),{kind:'box',before:14,height:90},...para(3)],H),[0,3]);
});
test('footnotes take their place on the page of their mark',()=>{
  const items=para(12).map((l,i)=>i===2?{...l,note:24}:l);
  assert.deepEqual(paginate(items,H),[0,7]);
});
test('page starts from the PDF win, a chapter stays calculated',()=>{
  const items=para(30);
  assert.deepEqual(paginate(items,H,new Map([[0,7],[12,8],[20,9]])),[0,12,20]);      // page 7 is longer than it could be
  assert.deepEqual(paginate(items,H,new Map([[0,7],[25,10]])),[0,10,20,25]);
  const grown=[...para(15),line({first:true,last:true,forced:true})];
  assert.deepEqual(paginate(grown,H,new Map([[0,7],[15,8]])),[0,10,15]);              // the author added text to page 7
  assert.deepEqual(paginate(items,H,new Map([[99,3],[-1,2]])),[0,10,20]);
});
test('starts hold up to a change and again from the next chapter',()=>{
  const starts=[{page:3,block:0,offset:0},{page:4,block:5,offset:30},{page:5,block:9,offset:0},{page:6,block:12,offset:0},{page:7,block:15,offset:4}];
  assert.deepEqual(startsStillValid(starts,[],[0,12]).map(s=>s.page),[3,4,5,6,7]);
  assert.deepEqual(startsStillValid(starts,[6],[0,12]).map(s=>s.page),[3,4,6,7]);
  assert.deepEqual(startsStillValid(starts,[5],[0,12]).map(s=>s.page),[3,6,7]);
  assert.deepEqual(startsStillValid(starts,[12],[0,12]).map(s=>s.page),[3,4,5,6]);
});

// ---- arrange: figures and tables out of the text ----
const float=(height,more={})=>({kind:'box',height,before:14,depth:0,stretch:4,shrink:4,...more});
const FREE={before:0,stretch:1,shrink:0},P40=12+14.5*39; // forty lines
const pagesFor=(items,floats,H=P40,known)=>{const a=arrange(items,H,known,floats);return {...a,pages:a.starts.map((from,k)=>a.order.slice(from,a.starts[k+1]))}};
const lines=(from,to)=>Array.from({length:to-from+1},(_,i)=>from+i);
const plain=n=>para(n).map(l=>({...l,first:false,last:false}));

test('without floats the pages are those of paginate, in the order of the text',()=>{
  const items=[...para(30),...para(30)],a=arrange(items,P40);
  assert.deepEqual(a.starts,paginate(items,P40));assert.deepEqual(a.order,lines(0,59));assert.equal(a.moved.size,0);
});
test('a float the PDF has on top of the next page: the text goes on, the float opens that page',()=>{
  const items=[...plain(20),float(145),...plain(45)],{pages,moved,freed}=pagesFor(items,[{at:20,height:145,place:{slot:'top',later:1},free:FREE}]);
  assert.deepEqual(pages,[[...lines(0,19),...lines(21,40)],[20,...lines(41,65)]]);
  assert.deepEqual([...moved],[[20,'top']]);assert.deepEqual([...freed],[[21,FREE]]);
});
test('at the foot, on top of its own page, and on a page of floats',()=>{
  const items=[...plain(20),float(130.5),...plain(45)],at=(slot,later)=>pagesFor(items,[{at:20,height:130.5,place:{slot,later},free:FREE}]).pages;
  // 130.5 + 20 pt take the place of eleven lines.
  assert.deepEqual(at('bottom',0),[[...lines(0,19),...lines(21,29),20],lines(30,65)]);
  assert.deepEqual(at('top',0),[[20,...lines(0,19),...lines(21,29)],lines(30,65)]);
  assert.deepEqual(at('page',1),[[...lines(0,19),...lines(21,40)],[20],lines(41,65)]);
});
test('two floats on top of one page, and a known page of the PDF wins',()=>{
  const items=[...plain(20),float(100),float(100),...plain(60)],floats=[20,21].map(at=>({at,height:100,place:{slot:'top',later:1},free:FREE}));
  assert.deepEqual(pagesFor(items,floats).pages,[[...lines(0,19),...lines(22,41)],[20,21,...lines(42,65)],lines(66,81)]);
  assert.deepEqual(pagesFor(items,floats,P40,new Map([[0,1],[41,2],[64,3]])).pages,[[...lines(0,19),...lines(22,40)],[20,21,...lines(41,63)],lines(64,81)]);
});
test('a heading goes to the next page, the float under it stays on this one, and the notes of the page go with the heading',()=>{
  const head={kind:'heading',height:14.5,depth:0,before:18,stretch:5,shrink:1},under={before:8,stretch:1,shrink:0},items=[...plain(28),head,float(80),...plain(40)];items[5]={...items[5],note:12};
  const want=[[29,...lines(0,27)],[28,...lines(30,66)]],place=(p,known)=>pagesFor(items,[{at:29,height:80,place:p,free:under}],P40,known);
  // 80 + 20 pt over 28 lines and a note leave no room for a line under the heading.
  const before=place({ask:'tbp',kind:'figure'});
  assert.deepEqual(before.pages.slice(0,2),want);assert.deepEqual([...before.noted],[[5,28]]);
  // The PDF has it so: with the start of the next page known, and without it.
  assert.deepEqual(place({slot:'top',later:-1},new Map([[0,1],[28,2]])).pages.slice(0,2),want);
  assert.deepEqual(place({slot:'top',later:-1}).pages[0],want[0]);
  // A float page between them.
  assert.deepEqual(place({slot:'page',later:-1},new Map([[0,1],[28,3]])).pages.slice(0,3),[lines(0,27),[29],want[1]]);
});
test('no figure from above goes past \\FloatBarrier',()=>{
  const at=(ask,height)=>{const items=[...plain(20),float(height),...plain(8),...plain(30).map((l,i)=>i?l:{...l,barrier:true})];return pagesFor(items,[{at:20,height,place:{ask,kind:'figure'},free:FREE}]).pages};
  // One that waits ends the page and stands over the text on the next one, or on a page of its own when it may not; one at the foot ends the page as well.
  assert.deepEqual(at('t',330),[[...lines(0,19),...lines(21,28)],[20,...lines(29,43)],lines(44,58)]);
  assert.deepEqual(at('p',200),[[...lines(0,19),...lines(21,28)],[20],lines(29,58)]);
  assert.deepEqual(at('b',100),[[...lines(0,19),...lines(21,28),20],lines(29,58)]);
  // Nothing waits: the text goes on.
  assert.deepEqual(at('t',100),[[20,...lines(0,19),...lines(21,31)],lines(32,58)]);
});
test('a figure right under another one leaves: the text stands by the caption of the one that stays',()=>{
  // The first caption reaches 2.33 pt under its line, the second one does not.
  const items=[...plain(20),float(100),float(100),...plain(45)];items[22].before=11.5;
  const run=(reach=[2.33,0])=>pagesFor(items,[{at:20,height:100,place:{ask:'h',kind:'figure'},free:FREE,reach:reach[0]},{at:21,height:100,place:{ask:'t',kind:'figure'},free:FREE,reach:reach[1]}]);
  const {moved,freed}=run();
  assert.deepEqual([...moved],[[21,'top']]);assert.equal(freed.get(22)?.before,11.5+2.33);
  assert.deepEqual([...run([undefined,0]).freed],[],'a table: nobody has measured that');
});
test('what LaTeX has on the page when it meets a float has the depth of the text above it',()=>{
  // 40 lines a page; 22 lines, the float and \intextsep fill it up to 5 pt, the depth of the last line (row.before 19 instead of 14) takes them.
  const at=before=>{const items=[...plain(22),float(P40-(12+21*14.5)-14-5,{before}),...plain(45)];return [...pagesFor(items,[{at:22,height:items[22].height,place:{ask:'h',kind:'figure'},free:FREE}]).moved.values()]};
  assert.deepEqual(at(14),[]);assert.deepEqual(at(21),['top']);
});
test('a chapter puts out the floats that still wait',()=>{
  const items=[...plain(20),float(400),...plain(5),...para(3,{forced:true,top:false})];
  assert.deepEqual(pagesFor(items,[{at:20,height:400,place:{slot:'top',later:1},free:FREE}]).pages,[[...lines(0,19),...lines(21,25)],[20],[26,27,28]]);
});
test('so does \\clearpage, \\newpage does not',()=>{
  const at=(end,place)=>{const items=[...plain(20),float(400),...plain(5),...para(3,{forced:true,...end})];return pagesFor(items,[{at:20,height:400,place,free:FREE}]).pages};
  // Known from the PDF (another page then, the text above has changed since), and without one.
  for(const place of [{slot:'top',later:1},{slot:'top',later:2},{ask:'t',kind:'figure'}])
    assert.deepEqual(at({clear:true},place),[[...lines(0,19),...lines(21,25)],[20],[26,27,28]],JSON.stringify(place));
  assert.deepEqual(at({},{slot:'top',later:1}),[[...lines(0,19),...lines(21,25)],[20,26,27,28]]);
});
test('without a PDF the options decide as in LaTeX, and where nobody can say the float stays',()=>{
  const at=(ask,height,above=20)=>{const items=[...plain(above),float(height),...plain(45)];return pagesFor(items,[{at:above,height,place:{ask,kind:'figure'},free:FREE}])};
  const where=(...x)=>{const {pages,moved}=at(...x),i=x[2]??20;return [pages.findIndex(p=>p.includes(i))+1,moved.get(i)??'here']};
  assert.deepEqual(where('htbp',145),[1,'here']);
  assert.deepEqual(where('tbp',145),[1,'top']);
  assert.deepEqual(where('b',145),[1,'bottom']);
  assert.deepEqual(where('b',200),[3,'page']);        // over .3 of the page: only \clearpage at the end puts it out
  assert.deepEqual(where('htbp',280),[2,'top']);      // does not fit under the text any more
  assert.deepEqual(where('h',280),[2,'top']);         // LaTeX makes [ht] of it
  assert.deepEqual(where('htbp',280,39),[2,'top']);
  assert.deepEqual(where('p',300),[2,'page']);        // over .5 of the page
  assert.deepEqual(where('tbp',450),[2,'page']);
  assert.deepEqual(where('!t',450,2),[1,'top']);      // ! forgets the .7 of the page
  const left=P40-(12+14.5*19+.3*14.5)-FLOAT.inside;     // with the depth of the last line, as LaTeX counts
  assert.deepEqual(where('htbp',left-FLOAT.sure+.1),[1,'here']);
  assert.deepEqual(where('htbp',left+FLOAT.sure-.1),[1,'here']);
  assert.deepEqual(where('htbp',left+FLOAT.sure+.1),[2,'top']);
});
test('above a long table nothing on the page shrinks any more',()=>{
  // Two lines and a gap that may shrink by 8; after the last row the page is 3 points too full.
  const page=(stiff)=>[...plain(2),{kind:'box',height:40,before:12,stretch:4,shrink:8,...stiff?{stiff,within:0}:{}},...Array.from({length:9},()=>({kind:'box',height:15,before:0,penalty:-51,...stiff?{within:0}:{}}))];
  const full=fillOf(page(false),[0,7])[0];
  assert.equal(paginate(page(false),full-3)[1],7);
  assert.equal(paginate(page(true),full-3)[1],6);
  assert.equal(paginate(page(true),full)[1],7);
});
// A long table under two lines: its head (30), rows of 15 with \\hline, and what closes it.
const long=(rows,{foot=0,need,end=[],below=2}={})=>[...plain(2),{kind:'box',height:30,before:12,stretch:4,shrink:4,stiff:true,within:foot,...need===undefined?{}:{need}},
  ...Array.from({length:rows},(_,i)=>({kind:'box',height:15,before:0,penalty:i?-51:10000,within:foot,head:30})),...end,...plain(below)];
const upTo=(items,n)=>fillOf(items,[0,n])[0];
test('a page of a long table keeps the place for its foot',()=>{
  // Three lines are the head and two rows; the page is as high as the first eight rows.
  const goal=upTo(long(12),11);
  assert.equal(paginate(long(12),goal)[1],11);
  assert.equal(paginate(long(12,{foot:15}),goal)[1],10);
  assert.equal(paginate(long(12,{foot:16}),goal)[1],9);
});
test('a long table whose head and first row do not fit begins on the next page',()=>{
  const goal=upTo(long(6),3)+20;
  assert.equal(paginate(long(6,{need:15}),goal)[1]>3,true);
  assert.equal(paginate(long(6,{need:25}),goal)[1],2);
});
test('text that no longer fits above a long table goes to the next page, not all of it stays above',()=>{
  const items=[...plain(10),...long(6,{need:15}).slice(2)],goal=upTo(items,10);
  assert.equal(paginate(items,goal)[1],10);
  assert.ok(paginate(items,goal-6)[1]<10,'less than all lines on a lower page: '+paginate(items,goal-6)[1]);
});
test('an \\endlastfoot higher than the foot goes to the next page alone when it does not fit',()=>{
  const last=height=>long(6,{foot:15,end:[{kind:'box',height,before:0,penalty:10000,within:15,closes:true}]}),goal=upTo(last(15),10);
  assert.equal(paginate(last(15),goal)[1]>=10,true);
  assert.equal(paginate(last(30),goal)[1],9);
});
test('the last \\hline of a long table may open the next page',()=>{
  const items=long(6,{end:[{kind:'box',height:0,before:0,penalty:-51,head:12}],below:20});
  assert.equal(paginate(items,upTo(items,9))[1],9);
  assert.equal(items[9].height,0);
});
test('nothing stands above a chapter on its page, only [!t] does',()=>{
  const items=[{kind:'heading',height:90,before:0,top:true,forced:true},...para(8,{penalty:10000}),float(120),...plain(60)],at=ask=>pagesFor(items,[{at:9,height:120,place:{ask,kind:'figure'},free:FREE}]).pages.findIndex(p=>p.includes(9))+1;
  assert.equal(at('t'),2);assert.equal(at('tb'),1);assert.equal(at('!t'),1);
});
test('a float waits for the one of its kind before it',()=>{
  const items=[...plain(20),float(300),...plain(3),float(60),...plain(60)];
  const page=kinds=>{const {pages}=pagesFor(items,[20,24].map((at,k)=>({at,height:items[at].height,place:{ask:'tbp',kind:kinds[k]},free:FREE})));return [20,24].map(i=>pages.findIndex(p=>p.includes(i))+1)};
  assert.deepEqual(page(['figure','figure']),[2,2]);  // the first one makes a page of floats (over .5), the other goes with it
  assert.deepEqual(page(['figure','table']),[2,1]);
});

// ---- matchPages ----
const S='měření,zařízení,konstrukce,výsledek,materiál,vlákno,povrch,teplota,vzorek,laboratoř,postup,výpočet,odchylka,nejistota,dílna,nástroj,tkanina,simulace,převodovka,hřídel,ložisko,pevnost,pružina,motor,snímač,signál,napětí,izolace,podnik,rozpočet,dotazník,učitel,zahrada,střecha,osvětlení,office,fluid,difference'.split(',');
const V='ukazuje,ovlivňuje,popisuje,doplňuje,vyžaduje,umožňuje,zhoršuje,zlepšuje,potvrzuje,vyvrací,nahrazuje,porovnává,sleduje,omezuje'.split(',');
const A='nový,původní,přesnější,jednoduchý,obvyklý,opakovaný,dlouhodobý,průměrný,neočekávaný,teoretický,ověřený,předběžný,automatizovaný,mechanický,tepelný'.split(',');
function writer(seed){
  const rnd=()=>{seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296};
  const pick=a=>a[Math.floor(rnd()*a.length)];
  const sentence=()=>{const s=[pick(A),pick(S),pick(V),pick(A),pick(S),'a',pick(A),pick(S)].join(' ')+(rnd()<.15?' <<'+pick(A)+' '+pick(S)+'>>':'')+(rnd()<.15?' o '+Math.floor(rnd()*90)+',5 %':'')+(rnd()<.1?' -- '+pick(A):'')+'.';return s[0].toUpperCase()+s.slice(1)};
  return {rnd,pick,para:n=>Array.from({length:n},sentence).join(' '),title:()=>{const s=pick(A)+' '+pick(S)+' '+pick(A)+' '+pick(S);return s[0].toUpperCase()+s.slice(1)}};
}
const typeset=text=>text.replace(/<</g,'„').replace(/>>/g,'“').replace(/--/g,'–').replace(/ffi/g,'ﬃ').replace(/ff/g,'ﬀ').replace(/fl/g,'ﬂ');
/** Lines of about 80 letters with divided words. */
function broken(text){
  const out=[];let row='';
  for(const word of typeset(text).split(' ')){
    if((row+' '+word).length>80&&row){
      if(word.length>7&&/^\p{L}+$/u.test(word)){out.push(row+' '+word.slice(0,4)+'-');row=word.slice(4);continue}
      out.push(row);row='';
    }
    row+=(row?' ':'')+word;
  }
  return row?[...out,row]:out;
}
/** A PDF of `flow`: pages of 30 lines with a header, footnotes, title page, contents and bibliography, and the true starts. */
function pdfOf(blocks,{notes=false}={}){
  const pages=[['Bakalářská práce','Ukázka','Liberec 2026']],starts=[],toc=['Obsah'];let page=null,room=0,foot=[];
  const open=()=>{if(page)page.push(...foot,String(pages.length));foot=[];page=['Technická ukázka'];pages.push(page);room=30};
  const body=[];
  for(const b of blocks){const rows=b.head?[(b.no??'')+' '+typeset(b.text)]:broken(b.text);let at=0;const letters=s=>s.normalize('NFKD').replace(/\P{L}/gu,'').length;for(const r of rows){body.push({r:r.trim(),b,at});at+=letters(r)}if(b.head)toc.push((b.no??'')+' '+b.text+' . . . . . 7')}
  pages.push(toc);
  for(const row of body){
    if(!page||!room||row.b.chapter){open();starts.push({page:pages.length,block:row.b.block,at:row.at})}
    page.push(row.r);room--;
    if(notes&&room===20)foot.push('1Poznámka pod čarou, která '+typeset(row.b.text.slice(0,30))+' jen vysvětluje.');
  }
  page.push(...foot,String(pages.length));
  pages.push(['Technická ukázka','Použitá literatura','[1] SMYŠLENÝ, Autor. Kniha. Liberec, 2026.','[2] JINÝ, Autor. Článek. 2025.',String(pages.length+1)]);
  return {pages:pages.map((lines,i)=>({page:i+1,lines})),starts};
}
const lettersBefore=(text,offset)=>text.slice(0,offset).normalize('NFKD').replace(/\P{L}/gu,'').length;
function book(seed,chapters=4,paragraphs=14){
  const w=writer(seed),blocks=[];let no=0;
  for(let c=1;c<=chapters;c++){
    blocks.push({block:blocks.length,text:w.title(),head:true,chapter:true,no:c});
    for(let p=1;p<=paragraphs;p++){if(p%5===0)blocks.push({block:blocks.length,text:w.title(),head:true,no:c+'.'+ ++no});blocks.push({block:blocks.length,text:w.para(1+Math.floor(w.rnd()*8))})}
  }
  return blocks;
}
const check=(m,truth,flow)=>{
  const text=new Map(flow.map(f=>[f.block,f.text]));let right=0,wrong=[];
  for(const s of m.starts){const t=truth.find(x=>x.page===s.page);if(t&&t.block===s.block&&t.at===lettersBefore(text.get(s.block),s.offset))right++;else wrong.push([s,t])}
  return {right,wrong,all:truth.length};
};

test('every page of an unchanged text is found, the pages of the template are named',()=>{
  for(const notes of [false,true])for(const seed of [1,2,3]){
    const blocks=book(seed),{pages,starts}=pdfOf(blocks,{notes}),m=matchPages(pages,blocks),r=check(m,starts,blocks);
    assert.deepEqual(r.wrong,[]);assert.equal(r.right,r.all);
    assert.deepEqual(m.unmatched,[1,2,pages.length]);
    assert.deepEqual(m.made.map(x=>[x.kind,x.from,x.to,x.shared]),[['title',1,1,false],['contents',2,2,false],['bibliography',pages.length,pages.length,false]]);
    assert.equal(m.made[0].before,0);assert.equal(m.made[2].after,blocks.length-1);assert.equal(m.made[2].before,Infinity);
  }
});
test('pages of a long table: the caption and the head printed again are no running header, rows of numbers are found by their digits',()=>{
  const words=['měď','hliník','olovo','cín','zinek','nikl','titan','železo','stříbro','zlato','platina','hořčík'],row=n=>words[n%12]+' '+words[(n*5+3)%12]+' '+(100+n*7),head='Kov Příměs Hodnota',cap='Přehled naměřených hodnot';
  const text='Odstavec nad tabulkou popisuje, jak se vzorky připravily a co se na nich měřilo.',under='Odstavec pod tabulkou hodnotí, které kovy vyšly nejlépe a proč.';
  const rows=[...Array(12)].map((_,n)=>row(n)),flow=[{block:0,text},{block:1,text:cap},{block:2,text:head},...rows.map((r,i)=>({block:3+i,text:r})),{block:20,text:under}];
  const pages=[{page:1,lines:[text,'Tabulka 1: '+cap,head,...rows.slice(0,5),'1']},{page:2,lines:['Tabulka 1: '+cap,head,...rows.slice(5,10),'2']},{page:3,lines:['Tabulka 1: '+cap,head,...rows.slice(10),under,'3']}];
  assert.deepEqual(matchPages(pages,flow).starts.map(x=>[x.page,x.block,x.offset]),[[1,0,0],[2,8,0],[3,13,0]]);
  // The table begins on top of a page: that page begins at its caption, not at its first row.
  const next=[{page:1,lines:[text,'1']},{page:2,lines:['Tabulka 1: '+cap,head,...rows.slice(0,6),'2']},{page:3,lines:['Tabulka 1: '+cap,head,...rows.slice(6),under,'3']}];
  assert.deepEqual(matchPages(next,flow).starts.map(x=>[x.page,x.block,x.offset]),[[1,0,0],[2,1,0],[3,9,0]]);
  // Nothing but digits: no letter says where the page begins.
  const digits=[...Array(12)].map((_,n)=>(1013+n*37)+' '+(2408+n*53)),numbers=[{block:0,text},...digits.map((t,i)=>({block:1+i,text:t})),{block:20,text:under}];
  assert.deepEqual(matchPages([{page:1,lines:[text,...digits.slice(0,7),'1']},{page:2,lines:[...digits.slice(7),'2']},{page:3,lines:[under,'3']}],numbers).starts.map(x=>[x.page,x.block]),[[1,0],[2,8],[3,20]]);
});
test('numbers, citations and formulas may differ',()=>{
  const blocks=book(4),{pages,starts}=pdfOf(blocks),flow=blocks.map((b,i)=>({block:b.block,text:b.text.replace(/\d+,5/g,'?')+(b.head||i%3?'':' [Novák 2020]')}));
  const r=check(matchPages(pages,flow),starts,flow);
  assert.deepEqual(r.wrong,[]);assert.ok(r.right>=r.all-2,r.right+'/'+r.all);
});
test('text changed since the compile: no wrong page, most of them found',()=>{
  for(const seed of [5,6,7]){
    const w=writer(seed*31),blocks=book(seed),{pages,starts}=pdfOf(blocks,{notes:true});
    const flow=blocks.filter(b=>b.head||w.rnd()>.07).flatMap(b=>w.rnd()<.07?[{block:b.block-.5,text:w.para(3)},b]:[b]).map(({block,text})=>({block,text}));
    const kept=starts.filter(s=>flow.some(f=>f.block===s.block)),m=matchPages(pages,flow);
    const wrong=check(m,starts,flow).wrong.filter(([,t])=>flow.some(f=>f.block===t.block));
    assert.deepEqual(wrong,[]);assert.ok(m.starts.length>=kept.length*.9,m.starts.length+'/'+kept.length);
  }
});
test('the same paragraph several times: what cannot be told apart is not guessed',()=>{
  const w=writer(8),same=w.para(14),blocks=[w.title(),w.para(9),...Array(9).fill(same),w.para(9)].map((text,block)=>({block,text,head:!block,chapter:!block}));
  const {pages,starts}=pdfOf(blocks);
  const all=check(matchPages(pages,blocks),starts,blocks);assert.deepEqual(all.wrong,[]);assert.equal(all.right,all.all);
  const more=[...blocks.slice(0,6),{block:5.5,text:same},...blocks.slice(6)],m=matchPages(pages,more); // one more was pasted
  assert.ok(m.starts.every(s=>s.block<2||s.block>=10));assert.ok(m.unmatched.length>3);
});
test('a text that has nothing to do with the PDF matches nothing',()=>{
  const {pages}=pdfOf(book(9)),flow=book(10);
  const m=matchPages(pages,flow);assert.deepEqual(m.starts,[]);assert.equal(m.unmatched.length,pages.length);
  assert.ok(!m.made.some(x=>x.from>2&&x.kind==='other'),'changed pages are not pages of the template');
  assert.deepEqual(matchPages([],flow),{starts:[],unmatched:[],made:[]});assert.deepEqual(matchPages(pages,[]).starts,[]);
});
test('a formula that opens a page is found by the letters above its paragraph',()=>{
  const fill=seed=>writer(seed).para(12),flow=[{block:0,text:fill(11)},{block:1,text:''},{block:2,text:fill(12)}],start=top=>matchPages([{page:1,lines:broken(fill(11))},{page:2,lines:[...top,...broken(fill(12))]}],flow).starts[1];
  assert.deepEqual([start(['F = ma (1.1)']).block,start(['F = ma (1.1)']).offset],[1,0]);
  // Without them nobody knows on which of the two pages it is.
  assert.equal(start([]).block,2);
});
test('the page begins with its first text, not with what has no letters above it',()=>{
  const ABOVE='Text nad seznamem popisuje, jak se vzorky připravily a co se na nich měřilo.',HEAD='Doplňující podklady k práci',UNDER='Sem patří přílohy, které by v textu práce překážely.';
  const start=(lines,flow)=>matchPages([{page:1,lines:[ABOVE,'1']},{page:2,lines:[...lines,'2']}],flow.map((t,block)=>({block,...(typeof t==='string'?{text:t}:t)}))).starts.map(s=>[s.page,s.block]);
  // The letter of an appendix and the formula at the start of a sentence stand on the line of the text.
  assert.deepEqual(start(['A '+HEAD,UNDER],[ABOVE,'\n','',{text:HEAD,heading:true},UNDER]),[[1,0],[2,3]]);
  assert.deepEqual(start(['F '+UNDER],[ABOVE,'',UNDER]),[[1,0],[2,2]]);
  // A formula on a line of its own opens the page; a table in an item above it has its words, they tell where it is.
  assert.deepEqual(start(['a + b = c',UNDER],[ABOVE,'\n',UNDER]),[[1,0],[2,1]]);
  assert.deepEqual(start(['a + b = c',UNDER],[ABOVE,{text:'\n',table:true},'\n',UNDER]),[[1,0],[2,2]]);
  assert.deepEqual(start(['Příloha A',HEAD,UNDER],[ABOVE,{text:'\n',table:true},{text:HEAD,heading:true},UNDER]),[[1,0],[2,2]]);
});
test('a page between two numbers, a divided word, quotes and a dash on top of a page',()=>{
  const fill=seed=>writer(seed).para(12),two=(a,b)=>[{page:1,lines:broken(fill(11)).concat(a)},{page:2,lines:[b].concat(broken(fill(12)))}];
  const at=(a,b,text)=>{const flow=[{block:0,text:fill(11)},{block:1,text:text+' '+fill(12)}];const s=matchPages(two(a,b),flow).starts[1];return s&&s.block===1?s.offset:s};
  assert.equal(at('Hmotnost byla celkem 12','15 gramů u všeho','Hmotnost byla celkem 12 15 gramů u všeho'),24);
  assert.equal(at('Celkem se potvrdila před-','pokládaná závislost','Celkem se potvrdila předpokládaná závislost'),24);
  assert.equal(at('Autor zde uvádí pojem','„volný konec“ vlákna','Autor zde uvádí pojem ,,volný konec\'\' vlákna'),22);
  assert.equal(at('Autor zde uvádí pojem','– volný konec vlákna','Autor zde uvádí pojem -- volný konec vlákna'),22);
});
test('contents on the page of the text, lists, English names, a running header',()=>{
  const b=book(12,1,14),rows=b.flatMap(x=>x.head?[x.no+' '+x.text]:broken(x.text));
  const pages=[{page:1,lines:['Contents 1','Contents','1 '+b[0].text+' 1','1.1 '+b[5].text+' . . . . 2','List of Figures','1 Some picture . . . . . 2','List of Tables','1 Some table . . . . . 2',...rows.slice(0,20)]},
    {page:2,lines:['1 '+b[0].text+' 2',...rows.slice(20,40)]},{page:3,lines:['1 '+b[0].text+' 3',...rows.slice(40),'References','[1] AUTHOR, A. Book. 2026.','[2] OTHER, B. Paper. 2025.']}];
  const m=matchPages(pages,b);
  assert.deepEqual(m.starts.map(s=>s.page),[1,2,3]);assert.deepEqual([m.starts[0].block,m.starts[0].offset],[0,0]);
  assert.deepEqual(m.made.map(x=>[x.kind,x.from,x.fromLine,x.toLine,x.shared]),[['contents',1,1,4,true],['figures',1,4,6,true],['tables',1,6,8,true],['bibliography',3,rows.length-39,rows.length-36,true]]);
});
// ---- papers of a few words, and lists of literature of every style (real lines of compiled papers) ----
const TITLE=['SEMESTRÁLNÍ PRÁCE','Modelování a simulace','Semestrální práce','Autor práce Ukázkový autor','Datum 20. října 2026','Technická univerzita v Liberci Liberec • 2026'];
const report=(...pages)=>[{page:1,lines:TITLE},...pages.map((lines,i)=>({page:i+2,lines:[...lines,'Technická univerzita v Liberci','Studentská 1402/2, 461 17 Liberec 1 | www.tul.cz '+(i+1)+' / '+pages.length],foot:2}))];
const flowOf=(...texts)=>texts.map((text,block)=>({block,text}));
const partsOf=(pages,flow,hints)=>matchPages(pages,flow,hints).made.filter(x=>x.kind!=='other').map(x=>[x.kind,x.from,x.to,x.fromLine]);
test('a report of a few words: its page is found and is no page of the template',()=>{
  const m=matchPages(report(['1 Úvod','Zkouším psát.']),flowOf('Úvod','Zkouším psát.'),{front:1});
  assert.deepEqual(m.starts,[{page:2,block:0,offset:0}]);assert.deepEqual(m.unmatched,[1]);assert.deepEqual(m.made.map(x=>[x.kind,x.from,x.to]),[['title',1,1]]);
  const two=matchPages(report(['1 Úvod','Píšu první.'],['2 Závěr','Hotovo.']),flowOf('Úvod','Píšu první.','Závěr','Hotovo.'),{front:1});
  assert.deepEqual(two.starts.map(s=>[s.page,s.block]),[[2,0],[3,2]]);
  // The page has more than the text knows: the cells of a table without a caption.
  assert.deepEqual(matchPages(report(['1 Měření','Vzorek Tvrdost obrobku Drsnost','Ocel konstrukční hodně 12','Vyhovuje celá řada vzorků.']),flowOf('Měření','Vyhovuje celá řada vzorků.'),{front:1}).starts.map(s=>[s.page,s.block]),[[2,0]]);
});
test('a page with only a figure and the list of literature is no page of floats',()=>{
  const flow=[...flowOf('Měření','Dlouhý odstavec práce, který stojí na první straně textu nad obrázkem.'),{block:2,text:'Průběh ohřevu chladiče',float:{number:'Obrázek 1',caption:'Průběh ohřevu chladiče'}}];
  const at=(...last)=>matchPages(report(['1 Měření',flow[1].text],last),flow,{front:1}).floats.map(f=>[f.page,f.slot,f.later]);
  assert.deepEqual(at('Obrázek 1: Průběh ohřevu chladiče','Reference','[1] Vít Kolář. Chlazení elektroniky v praxi. 2020.'),[[3,'top',1]]);
  assert.deepEqual(at('Reference','[1] Vít Kolář. Chlazení elektroniky v praxi. 2020.','Obrázek 1: Průběh ohřevu chladiče'),[[3,'bottom',1]]);
  assert.deepEqual(at('Obrázek 1: Průběh ohřevu chladiče'),[[3,'page',1]]);
});
test('captions with formulas and citations are found by the words between them',()=>{
  const text='Dlouhý odstavec práce, který stojí na první straně textu nad obrázkem a má dost písmen.',cap=(number,caption)=>({text:caption,float:{number,caption}});
  const at=(caps,...last)=>{const flow=[...flowOf('Měření',text),...caps.map((c,i)=>({block:i+2,...c}))];return floatLines(report(['1 Měření',text],last),flow).slice(2).map(m=>m&&[m.page,m.from,m.to])};
  // "\n" is a formula: near the beginning, twice at the very beginning, and nothing but formulas.
  assert.deepEqual(at([cap('Obrázek 1','Závislost napětí \n na poměrném prodloužení \n pro tři různé rychlosti zatěžování \n')],'Obrázek 1: Závislost napětí σ na poměrném prodlou-','žení ε pro tři různé rychlosti zatěžování [3]','Text pod obrázkem.'),[[2,0,2]]);
  assert.deepEqual(at([cap('Obrázek 1','\n-\n charakteristika diody')],'Obrázek 1: U-I charakteristika diody'),[[2,0,1]]);
  assert.deepEqual(at([cap('Obrázek 2','\n'),cap('Obrázek 1','\n')],'Obrázek 1: R1','Obrázek 2: F = m a'),[[2,1,2],[2,0,1]]);
  // The words behind the formula say which of two it is; the same words twice are told by the number.
  assert.deepEqual(at([cap('Obrázek 7','Průběh síly \n při ohybu'),cap('Obrázek 8','Průběh síly \n při tahu')],'Obrázek 1: Průběh síly F při tahu','Obrázek 2: Průběh síly F při ohybu'),[[2,1,2],[2,0,1]]);
  assert.deepEqual(at([cap('Obrázek 1','Odpor \n'),cap('Obrázek 2','Odpor \n')],'Obrázek 2: Odpor R','Obrázek 1: Odpor Q'),[[2,1,2],[2,0,1]]);
  // A few letters under another number, and a formula whose number belongs to words of another caption, are not it.
  assert.deepEqual(at([cap('Obrázek 3','\n a \n')],'Obrázek 1: Rychlost a síla'),[null]);
  assert.deepEqual(at([cap('Obrázek 1','\n'),cap('Obrázek 2','Průběh ohřevu chladiče')],'Obrázek 1: Průběh ohřevu chladiče'),[null,[2,0,1]]);
});
test('a figure on the page before the heading right above it',()=>{
  const text='Dlouhý odstavec práce, který stojí na první straně textu nad obrázkem a má dost písmen.',below='Další odstavec, který stojí pod nadpisem na další straně a obrázek je před ním.',cap='Obrázek 1: Průběh ohřevu chladiče';
  const flow=(heading)=>[...flowOf('Měření',text,'Průběh zkoušek'),{block:3,text:'Průběh ohřevu chladiče',float:{number:'Obrázek 1',caption:'Průběh ohřevu chladiče'}},{block:4,text:below}].map((t,i)=>i===0||i===2&&heading?{...t,heading:true}:t);
  const at=(flow,...pages)=>matchPages(report(...pages),flow,{front:1}).floats.map(f=>[f.page,f.slot,f.later]);
  assert.deepEqual(at(flow(true),[cap,'1 Měření',text],['1.1 Průběh zkoušek',below]),[[2,'top',-1]]);
  assert.deepEqual(at(flow(true),['1 Měření',text,cap],['1.1 Průběh zkoušek',below]),[[2,'bottom',-1]]);
  // Under a paragraph, and in the middle of a page, it cannot be so.
  assert.deepEqual(at(flow(false),[cap,'1 Měření',text],['1.1 Průběh zkoušek',below]),[]);
});
test('a figure beside the list of literature: between it and the text, under it, and on top of the page where the list goes on',()=>{
  const text='Dlouhý odstavec práce, který stojí na první straně textu nad obrázkem a má dost písmen.',flow=[...flowOf('Měření',text),{block:2,text:'Průběh ohřevu chladiče',float:{number:'Obrázek 1',caption:'Průběh ohřevu chladiče'}}],cap='Obrázek 1: Průběh ohřevu chladiče',one='[1] Vít Kolář. Chlazení elektroniky v praxi. 2020.',two='[2] Jan Novák. Měření teploty. 2021.';
  const at=(...pages)=>{const m=matchPages(report(...pages),flow,{front:1});return [m.floats.map(f=>[f.page,f.slot,f.later]),m.made.filter(x=>x.kind==='bibliography').map(x=>[x.from,x.to,x.floats])]};
  assert.deepEqual(at(['1 Měření',text,cap,'Reference',one]),[[[2,'here',0]],[[2,2,[{page:2,from:2,to:3}]]]]);
  assert.deepEqual(at(['1 Měření',text,'Reference',one,cap]),[[[2,'bottom',0]],[[2,2,[{page:2,from:4,to:5}]]]]);
  assert.deepEqual(at(['1 Měření',text,'Reference',one],[cap,two]),[[[3,'top',1]],[[2,3,[{page:3,from:0,to:1}]]]]);
});
test('the lines of a list without the figures and the notes that stand on its page',()=>{
  const page=(...lines)=>lines.map(([text,y,size=12])=>({text,x:70,y,size})),of=(lines,floats=[],heading=true,from=0)=>{const {from:a,to:b}=listLines(lines,from,lines.length,floats,heading,12);return [a,b]};
  const list=[['Reference',100,17.2],['[1] Vít Kolář. Chlazení.',130],['[2] Jan Novák. Měření',145],['teploty. 2021.',159]];
  assert.deepEqual(of(page(...list)),[0,4]);
  assert.deepEqual(of(page(...list,['1 Poznámka pod čarou, která má',740,10],['dva řádky.',752,10])),[0,4]);
  assert.deepEqual(of(page(...list,['Obrázek 1: Graf',700]),[{from:4,to:5}]),[0,4]);
  assert.deepEqual(of(page(['Tabulka 1: Hodnoty',90],['a b',105],...list.slice(1)),[{from:0,to:2}],false),[2,5]);
  // Both: the notes stand above what is at the foot of the page.
  assert.deepEqual(of(page(...list,['2 Poznámka.',640,10],['Obrázek 1: Graf',760]),[{from:5,to:6}]),[0,4]);
  // A list in small letters, a small address at its end and numbers of the sources are no notes.
  assert.deepEqual(of(page(['Reference',100,17.2],['1. Vít Kolář.',130,10],['2. Jan Novák.',142,10],['3. Petr.',170,10])),[0,4]);
  assert.deepEqual(of(page(...list,['https://www.tul.cz/a',174,10])),[0,5]);
  assert.deepEqual(of(page(...list,['3 (2021), s. 5.',173,10])),[0,5]);
});
test('pages without a word to compare are still not more title pages than the template makes',()=>{
  for(const [lines,flow] of [[['1 Úvod'],['Úvod']],[['1 Rok 2026','12 + 5 = 17.'],['Rok 2026','12 + 5 = 17.']],[['F x','1 12','2 7','Ano.'],['Data F x 1 12 2 7','Ano.']],[['Obrázek 1: Stroj'],['']]])
    assert.deepEqual(partsOf(report(lines),flowOf(...flow),{front:1}),[['title',1,1,0]],lines[0]);
  assert.deepEqual(partsOf([{page:1,lines:['Pokusný text','Jan Ukázka','1. ledna 2026','1 Úvod','Zkouším psát.','1']}],flowOf('Úvod','Zkouším psát.'),{front:0}),[],'an article has its title above the text');
  const thesis=[...Array.from({length:3},(_,i)=>({page:i+1,lines:['Strana desek číslo '+'jedna dva tři'.split(' ')[i]]})),{page:4,lines:['Zcela jiná strana, kterou nikdo nezná']},{page:5,lines:['1 Úvod','Tady začíná text práce, který má dost písmen.','5']}];
  assert.deepEqual(partsOf(thesis,flowOf('Úvod','Tady začíná text práce, který má dost písmen.'),{front:3}),[['title',1,3,0]]);
  assert.deepEqual(partsOf(thesis,flowOf('Úvod','Tady začíná text práce, který má dost písmen.')),[['title',1,4,0]],'nobody knows how many the PDF of the school has');
});
const LISTS={
  'a surname (iso-authoryear)':['DOLEŽEL, Bohumír, 1997. Obec, která se dívá: smyšlené pojednání. Praha: Archivní','edice.'],
  'a surname in small letters (authoryear)':['Doležel, Bohumír (1997). Obec, která se dívá. Praha: Archivní edice.'],
  'an institution (iso-authoryear)':['ČESKÝ STATISTICKÝ ÚŘAD, 2020. Statistická ročenka smyšleného kraje. Praha:','ČSÚ.'],
  'an institution (authoryear)':['Český statistický úřad (2020). Statistická ročenka smyšleného kraje. Praha: ČSÚ.'],
  'an institution (iso-authortitle)':['ČESKÝ STATISTICKÝ ÚŘAD. Statistická ročenka smyšleného kraje. Praha: ČSÚ,','2020.'],
  'a title (iso-authoryear)':['Almanach vesnických kapel, 1931. Liberec: Nakladatelství U Mostu.'],
  'a title (iso-authortitle)':['Almanach vesnických kapel. Liberec: Nakladatelství U Mostu, 1931.'],
  'a title on a web page':['Jak napsat závěrečnou práci, 2024 [online]. [cit. 2025-01-05]. Dostupné z: https:','//www.example.org/prace.'],
  'a first name (plainnat)':['Bohumír Doležel. Obec, která se dívá. Archivní edice, Praha, 1997.'],
  'a letter (alphabetic)':['[Dol97] DOLEŽEL, Bohumír. Obec, která se dívá. Praha: Archivní edice, 1997.'],
  'a number':['[1] DOLEŽEL, Bohumír. Obec, která se dívá. Praha: Archivní edice, 1997.'],
};
const SOURCES=['Obec, která se dívá','Statistická ročenka smyšleného kraje','Almanach vesnických kapel','Jak napsat závěrečnou práci'];
test('a list of literature of any style is found under its name',()=>{
  const text=['Závěr','Práce ukázala, že divadlo v obci drželo pohromadě celé sousedství.'];
  for(const [what,entry] of Object.entries(LISTS)){
    const own={page:2,lines:['Použitá literatura',...entry,'2']},under={page:1,lines:['Závěr',text[1],'Reference',...entry,'1']};
    assert.deepEqual(partsOf([{page:1,lines:[...text,'1']},own],flowOf(...text),{sources:SOURCES}),[['bibliography',2,2,0]],what);
    assert.deepEqual(partsOf([under],flowOf(...text),{sources:SOURCES}),[['bibliography',1,1,2]],what+' on the page of the text');
  }
  for(const what of ['a surname (iso-authoryear)','a surname in small letters (authoryear)','an institution (iso-authoryear)','an institution (authoryear)','a title (iso-authoryear)'])
    assert.deepEqual(partsOf([{page:1,lines:[...text,'1']},{page:2,lines:['Použitá literatura',...LISTS[what],'2']}],flowOf(...text)),[['bibliography',2,2,0]],what+', without the .bib');
});
test('a list under a name of the author',()=>{
  const text=['Závěr','Práce ukázala, že divadlo v obci drželo pohromadě celé sousedství.'],entry=LISTS['a title (iso-authortitle)'],pages=lines=>[{page:1,lines:[...text,'1']},{page:2,lines:[...lines,...entry,'2']}];
  assert.deepEqual(partsOf(pages(['Co jsem četl']),flowOf(...text),{lists:['Co jsem četl'],sources:SOURCES}),[['bibliography',2,2,0]]);
  assert.deepEqual(partsOf(pages(['Prameny, literatura a internetové zdroje, ze kterých','práce vychází']),flowOf(...text),{lists:['Prameny, literatura a internetové zdroje, ze kterých práce vychází'],sources:SOURCES}),[['bibliography',2,2,0]],'a name of two lines');
  assert.deepEqual(partsOf(pages(['Čtenářský deník']),flowOf(...text),{sources:SOURCES}),[['bibliography',2,2,0]],'a page of its own with the sources, under a name nobody told');
  assert.deepEqual(partsOf(pages(['Čtenářský deník']),flowOf(...text)),[],'but not without the sources');
});
test('nothing is cited: the heading of the empty list alone ends the paper',()=>{
  const text=['Závěr','Práce ukázala, že divadlo v obci drželo pohromadě celé sousedství.'],page={page:1,lines:['1 Závěr',text[1],'1']};
  assert.deepEqual(partsOf([page,{page:2,lines:['Reference','2']}],flowOf(...text)),[['bibliography',2,2,0]]);
  assert.deepEqual(partsOf([{page:1,lines:['1 Závěr',text[1],'Reference','1']}],flowOf(...text)),[['bibliography',1,1,2]],'under the text');
  // A chapter of that name the author has begun, and the same word as a line of the text.
  assert.deepEqual(partsOf([page,{page:2,lines:['2 Reference','2']}],flowOf(...text,'Reference')),[]);
  assert.deepEqual(partsOf([{page:1,lines:['1 Závěr','Reference',text[1],'1']}],flowOf(text[0],'Reference',text[1])),[]);
});
test('a chapter of the author called Literatura is not the list',()=>{
  const text=['Literatura','Kapitola popisuje, jakou literaturu práce používá a proč ji vybrala.','Zdroje','1. Měření v dílně, 2. rozhovory s mistrem a jeho učni.'],own={page:1,lines:['2 Literatura',text[1],'3 Zdroje',text[3],'1']},list=['Použitá literatura',...LISTS['a surname (iso-authoryear)'],'2'];
  assert.deepEqual(partsOf([own,{page:2,lines:list}],flowOf(...text),{sources:SOURCES}),[['bibliography',2,2,0]]);
  assert.deepEqual(partsOf([own],flowOf(...text),{sources:SOURCES}),[]);
  // The author's heading, the list of the template under it (heading=none).
  assert.deepEqual(partsOf([{page:1,lines:['Závěr','Práce ukázala, že divadlo v obci drželo pohromadě.','Literatura',...LISTS['a surname (iso-authoryear)'],'1']}],flowOf('Závěr','Práce ukázala, že divadlo v obci drželo pohromadě.','Literatura'),{sources:SOURCES}),[['bibliography',1,1,3]]);
});
test('pdf.js pieces become lines: marks, gaps and order on the sheet',()=>{
  const piece=(str,x,y,size=12,width=str.length*5)=>({str,transform:[size,0,0,size,x,y],width,height:size});
  const lines=pageLines([piece('9',500,40),piece('Slovo',100,700),piece('1',126,704,7),{str:' ',transform:[12,0,0,12,130,700],width:3},piece('dál',140,700),piece('druhý řádek',100,685),{type:'beginMarkedContent'}],842);
  assert.deepEqual(lines.map(l=>l.text),['Slovo1 dál','druhý řádek','9']);assert.equal(lines[0].y,142);assert.equal(lines[0].size,12);
});

test('speed: 80 pages and 110 KB of text, 3000 items',()=>{
  const blocks=book(20,30),{pages}=pdfOf(blocks,{notes:true}),size=blocks.reduce((n,b)=>n+b.text.length,0);
  assert.ok(pages.length>=80&&size>110_000,pages.length+' pages, '+size);
  const best=run=>Math.min(...Array.from({length:7},()=>{const t=performance.now();run();return performance.now()-t}));
  const match=best(()=>matchPages(pages,blocks));assert.ok(match<100,match+' ms');
  const items=Array.from({length:430},()=>para(7,{before:3,stretch:1})).flat(),flow=best(()=>paginate(items,654.41));
  assert.ok(items.length>=3000&&flow<5,flow+' ms');
});

// ---- the real thing: TeX -> PDF -> pdf.js -> matchPages ----
const TEX=['C:/texlive/2026/bin/windows','C:/texlive/2025/bin/windows','C:/texlive/2024/bin/windows'].find(d=>existsSync(d+'/pdflatex.exe'));
test('a freshly compiled PDF read by pdf.js',{skip:TEX?false:'TeX Live není v počítači'},async()=>{
  const dir=mkdtempSync(join(tmpdir(),'page-flow-'));
  try{
    const w=writer(77),blocks=[];
    for(let c=0;c<4;c++){blocks.push({head:true,text:w.title()});for(let p=0;p<10;p++)blocks.push({text:w.para(2+Math.floor(w.rnd()*7)),note:p%4===2&&w.para(1)})}
    blocks.forEach((b,i)=>{b.block=i});
    const L=s=>s.replaceAll('@',String.fromCharCode(92)); // '@' stands for a backslash
    const tex=t=>t.replaceAll('<<',L('@uv{')).replaceAll('>>','}').replaceAll('%',L('@%'));
    writeFileSync(join(dir,'a.tex'),L('@documentclass[a4paper,12pt]{article}@usepackage[T1]{fontenc}@usepackage[utf8]{inputenc}@usepackage[czech]{babel}@usepackage{lmodern}@begin{document}@tableofcontents@clearpage\n')
      +blocks.map(b=>b.head?L('@section{')+b.text+'}\n':tex(b.text)+(b.note?L('@footnote{')+tex(b.note)+'}':'')+'\n').join('\n')+L('@begin{thebibliography}{9}@bibitem{a} AUTOR. Kniha. 2026.@end{thebibliography}@end{document}'));
    for(let i=0;i<2;i++)execFileSync(TEX+'/pdflatex.exe',['-interaction=batchmode','a.tex'],{cwd:dir,windowsHide:true,stdio:'ignore',env:{...process.env,PATH:TEX+';'+process.env.PATH}});
    const pdfjs=await import('../node_modules/pdfjs-dist/legacy/build/pdf.mjs');
    const doc=await pdfjs.getDocument({data:new Uint8Array(readFileSync(join(dir,'a.pdf'))),verbosity:0}).promise,pages=[];
    for(let p=1;p<=doc.numPages;p++){const page=await doc.getPage(p),content=await page.getTextContent();pages.push({page:p,lines:pageLines(content.items,page.getViewport({scale:1}).height).map(l=>l.text)})}
    await doc.destroy();
    const m=matchPages(pages,blocks),bare=s=>s.normalize('NFKD').toLowerCase().replace(/[^a-z]/g,'');
    const own=!m.made.at(-1).shared; // the bibliography has a page of its own or stands under the text
    assert.ok(pages.length>=8);assert.deepEqual(m.unmatched,own?[1,pages.length]:[1]);assert.equal(pages.at(-1).lines[0]==='Reference',own);
    assert.deepEqual(m.made.map(x=>[x.kind,x.from,x.to]),[['contents',1,1],['bibliography',pages.length,pages.length]]);
    for(const s of m.starts){
      const i=blocks.findIndex(b=>b.block===s.block),rest=bare(blocks[i].text.slice(s.offset)),first=bare(pages[s.page-1].lines[0]);
      assert.ok(rest.length>=first.length?rest.startsWith(first):first===rest,'page '+s.page+': '+first+' / '+rest.slice(0,60));
    }
  }finally{rmSync(dir,{recursive:true,force:true})}
});
const SEEDS=[1,2,3,4,5,6];
test('floats before a compile stand where TeX puts them',{skip:TEX?false:'TeX Live není v počítači'},()=>{
  const dir=mkdtempSync(join(tmpdir(),'page-flow-')),L=s=>s.replaceAll('@',String.fromCharCode(92)),H=628.81;
  try{
    // Random papers of short lines; everything writes where it is. The seeds have no float in the zone where nobody can say (FLOAT.sure).
    for(const seed of SEEDS){
      const {rnd,pick}=writer(seed),n=k=>Math.floor(rnd()*k),par=n(2)*6,items=[],floats=[],names=[],body=[],template=par?'semester':'thesis';let paragraphs=0;
      for(let k=0;k<70;k++){
        if(k&&!n(6)){
          const kind=n(3)?'figure':'table',ask=pick(['htbp','tbp','h','t','b','p','!htbp','ht','tb']),height=40+n(n(3)?220:470);
          floats.push({at:items.length,height,place:{ask,kind},free:{before:par,...glueOf({role:'paragraph'},{role:'paragraph'},template)}});names.push('F'+floats.length);
          items.push({...float(height),...glueOf({role:'float'},{role:'paragraph'},template)});body.push(L('@begin{'+kind+'}['+ask+']@where{F'+floats.length+'}@rule{10pt}{'+height+'pt}@end{'+kind+'}\n'));continue;
        }
        const clear=k>5&&!n(25),count=1+n(9),under=items.at(-1)?.kind==='box',no=++paragraphs;
        for(let i=0;i<count;i++){names.push('P'+no+'.'+i);items.push({kind:'line',height:14.5,depth:0,first:!i,last:i===count-1,before:i?0:under?14:par,...(i?{}:glueOf({role:'paragraph'},{role:under?'float':'paragraph'},template)),...(clear&&!i?{forced:true,top:false}:{})})}
        body.push((clear?L('@clearpage\n'):'')+L('@noindent ')+Array.from({length:count},(_,i)=>L('@where{P'+no+'.'+i+'}x')).join(L('@hfil@break '))+'\n\n');
      }
      writeFileSync(join(dir,'f.tex'),L('@documentclass[12pt]{article}@usepackage[margin=60pt]{geometry}@textheight='+H+'pt@parskip='+(par?'6pt':'0pt plus 1pt')+'@raggedbottom@newwrite@out@immediate@openout@out=f.pos@def@where#1{@pdfsavepos@write@out{#1 @the@value{page} @the@pdflastypos}}@begin{document}\n')+body.join('')+L('@end{document}'));
      execFileSync(TEX+'/pdflatex.exe',['-interaction=batchmode','f.tex'],{cwd:dir,windowsHide:true,stdio:'ignore',env:{...process.env,PATH:TEX+';'+process.env.PATH}});
      const real=[];for(const row of readFileSync(join(dir,'f.pos'),'utf8').trim().split(/\r?\n/)){const [name,page,y]=row.split(' ');(real[page-1]??=[]).push([name,+y])}
      const mine=pagesFor(items,floats,H).pages.map(p=>p.map(i=>names[i]).join(' '));
      assert.deepEqual(mine,real.map(p=>p.sort((a,b)=>b[1]-a[1]).map(x=>x[0]).join(' ')),'seed '+seed);
    }
  }finally{rmSync(dir,{recursive:true,force:true})}
});
test('floats under headings, at \\FloatBarrier and beside footnotes stand where TeX puts them',{skip:TEX?false:'TeX Live není v počítači'},()=>{
  const dir=mkdtempSync(join(tmpdir(),'page-flow-')),L=s=>s.replaceAll('@',String.fromCharCode(92)),H=628.81;
  try{
    for(const seed of [2,3,4,5,6,7]){
      const {rnd,pick}=writer(seed),n=k=>Math.floor(rnd()*k),par=n(2)*6,items=[],floats=[],names=[],body=[],notes=new Map(),template=par?'semester':'thesis';let paragraphs=0,heads=0,barrier=false;
      const role=item=>item&&{role:item.kind==='box'?'float':item.kind==='heading'?'heading':'paragraph',level:1};
      const add=(name,item)=>{names.push(name);items.push({depth:0,...item,...(barrier?{barrier:true}:{})});barrier=false};
      for(let k=0;k<70;k++){
        // What stands above the last floats, for what the text gets when all of them are away.
        const above=items.at(-1),text=items.findLast(i=>i.kind!=='box'),under=text?.kind==='heading',free=item=>{for(const f of floats)f.free??=item};
        if(k&&!n(9)){if(!barrier){barrier=true;body.push(L('@FloatBarrier\n'))}continue}
        if(k&&!n(6)&&above.kind!=='box'){
          const kind=n(3)?'figure':'table',ask=pick(['htbp','tbp','h','t','b','p','!htbp','ht','tb']),height=40+n(n(3)?220:470);
          floats.push({at:items.length,height,place:{ask,kind},free:null,skip:par});
          add('F'+floats.length,{kind:'box',height,before:under?22:14,...glueOf({role:'float'},{role:'paragraph'},template)});body.push(L('@begin{'+kind+'}['+ask+']@where{F'+floats.length+'}@rule{10pt}{'+height+'pt}@end{'+kind+'}\n'));continue;
        }
        if(k&&!n(6)&&above.kind!=='heading'){
          const own={role:'heading',level:1};free({before:(under?8:18)+par,...glueOf(own,role(text),template)});
          add('H'+(++heads),{kind:'heading',height:14.5,before:18+par+(above.kind==='box'?14:0),...glueOf(own,role(above),template)});body.push(L('@section{@where{H'+heads+'}x}\n'));continue;
        }
        const clear=k>5&&!n(25),count=1+n(9),no=++paragraphs,noted=n(6)?-1:n(count),high=1+n(3),mark=i=>i===noted?L('@footnote{@where{N'+no+'}x'+'@hfil@break x'.repeat(high-1)+'}'):'';
        free({before:(under?8:0)+par,...glueOf({role:'paragraph'},role(text),template)});
        body.push((clear?L('@clearpage\n'):'')+L('@noindent ')+Array.from({length:count},(_,i)=>L('@where{P'+no+'.'+i+'}x')+mark(i)).join(L('@hfil@break '))+'\n\n');
        for(let i=0;i<count;i++){if(i===noted)notes.set(items.length,'N'+no);add('P'+no+'.'+i,{kind:'line',height:14.5,first:!i,last:i===count-1,before:i?0:above?.kind==='box'?14:above?.kind==='heading'?8+par:par,...(i?{}:glueOf({role:'paragraph'},role(above),template)),...(clear&&!i?{forced:true,top:false}:{}),...(i===noted?{note:high*12}:{})})}
      }
      for(const f of floats)f.free??={before:par};
      writeFileSync(join(dir,'f.tex'),L('@documentclass[12pt]{article}@usepackage[margin=60pt]{geometry}@usepackage{placeins}@textheight='+H+'pt@parskip='+(par?'6pt':'0pt plus 1pt')+'@raggedbottom@makeatletter@renewcommand@section{@@startsection{section}{1}{0pt}{-18pt plus -5.17pt minus -1.034pt}{8pt plus 1.034pt}{@normalsize}}@makeatother@setcounter{secnumdepth}{0}@newwrite@out@immediate@openout@out=f.pos@def@where#1{@pdfsavepos@write@out{#1 @the@value{page} @the@pdflastypos}}@begin{document}\n').replace(L('@@startsection'),L('@')+'@startsection')+body.join('')+L('@end{document}'));
      execFileSync(TEX+'/pdflatex.exe',['-interaction=batchmode','f.tex'],{cwd:dir,windowsHide:true,stdio:'ignore',env:{...process.env,PATH:TEX+';'+process.env.PATH}});
      const real=[];for(const row of readFileSync(join(dir,'f.pos'),'utf8').trim().split(/\r?\n/)){const [name,page,y]=row.split(' ');(real[page-1]??=[]).push([name,+y-(name[0]==='N'?1e9:0)])}
      const {pages,noted}=pagesFor(items,floats,H),mine=pages.map(p=>p.map(i=>names[i]));
      for(const [i,name] of notes)mine[pages.findIndex(p=>p.includes(noted.get(i)??i))].push(name);
      assert.deepEqual(mine.map(p=>p.join(' ')),real.map(p=>p.sort((a,b)=>b[1]-a[1]).map(x=>x[0]).join(' ')),'seed '+seed);
    }
  }finally{rmSync(dir,{recursive:true,force:true})}
});
