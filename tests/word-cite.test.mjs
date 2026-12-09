import test from 'node:test';
import assert from 'node:assert/strict';
import {citeAt,citeSource,citeSetup,citeText,usualCommand,NO_SETUP,THESIS_SETUP} from '../src/word-cite.ts';
import {addEntry,authorsOf,decodeValue,editEntry,importValues,newKey,readBib,readValues,shortName,showValue,titleOf} from '../src/word-bib.ts';
import {decodeInline,encodeInline,setPaper,wordSchema} from '../src/word-syntax.ts';
import {paperEdit,readPaper,readRules} from '../src/word-paper.ts';
import {setThesis} from '../src/word-headings.ts';
import {structuralRuns} from '../src/word-structure.ts';

// WORD-CITE-001; '@' stands for a backslash, '§' for the @ of a .bib entry.
const L=s=>s.replaceAll('@',String.fromCharCode(92));
const B=s=>s.replaceAll('@',String.fromCharCode(92)).replaceAll('§','@');

test('citations: exactly the canonical form, the same as in Rust',()=>{
  for(const s of ['Podle~@cite{a-b:c} platí @autocite{k1,k2}.','@cite{a, b}','Viz @parencite[s.~15]{k}, @cite[kap. 3, 50 @%]{k.2/x+y}','@textbf{x}~@cite{a}@newline b'].map(L)){
    const doc=decodeInline(s,true);assert.ok(doc,s);assert.equal(encodeInline(doc,true),s);
  }
  for(const s of ['@cite{}','@cite{a,}','@cite{a,  b}','@cite{ a}','@cite{a b}','@cite{a@b}','@cite{a','@cite[1]','@cite[]{a}','@cite[ ]{a}','@cite[a][b]{k}','@cite[[a]]{k}',
    '@cite[@textbf{a}]{k}','@cite*{a}','@cites{a}','@textcite{a}','@nocite{a}','a~b','~@textbf{a}','@textbf{@cite{a}}','@cite{č}','@cite{-a}','@cite[s.\u00a01]{a}','@cite{a{b}}','@cite{'+'a'.repeat(81)+'}'].map(L))
    assert.equal(decodeInline(s,true),null,s);
  assert.equal(decodeInline(L('Viz @cite{a}'),false,false),null,'not in headings');
  assert.deepEqual(citeAt(L('x ~@cite[s.~1]{a, b}.'),2),{command:'cite',keys:'a, b',note:'s.\u00a01',tie:true,length:18});
  for(const bad of [{keys:'a b'},{keys:''},{note:'a]b'},{note:L('@x{}]')},{note:'  '},{command:'textcite'}])
    assert.throws(()=>citeSource({command:'cite',keys:'a',note:'',tie:false,...bad}),JSON.stringify(bad));
  assert.equal(citeSource({command:'cite',keys:'a',note:'50 % {x}',tie:false}),L('@cite[50 @% @{x@}]{a}'));
  const show=(command,note,setup=THESIS_SETUP)=>citeText({command,keys:'a, b',note},setup,k=>k==='a'?'1':'2');
  assert.equal(show('cite','s. 5'),'[1, 2, s. 5]');
  assert.equal(show('autocite','15–17'),'(1, 2, s. 15–17)');
  assert.equal(show('cite','15',NO_SETUP),'[1, 2, 15]');
  assert.equal(show('parencite','',citeSetup(L('@usepackage[style=iso-authoryear]{biblatex}'),[])),'(1; 2)');
  assert.equal(show('cite','',citeSetup(L('@usepackage[style=iso-authoryear]{biblatex}'),[])),'1; 2');
  assert.equal(show('autocite','',citeSetup(L('@usepackage[style=iso-numeric,autocite=plain]{biblatex}'),[])),'[1, 2]');
  assert.equal(show('autocite','',citeSetup(L('@usepackage[style=numeric]{biblatex}'),[])),'[1, 2]');
});

test('the settings of the paper say where its sources are',()=>{
  const doc=L('%@addbibresource{stary.bib}\n@usepackage[\n backend=biber\n % ,style=iso-authoryear\n ,style=iso-numeric % x\n]{biblatex}\n@addbibresource{./lit/a.bib}\n@addbibresource[location=remote]{http://x/b.bib}\n@begin{document}\n@addbibresource{ukazka.bib}\n');
  const main=s=>{const {brackets,between,page,...rest}=s;return rest;};
  assert.deepEqual(main(citeSetup(doc,[L('@addbibresource{b.bib}')])),{files:['lit/a.bib','b.bib'],whole:false,bibtex:false,numeric:true,command:'cite'});
  assert.deepEqual(main(citeSetup(doc.replace('iso-numeric','iso-authoryear'),[])),{files:['lit/a.bib'],whole:false,bibtex:false,numeric:false,command:'parencite'});
  assert.deepEqual(main(citeSetup(L('@begin{document}\n@bibliography{a, lit/b.bib}\n'),[])),{files:['a.bib','lit/b.bib'],whole:true,bibtex:true,numeric:true,command:'cite'});
  assert.deepEqual(citeSetup(L('@begin{document}x'),[]).files,[]);
  assert.equal(usualCommand(L('@cite{a} @parencite{b} @parencite[1]{c} %@cite{x} @cite{y}'),'autocite'),'parencite');
  assert.equal(usualCommand('x','autocite'),'autocite');
  assert.equal(usualCommand(L('x~@autocite{satrapa-manual}.'),'cite'),'cite');
});

const BIB=B(`% poznámka §book{ne, title={x}}
§string{tul = "Technická univerzita v Liberci"}
§comment{§book{ani, title={x}}}

§Book{Pliva2024,
  author    = {Zdeněk Plíva and Jindra Drábková and @mbox{Leoš} Petržílka},
  title     = {Guidelines for {B}achelor’s Thesis},
  year      = 2024,
  publisher = tul # " Press",
}
§online{web-1, author={{Clarivate}}, title = "EndNote 50@% a {@'a}", url={https://a.cz/~x_y%20z}}

§manual( norma,
  title = {ČSN ISO 690}, subtitle={Informace},
  year = {2022}
)
`);
test('a .bib file is read without its comments and macros',()=>{
  const found=readBib(BIB);
  assert.deepEqual(found.map(e=>[e.key,e.type,e.sound,e.fields.map(f=>f.name).join()]),
    [['Pliva2024','book',true,'author,title,year,publisher'],['web-1','online',true,'author,title,url'],['norma','manual',true,'title,subtitle,year']]);
  assert.equal(shortName(found[0]),'Plíva a kol. 2024');
  assert.equal(shortName(found[1]),'Clarivate');
  assert.equal(shortName(found[2]),'ČSN ISO 690 2022');
  assert.equal(titleOf(found[2]),'ČSN ISO 690: Informace');
  assert.equal(authorsOf(found[0]),'Zdeněk Plíva; Jindra Drábková; Leoš Petržílka');
  assert.equal(titleOf(found[1]),'EndNote 50% a á');
  assert.deepEqual(readValues(found[0]),{author:null,organization:'',title:null,edition:'',address:'',publisher:null,year:'2024',isbn:'',doi:'',url:'',urldate:''});
  assert.equal(readValues(found[1]).organization,'Clarivate');
  assert.equal(readValues(found[1]).url,'https://a.cz/~x_y%20z');
  assert.equal(showValue(B('{Nov@\'{a}k @v{C}apek, M@"{u}ller, @r{u}}')),'Novák Čapek, Müller, ů');
  assert.equal(decodeValue('title','{a~b '+B('@& @_c')+'}'),'a\u00a0b & _c');
  // Broken files never throw.
  for(let i=0;i<BIB.length;i+=7)for(const e of readBib(BIB.slice(0,i)+BIB.slice(i+3)))titleOf(e);
});

test('a new source is added at the end and nothing else changes',()=>{
  const values={author:'Novák, Jan; Kolář, Petr',title:'Měření & 50 % ztrát_a',publisher:'TUL',year:'2020',doi:'https://doi.org/10.1234/ab_c',url:'https://x.cz/a%20b_c'};
  for(const text of [BIB,BIB.replaceAll('\n','\r\n'),'','\ufeff'+BIB,BIB.trimEnd()]){
    const {text:out,key}=addEntry(text,'book',values,['novak2020']);
    assert.equal(key,'novak2020a');
    assert.ok(out.startsWith(text));
    const nl=text.includes('\r\n')?'\r\n':'\n';
    assert.ok(out.endsWith(['@book{novak2020a,','  author = {Novák, Jan and Kolář, Petr},',L('  title = {Měření @& 50 @% ztrát@_a},'),'  publisher = {TUL},','  year = {2020},','  doi = {10.1234/ab_c},','  url = {https://x.cz/a%20b_c}','}',''].join(nl)),out.slice(-300));
    if(nl==='\r\n')assert.ok(!/[^\r]\n/.test(out));
    const back=readValues(readBib(out).pop());
    assert.deepEqual([back.author,back.title,back.url],['Novák, Jan; Kolář, Petr','Měření & 50 % ztrát_a','https://x.cz/a%20b_c']);
  }
  const org=addEntry('','web',{organization:'Technická univerzita v Liberci',title:'Web',url:'https://tul.cz',urldate:'2026-12-03'},[]);
  assert.ok(org.text.includes('author = {{Technická univerzita v Liberci}}'));
  for(const [kind,bad] of [['book',{title:''}],['book',{title:'a{b'}],['book',{title:L('@input{x}')}],['web',{title:'x'}],['web',{title:'x',url:'javascript:1'}],['web',{title:'x',url:'https://a.cz/}'}],
    ['web',{title:'x',url:'https://a.cz',urldate:'3. 12.'}],['article',{title:'x'}],['book',{title:'x',author:'a}b'}],['book',{title:'a\u0000'}]])
    assert.throws(()=>addEntry('',kind,bad,[]),JSON.stringify(bad));
  assert.throws(()=>addEntry(B('§book{x, title={a'),'book',{title:'A'},[]),/neuzavřený/);
  assert.equal(newKey({organization:'',author:'Žižková, Š.',year:'2019'},['Zizkova2019','zizkova2019a']),'zizkova2019b');
  assert.equal(newKey({author:'',title:'Čísla'},[]),'cisla');
});

test('an edit changes only the values that changed',()=>{
  for(const nl of ['\n','\r\n']){
    const text=BIB.replaceAll('\n',nl), entry=readBib(text)[0], old=readValues(entry);
    assert.equal(editEntry(text,'Pliva2024',old),text,'nothing changed');
    const out=editEntry(text,'Pliva2024',{...old,year:'2025',isbn:'978-80'});
    assert.equal(out,text.replace('= 2024,','= {2025},').replace('tul # " Press",','tul # " Press",'+nl+'  isbn = {978-80},'));
    // A field is removed together with its line; the next one goes after the last that stays.
    const norma=readValues(readBib(text)[2]);
    assert.equal(editEntry(text,'norma',{...norma,year:'',note:'X'}),text.replace('{Informace},'+nl+'  year = {2022}'+nl,'{Informace},'+nl+'  note = {X},'+nl));
    const web=readValues(readBib(text)[1]);
    assert.equal(editEntry(text,'web-1',{...web,organization:'',author:'Novák, Jan'}),text.replace('{{Clarivate}}','{Novák, Jan}'));
    assert.equal(editEntry(text,'web-1',{...web,organization:''}),text.replace(' author={{Clarivate}},',''));
  }
  assert.throws(()=>editEntry(BIB,'chybi',{}));
  assert.throws(()=>editEntry(BIB+BIB,'norma',{title:'x'}),'the same key twice');
  assert.throws(()=>editEntry(B('§book{a, title={x}, title={y}}'),'a',{title:'z'}));
});

test('what is found online only fills in the form',()=>{
  const found=importValues(B(' §article{K_2015, title={A {B} {@textendash} c @input{x}}, volume={5}, DOI={10.1/x_y}, author={M@"{u}ller, J. and Novák, P.}, journal={J. A @& B}, year={2015}}'));
  assert.equal(found.kind,'article');
  assert.deepEqual([found.values.title,found.values.author,found.values.journal,found.values.doi],['A B – c x','Müller, J.; Novák, P.','J. A & B','10.1/x_y']);
  assert.ok(addEntry('','article',found.values,[]).text.includes(L('author = {Müller, J. and Novák, P.}')));
  assert.equal(importValues('<html>'),null);
});

test('citations in an imported paper are editable and keep their spelling',()=>{
  const s=L('@documentclass[BP]{tulthesis}\n@begin{document}\n@chapter{Úvod}\nPodle normy~@cite{a}\na dalších @cite[s.~5]{b, c} platí. @textbf{Tučně @cite{d}}\n\n@cite{e}\n@end{document}\n');
  setPaper(true);setThesis(true);
  try{
  const rules=readRules(s,[]), paper=readPaper(s,[]);
  const kinds=[];
  for(const r of paper.runs)r.model?.descendants(n=>{if(n.isInline&&!n.isText)kinds.push(n.type.name+' '+(n.attrs.keys??n.attrs.source));});
  assert.deepEqual(kinds,['cite a','cite b, c',L('raw @cite{d}'),'cite e']);
  const block=paper.runs.find(r=>r.model).block, n=block.layout.n;
  {
    const next=n.replace('platí.',L('platí~@autocite{x}.')), edit=paperEdit(s,[],block,next,rules);
    const out=s.slice(0,edit.from)+edit.insert+s.slice(edit.to);
    assert.equal(out,s.replace('platí.',L('platí~@autocite{x}.')));
  }
  // A command the author redefined stays locked.
  const own=s.replace(L('@begin{document}'),L('@renewcommand{@cite}[1]{x}\n@begin{document}'));
  const found=[];for(const r of readPaper(own,[]).runs)r.model?.descendants(x=>{if(x.type===wordSchema.nodes.cite)found.push(x);});
  assert.equal(found.length,0);
  }finally{setPaper(false);setThesis(false);}
});

test('a paragraph of the thesis with a citation is ordinary text',()=>{
  const s=L('Podle~@autocite{a}.'), span={from:0,to:s.length,expected:s};
  const runs=structuralRuns(s,[{kind:'text',anchor:span,text:s,image:null,edit:span,level:0}]);
  assert.equal(runs[0].model?.firstChild.child(1).type.name,'cite');
});

test('review: what an edit must never damage',()=>{
  // A comment next to a removed value.
  const bib=B('§book{a,title={T},year = {2020} % POZNAMKA\n  ,publisher = {X}}\n');
  const values={...readValues(readBib(bib)[0]),year:''};
  assert.throws(()=>editEntry(bib,'a',values),/poznámka/);
  // A new source never goes after something unfinished.
  const book={title:'T',author:'Novák, Jan',year:'2020'};
  for(const end of ['§string{tul = "TUL"','§book{novak','§comment(x','§comment{x'])assert.throws(()=>addEntry(B('§book{a,title={T}}\n'+end),'book',book,[]),/neplatný/,end);
  for(const end of ['§string{tul = "TUL"}','§string(tul = "TUL")','§comment(x)','§book{b,title={T},author+an={1=hi}}'])assert.ok(addEntry(B('§book{a,title={T}}\n'+end),'book',book,[]).text.startsWith(B('§book{a,title={T}}\n'+end)),end);
  // "and" in a publisher is a part of its name.
  const made=addEntry('','book',{...book,publisher:'Taylor and Francis and others',author:'Novák, Jan AND Malá, Eva'},[]);
  assert.match(made.text,/publisher = \{\{Taylor and Francis and others\}\}/);
  assert.match(made.text,/author = \{Novák, Jan and Malá, Eva\}/);
  assert.equal(readValues(readBib(made.text)[0]).publisher,'Taylor and Francis and others');
  // What an entry never had need not be filled in; what it had cannot be emptied.
  const thesis=B('§phdthesis{p,title={T},school={TUL}}');
  assert.equal(editEntry(thesis,'p',{...readValues(readBib(thesis)[0]),year:'2021'}),B('§phdthesis{p,title={T},school={TUL},\n  year = {2021}}'));
  assert.throws(()=>editEntry(thesis,'p',{...readValues(readBib(thesis)[0]),title:''}),/název/);
  const hard=B('§book{h,title={~x},year={1}}');
  assert.equal(editEntry(hard,'h',{...readValues(readBib(hard)[0]),year:'2021'}),B('§book{h,title={~x},year={2021}}'));
  assert.equal(importValues(B("§book{e,author={{@'Ecole Polytechnique}},title={T}}")).values.organization,'École Polytechnique');
});
test('review: numbers are shown only when they are the place in the list',()=>{
  const pre=L('@usepackage[style=numeric]{biblatex}@addbibresource{z.bib}@begin{document}');
  const of=(s,setup=[])=>citeSetup(s,setup);
  assert.equal(of(pre).numeric,true);assert.equal(of(pre).whole,true);
  assert.equal(of(pre.replace('=numeric','=numeric,defernumbers=true')).numeric,false);
  assert.equal(of(pre.replace('=numeric','=numeric,defernumbers=false')).numeric,true);
  assert.equal(of(pre,[L('@ExecuteBibliographyOptions[misc]{skiplab}')]).numeric,false);
  assert.equal(of(pre+L('@printbibliography[resetnumbers=true]')).numeric,false);
  // Only the look of the list of sources (the original TUL template has it).
  assert.equal(of(pre,[L('@DeclareFieldFormat{labelnumberwidth}{x}')]).numeric,true);
  assert.equal(of(pre.replace('style=numeric','style=numeric,citestyle=authoryear')).numeric,false);
  assert.equal(of(pre.replace('style=numeric','citestyle=numeric,bibstyle=authoryear')).numeric,true);
  assert.equal(of(pre.replace('{z.bib}','[location=remote]{http://x/y.bib}')).whole,false);
  assert.equal(of(pre.replace('{z.bib}','{z.xml}')).whole,false);
});
