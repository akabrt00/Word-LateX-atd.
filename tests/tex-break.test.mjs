// WORD-WYSIWYG-001: line breaks as TeX makes them. The expected lines in fixtures/look/lines.json were read from
// real XeLaTeX and pdfLaTeX; the hyphenation patterns stay in TeX Live and those cases are skipped without it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {flowPart} from '../src/page-lines.ts';
import {breakParagraph,codeWidth,hyphenator,printedText,soundTfm,tfmMetrics,xetexItalic} from '../src/tex-break.ts';
import {spawnSync} from 'node:child_process';

const data=JSON.parse(fs.readFileSync(new URL('./fixtures/look/lines.json',import.meta.url),'utf8'));
const texLive=['C:/texlive/2025','C:/texlive/2026','C:/texlive/2024'].map(d=>d+'/texmf-dist/').find(d=>fs.existsSync(d+'tex/generic/hyph-utf8/patterns/txt/hyph-cs.pat.txt'));
const noTex=texLive?false:'vzory dělení nejsou: na tomto počítači není TeX Live';
const read=name=>fs.readFileSync(texLive+'tex/generic/hyph-utf8/patterns/txt/hyph-cs.'+name+'.txt','utf8');
const czech=right=>hyphenator(read('pat'),read('hyp'),2,right);
const HYPHENATE=texLive?{xetex:czech(2),pdftex:czech(3)}:{};

/** Metrics from the table of the fixture. */
function tableMetrics(engine){
  const fonts=data.metrics[engine],of=style=>{const f=fonts[style];return f.like?{...fonts[f.like],...f}:f;};
  const cache=Object.fromEntries(Object.keys(fonts).map(k=>[k,of(k)]));
  const width=(text,style)=>{
    const f=cache[style],c=[...text];let sum=0;
    if(f.each)return c.length*f.each*f.size/1000;
    c.forEach((x,i)=>{
      assert.ok(x in f.w,`v tabulce chybí ${style} ${x}`);
      sum+=f.w[x];if(i)sum+=f.k[c[i-1]+x]??0;if(i>1)sum+=f.k[c[i-2]+c[i-1]+x]??0;
    });
    return sum*f.size/1000;
  };
  return {width,hyphen:s=>width('-',s),slanted:s=>s==='i'||s==='bi',
    space:s=>{const [w,stretch,shrink]=cache[s].space;return {width:w,stretch,shrink};},
    italic:(text,s)=>engine==='xetex'?xetexItalic(text,s)*cache[s].size:(cache[s].i?.[text.at(-1)]??0)*cache[s].size/1000};
}
function runsOf(paragraph,engine){
  let at=1;
  return paragraph.runs.map(([style,text])=>{
    if(style==='br')return {kind:'break',from:at,to:++at};
    if(style==='atom')return {kind:'atom',from:at,to:++at,key:text,...data.atoms[engine][text]};
    const run={kind:'text',from:at,text,style:style==='u'?'n':paragraph.ragged?'H':style,mono:style==='t',solid:style==='u'||style==='s'};
    at+=text.length;return run;
  });
}
const endOf=r=>r.kind==='text'?r.from+r.text.length:r.to;
/** What is printed on every line, without spaces; an atom is one sign. */
function printedLines(runs,lines,engine){
  return lines.map((l,j)=>{
    let out=l.repeat?'-':j&&lines[j-1].inside!==undefined?'▢':'';
    for(const r of runs){
      if(endOf(r)<=l.from||r.from>=l.to||r.kind==='break')continue;
      out+=r.kind==='atom'||r.solid?'▢':printedText(r.text.slice(Math.max(0,l.from-r.from),l.to-r.from),engine,r.mono);
    }
    if(engine==='pdftex')out=out.replaceAll('…','...');
    return out.replace(/\s/gu,'').replace(/▢+/gu,'▢')+(l.hyphen?'-':'');
  });
}
function contiguous(runs,lines){
  assert.ok(lines.length>0);
  const from=runs[0]?.from??0,to=runs.length?endOf(runs.at(-1)):0;
  assert.equal(lines[0].from,from);assert.equal(lines.at(-1).to,to);
  lines.forEach((l,i)=>{assert.ok(l.to>=l.from);assert.ok(Number.isFinite(l.spacing));if(i)assert.equal(l.from,lines[i-1].to);});
}
const layout=(paragraph,engine,hyphenate,metrics)=>{
  const e=engine==='xetex'?0:1,runs=runsOf(paragraph,engine);
  const lines=breakParagraph(runs,metrics,{width:paragraph.w[e],indent:paragraph.indent[e],justify:!paragraph.ragged,hyphenate,czech:true,engine});
  contiguous(runs,lines);
  return {runs,lines};
};

for(const engine of ['xetex','pdftex'])test(`${engine}: řádky ${data.paragraphs.length} odstavců jsou stejné jako v PDF`,{skip:noTex},()=>{
  const metrics=tableMetrics(engine);
  let breaks=0;
  data.paragraphs.forEach((p,i)=>{
    const {runs,lines}=layout(p,engine,HYPHENATE[engine],metrics);
    assert.deepEqual(printedLines(runs,lines,engine).map(t=>t.length),p[engine],`odstavec ${i}: ${p.runs.map(r=>r[1]).join('')}`);
    breaks+=lines.length-1;
  });
  assert.ok(breaks>200);
});

test('mezery natáhnou řádek přesně na šířku, poslední řádek ne',{skip:noTex},()=>{
  const metrics=tableMetrics('xetex'),p=data.paragraphs.find(q=>q.runs.length===1&&q.xetex.length>4),{runs,lines}=layout(p,'xetex',HYPHENATE.xetex,metrics);
  lines.forEach((l,i)=>{
    const text=runs[0].text.slice(l.from-1,l.to-1).trimEnd(),words=text.split(/[ \u00a0]/u);
    const width=(i?0:p.indent[0])+words.reduce((s,w)=>s+w.split(/(?<=\p{L})(-)(?=\p{L})/u).reduce((n,x)=>n+metrics.width(printedText(x),'n'),0),0)+(l.hyphen?metrics.hyphen('n'):0)+(words.length-1)*(3.912+l.spacing)+(l.repeat?3.912:0);
    if(i===lines.length-1)assert.equal(l.spacing,0);else assert.ok(Math.abs(width-p.w[0])<.01,`${i}: ${width}`);
  });
});

// Everything below is without TeX Live: one character is 6 pt wide, a space 4 pt plus 2 minus 1.
const plain={width:t=>[...t].length*6,hyphen:()=>4,space:()=>({width:4,stretch:2,shrink:1})};
const text=(t,more={})=>({kind:'text',from:1,text:t,style:'n',...more});
const options=(o={})=>({width:200,indent:0,justify:true,hyphenate:null,czech:true,engine:'xetex',...o});
const parts=(t,o,m=plain)=>breakParagraph([text(t)],m,options(o)).map(l=>t.slice(l.from-1,l.to-1)+(l.hyphen?'⁃':''));

test('dělení slov: vzory, výjimky a nejmenší počet písmen',()=>{
  const h=hyphenator('a1b 2bc .c4a1b\n1ď','ta-bul-ka'); // invented patterns
  assert.deepEqual(h('aababa'),[2,4]);
  assert.deepEqual(h('xabcx'),[],'sudé číslo dělení zakáže');
  assert.deepEqual(h('cabxx'),[2]);
  assert.deepEqual(h('Tabulka'),[2,5]);
  assert.deepEqual(h('hoďka'),[2]);
  assert.deepEqual(h('abab'),[]);
  assert.deepEqual(hyphenator('a1b','',1,3)('aabab'),[2]);
  assert.deepEqual(h(''),[]);
});

test('okrajové případy nevyhodí výjimku a pokryjí celý odstavec',()=>{
  const atom=(from,width)=>({kind:'atom',from,to:from+1,width});
  const cases=[[],[text('')],[text('   ')],[text('\u00a0')],[text(' a ')],[text('Neobhospodařovatelnost'.repeat(20))],[atom(1,900)],[atom(1,50),atom(2,900),atom(3,50)],
    [{kind:'break',from:1,to:2}],[text('a'),{kind:'break',from:2,to:3}],[text('a'),{kind:'break',from:2,to:3},{kind:'break',from:3,to:4},{...text('b c'),from:4}],
    [text('-'.repeat(300))],[text('😀 '.repeat(100))],[text('x — -- --- – - '.repeat(30))],[text('\t\n a \n b')],[text('horní index',{solid:true})],[text('v k s',{mono:true})]];
  for(const engine of ['xetex','pdftex'])for(const runs of cases)for(const width of [0,3,50,400])for(const justify of [true,false])for(const nbsp of ['tilde','char'])for(const hyphenate of [null,()=>[],w=>w.length>4?[2]:[]])
    contiguous(runs,breakParagraph(runs,plain,options({engine,width,justify,nbsp,hyphenate,indent:18})));
});

test('náhodné odstavce: řádky na sebe navazují v obou programech',()=>{
  let seed=7;const next=n=>(seed=seed*1103515245+12345&0x7fffffff)%n;
  const signs=['a','v','k','slovo','předpoklad','-','--','–','„','“','(',')','.',',',' ',' ',' ','\u00a0','…','\''];
  for(let k=0;k<300;k++){
    const runs=[];let at=1;
    for(let i=next(6)+1;i>0;i--){
      if(next(6)===0){runs.push(next(2)?{kind:'atom',from:at,to:at+1,width:next(90),open:!!next(2)}:{kind:'break',from:at,to:at+1});at++;continue;}
      const t=Array.from({length:next(40)},()=>signs[next(signs.length)]).join('');
      runs.push({kind:'text',from:at,text:t,style:'nbi'[next(3)],solid:next(9)===0,mono:next(9)===0});at+=t.length;
    }
    contiguous(runs,breakParagraph(runs,{...plain,italic:()=>1,slanted:s=>s==='i'},options({engine:next(2)?'xetex':'pdftex',width:40+next(300),justify:!!next(4),hyphenate:w=>w.length>5?[2,4]:[]})));
  }
});

test('XeTeX váže jednopísmenná slova, pdfTeX ne',()=>{
  const ends=(t,engine)=>{const all=new Set();for(let width=30;width<400;width+=2)for(const p of parts(t,{engine,width,justify:false}).slice(0,-1))all.add(p.trim().split(/\s/u).at(-1));return all;};
  const t='slovo v domu (k lesu) a dále u řeky „s nikým“ zde asi ano e ne',tied=['v','(k','a','u','„s','asi'];
  const xetex=ends(t,'xetex'),pdftex=ends(t,'pdftex');
  for(const w of tied){assert.ok(!xetex.has(w),w);assert.ok(pdftex.has(w),w);}
  assert.ok(xetex.has('e'),'e se neváže');
  assert.ok(ends('slovo “v domu nebo typ','xetex').has('“v'),'po “ se neváže');
  const off=new Set();for(let width=30;width<400;width+=2)for(const p of parts(t,{width,czech:false,justify:false}).slice(0,-1))off.add(p.trim().split(/\s/u).at(-1));
  assert.ok(off.has('v'),'bez češtiny se neváže');
});

test('pomlčka ve slově: XeTeX ji na dalším řádku opakuje, pdfTeX ne',()=>{
  const run=engine=>breakParagraph([text('aaaaaaaa bbbbbb-cccccccccccccccccccc')],plain,options({engine,width:110,justify:false}));
  const x=run('xetex'),p=run('pdftex');
  assert.equal(x[0].to,17);assert.equal(x[0].hyphen,false);assert.equal(x[1].repeat,true);
  assert.equal(p[0].to,17);assert.equal(p[1].repeat,undefined);
});

test('pevná mezera se neláme, v XeTeXu může být i pevně široká',()=>{
  for(const engine of ['xetex','pdftex'])assert.deepEqual(parts('bbbb cccc\u00a0dddd ee',{engine,width:60,justify:false}),['bbbb ','cccc\u00a0dddd ','ee']);
  const first=nbsp=>breakParagraph([text('bbbb\u00a0cccc dddd eeeeeeee')],plain,options({nbsp,width:84}))[0];
  assert.equal(first('tilde').spacing,2);assert.equal(first('char').spacing,2,'stejně široká jako písmeno, natáhne se jen druhá mezera');
});

test('zlomy uvnitř vzorce, spojený a nedělitelný text',()=>{
  const math={kind:'atom',from:7,to:8,width:100,stretch:6,breaks:[{width:50,stretch:3,shrink:0,skip:{width:3,stretch:3,shrink:0},penalty:500}]};
  const lines=breakParagraph([text('slovo '),math],plain,options({width:90,justify:false}));
  assert.equal(lines.length,2);assert.equal(lines[0].inside,0);assert.equal(lines[0].to,8);
  const cut=w=>w.length>4?[4]:[];
  const glued=(open,engine)=>breakParagraph([text('dddd bbbbbbbb'),{kind:'atom',from:14,to:15,width:10,open},{...text(' cc'),from:15}],plain,options({engine,width:57,hyphenate:cut})).some(l=>l.hyphen);
  assert.equal(glued(true,'xetex'),true);assert.equal(glued(false,'xetex'),false);
  assert.ok(breakParagraph([text('jedna dvě tři čtyři',{solid:true})],plain,options({width:40})).length===1);
});

test('slovo uvnitř kusu LaTeXu se dělí až ve druhém průchodu a spojovník má svou šířku',()=>{
  const none={width:0,stretch:0,shrink:0},piece=width=>({kind:'atom',from:5,to:6,width,breaks:[{width:20,stretch:0,shrink:0,skip:none,penalty:50,hyphen:5}]});
  const set=(atom,width)=>breakParagraph([text('aaaa '),atom,{...text(' bb cc'),from:6}],plain,options({width,justify:false,hyphenate:()=>[]}));
  const divided=set(piece(60),50);
  assert.equal(divided[0].inside,0);assert.equal(divided[0].to,6);
  assert.ok(set(piece(20),60).every(l=>l.inside===undefined));
});

test('řádek za uvozovkami (\\uv, \\enquote) nikdy nevyběhne z papíru',()=>{
  // A hyphen place inside the quotation once gave the line a free end that nobody drew: the rest of the sentence left the sheet.
  const cuts=w=>w.length>6?[2,4]:w.length>4?[2]:[],metrics={...plain,space:()=>({width:4,stretch:2,shrink:1.3})};
  const words='zakládání divadelních spolků umožnil zákon z roku první vlna přišla až na počátku devadesátých let kdy se v obcích usadila nová generace učitelů'.split(' ');
  let divided=0;
  for(let n=0;n<400;n++){
    const pick=(k,m)=>Array.from({length:m},(_,i)=>words[(k*7+i*5+n)%words.length]).join(' '),quote='„'+pick(n+3,4)+'“',before=pick(n,6+n%9)+' ',after=', '+pick(n+11,8)+'.';
    const lines=breakParagraph([text(before),{kind:'atom',from:before.length+1,to:before.length+2,...flowPart(quote,'p',metrics,{hyphenate:cuts})},{...text(after),from:before.length+2}],metrics,options({width:400,hyphenate:cuts}));
    // A comma stands behind the quotation, so a line may end inside it (and says where), never right behind it.
    for(const l of lines.slice(0,-1))if(l.to===before.length+2){divided++;assert.notEqual(l.inside,undefined,JSON.stringify([n,before+quote,l]));}
  }
  assert.ok(divided>0);
});

test('uvozovka z klávesnice v babel czech spolkne mezeru za sebou',()=>{
  const cut=engine=>parts('bbbb "cccc" dddd eeee',{engine,width:75,justify:false})[0];
  assert.equal(cut('xetex'),'bbbb "cccc" ');assert.equal(cut('pdftex'),'bbbb ');
});

test('nadpis bez zarovnání do bloku a tvrdý zlom',()=>{
  const lines=breakParagraph([text('jedna dvě tři čtyři pět šest sedm')],plain,options({width:90,justify:false}));
  assert.ok(lines.length>1&&lines.every(l=>l.spacing<=0));
  const hard=breakParagraph([text('jedna dvě'),{kind:'break',from:10,to:11},{...text('tři'),from:11}],plain,options());
  assert.deepEqual(hard.map(l=>[l.from,l.to,l.spacing]),[[1,11,0],[11,14,0]]);
});

test('nouzové natažení (\\sloppy) se použije, jen když jinak řešení není',()=>{
  const words='aaaaaaaaaa bbbbbbbbbbbbb ccccccccc ddddddddddd eeeeeeeeeeeee';
  assert.ok(breakParagraph([text(words)],plain,options({width:110})).some(l=>l.spacing<0||l.spacing>4));
  contiguous([text(words)],breakParagraph([text(words)],plain,options({width:110,tolerance:9999,emergencyStretch:36})));
});

test('znaky se kreslí jako v PDF',()=>{
  assert.equal(printedText("a -- b --- c ,,d`` ''e'' <<f>>"),'a – b — c „d“ ”e” «f»');
  assert.equal(printedText('"x"','xetex'),'”x”');assert.equal(printedText('"x"','pdftex'),'"x"');
  assert.equal(printedText('a--b','xetex',true),'a--b');
});

test('šířky z .tfm souhlasí s tabulkou změřenou v pdfTeXu',{skip:noTex},()=>{
  const dir=texLive+'fonts/tfm/public/lm/',files={n:'ec-lmr12',b:'ec-lmbx12',i:'ec-lmri12'},table=tableMetrics('pdftex');
  const metrics=tfmMetrics(Object.fromEntries(Object.entries(files).map(([k,f])=>[k,{tfm:fs.readFileSync(dir+f+'.tfm'),size:12}])),plain);
  for(const [style,words] of [['n','Vzorky oficiální efekt afinita Ťapka „ano“ 12,5'],['b','zbytkové napětí kalibrace'],['i','houževnatost sérií']])for(const w of words.split(' '))
    assert.ok(Math.abs(metrics.width(w,style)-table.width(w,style))<.001,w);
  assert.ok(Math.abs(metrics.space('n').stretch-1.9583)<1e-4);
  assert.equal(metrics.slanted('i'),true);assert.equal(metrics.slanted('n'),false);
  assert.ok(metrics.italic('f','i')>2&&metrics.italic('a','n')<.2);
  assert.equal(metrics.width('€','n'),6,'co v T1 není, měří prohlížeč');
});

test('kód nemá slitky: dva spojovníky v \\verb a v adrese zůstanou dva znaky',{skip:noTex},()=>{
  const metrics=tfmMetrics({m:{tfm:fs.readFileSync(texLive+'fonts/tfm/public/lm/ec-lmtt12.tfm'),size:12}},plain),one=metrics.width('a','m');
  assert.ok(Math.abs(one-6.175)<.001);
  // Measured in pdfTeX: \texttt{a--b} 18.525 pt, \lstinline|a--b<<c| 43.225 pt.
  assert.ok(Math.abs(metrics.width('a--b','m')-18.525)<.001);assert.ok(Math.abs(codeWidth(metrics,'a--b<<c','m')-43.225)<.001);
  for(const two of ['--','<<','>>',',,','``',"''"])assert.ok(Math.abs(codeWidth(metrics,two,'m')-2*one)<.001,two);
});

test('výška a hloubka písmen z .tfm: podle nich TeX pozná, že by se dva řádky dotkly',{skip:noTex},()=>{
  const metrics=tfmMetrics({n:{tfm:fs.readFileSync(texLive+'fonts/tfm/public/lm/ec-lmr12.tfm'),size:12}},plain),close=(text,rise,fall)=>{const r=metrics.reach(text,'n');assert.ok(Math.abs(r.rise-rise)<.01&&Math.abs(r.fall-fall)<.01,text+' '+JSON.stringify(r));};
  close('x',5.1667,0);close('b',8.2665,0);close('gx',5.1667,2.3333);close(' ',0,0);
});
// Read from \tracingparagraphs of the thesis template (26. 12. 2026): the first words of a paragraph under a heading are counted without
// the kerning polyglossia cut, so "překročen" no longer fits on the first line.
test('odstavec pod nadpisem: první slovo se počítá bez podřezání, které přeťala polyglossia',{skip:noTex},()=>{
  const base=tableMetrics('xetex'),kern={'Vý':-.648,'Va':-.984,'Ko':-.324,'„V':-1.308,'AV':-1.308,'Ta':-.984};
  const metrics={...base,width:(t,s)=>{const c=[...t];let w=0;for(const x of c)w+=/[a-zá-ž]/u.test(x)?5.5:x===' '?0:8;for(let i=1;i<c.length;i++)w+=kern[c[i-1]+c[i]]??0;return w;}};
  const ends=(t,width,more={})=>breakParagraph([text(t)],metrics,options({width,indent:0,hyphenate:null,tolerance:10000,...more})).map(l=>l.to);
  // One line of three words that fits only when squeezed: it is as wide as the line and .5 pt more than its spaces can shrink, less the kerning.
  for(const [word,cut] of [['Výr',true],['Var',true],['Kov',true],['„Var',true],['AVa',true],['Tak',false],['Jak',false]]){
    const t=word+' slovo slovo slovo slovo',line=word+' slovo slovo',natural=line.split(' ').reduce((s,w)=>s+metrics.width(w,'n'),0)+2*3.912,width=natural-2*1.304+.1;
    const first=ends(t,width)[0],under=ends(t,width,{bare:true})[0];
    assert.equal(first>=line.length,true,word+' se vejde');
    assert.equal(under<line.length,cut,word+' pod nadpisem');
    assert.deepEqual(ends(t,width,{bare:true,engine:'pdftex'}),ends(t,width,{engine:'pdftex'}),'jen XeTeX');
  }
});
test('poškozený .tfm nikdy nezacyklí a jeho šířky nahradí písmo z prohlížeče',{skip:noTex,timeout:120000},()=>{
  const dir=texLive+'fonts/tfm/public/lm/',whole=fs.readFileSync(dir+'ec-lmr12.tfm');
  for(const f of ['ec-lmr8','ec-lmr10','ec-lmr12','ec-lmbx10','ec-lmbx12','ec-lmri10','ec-lmri12','ec-lmbxi10','ec-lmcsc10','ec-lmtt10','ec-lmtt12'])assert.equal(soundTfm(fs.readFileSync(dir+f+'.tfm')),true,f+' je v pořádku');
  assert.equal(soundTfm(whole.subarray(0,24)),false);assert.equal(soundTfm(new Uint8Array(0)),false);assert.equal(soundTfm(whole.subarray(0,whole.length-4)),false);
  // In its own process: a search without an end must fail the test, not hold it.
  const script=`import fs from 'node:fs';import {soundTfm,tfmMetrics} from ${JSON.stringify(new URL('../src/tex-break.ts',import.meta.url).href)};
    const whole=new Uint8Array(fs.readFileSync(${JSON.stringify(dir+'ec-lmr12.tfm')}));let seed=20261225;const next=()=>(seed=(Math.imul(seed,1103515245)+12345)&0x7fffffff)/0x80000000;
    const other={width:t=>t.length*5,space:()=>({width:4,stretch:2,shrink:1}),hyphen:()=>4},text='Tento odstavec popisuje měření vlhkosti; různé difficile afekty, fialový flám AVA To, že je číslo 12,5 správné.';
    let refused=0,odd=0;for(let k=0;k<200;k++){const b=whole.slice(),flips=[1,5,40,400][k%4];for(let i=0;i<flips;i++)b[2+Math.floor(next()*(b.length-2))]=Math.floor(next()*256);
      const m=tfmMetrics({x:{tfm:b,size:12}},other);let all='';for(let c=33;c<383;c++)all+=String.fromCharCode(c);const w=m.width(text,'x');m.width(all+[...all].reverse().join(''),'x');
      if(!soundTfm(b)){refused++;if(w!==other.width(text))odd++;}else if(!(w>0&&w<20000))odd++;}
    console.log(JSON.stringify({refused,odd}));`;
  const run=spawnSync(process.execPath,['--experimental-strip-types','--no-warnings','--input-type=module','-e',script],{encoding:'utf8',timeout:60000});
  assert.equal(run.error,undefined,'200 poškozených souborů se přečetlo do konce');assert.equal(run.status,0,run.stderr);
  const {refused,odd}=JSON.parse(run.stdout);assert.equal(odd,0);assert.ok(refused>120,`odmítnuto ${refused} z 200`);
});

test('rychlost: odstavec o 400 slovech pod 3 ms, práce o 110 KB pod 150 ms',{skip:noTex},()=>{
  const metrics=tableMetrics('xetex'),texts=data.paragraphs.filter(p=>p.runs.length===1&&!p.ragged).map(p=>p.runs[0][1]);
  const words=texts.join(' ').split(' '),long=[text(words.slice(0,400).join(' '))];
  const paper=[];for(let size=0,i=0;size<110*1024;i++){const t=words.slice(i*83%600,i*83%600+90).join(' ');paper.push([text(t)]);size+=Buffer.byteLength(t);}
  const o=options({width:426.79,indent:18,hyphenate:HYPHENATE.xetex}),time=f=>{let best=Infinity;for(let i=0;i<9;i++){const t=performance.now();f();best=Math.min(best,performance.now()-t);}return best;};
  assert.equal(long[0].text.split(' ').length,400);
  const one=time(()=>breakParagraph(long,metrics,o)),all=time(()=>paper.forEach(r=>breakParagraph(r,metrics,o)));
  const cold=performance.now();const fresh=tableMetrics('xetex');paper.forEach(r=>breakParagraph(r,fresh,o));const first=performance.now()-cold;
  console.log(`odstavec 400 slov ${one.toFixed(2)} ms, práce 110 KB ${all.toFixed(1)} ms (poprvé, i s měřením, ${first.toFixed(1)} ms)`);
  assert.ok(one<3,`${one} ms`);assert.ok(all<150,`${all} ms`);
});
