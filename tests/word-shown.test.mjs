// What commands look like on the page of Word mode: the words of the PDF, or the command as written, never its bare name or key.
import assert from 'node:assert/strict';
import test from 'node:test';
import {bareText,cellPieces,floatIn,plainText,rawLabel} from '../src/word-syntax.ts';
import {paperLook} from '../src/word-paper.ts';
import {setUnits} from '../src/tex-units.ts';
setUnits(['\\documentclass{article}\\usepackage{siunitx}']);
const labels=pairs=>{for(const [source,want] of pairs)assert.equal(rawLabel(source),want,source);};
const look=text=>paperLook({kind:'opaque',text});

test('commands without any print are a mark, not their arguments (tocchapterÚvod)',()=>{
  labels([['\\addcontentsline{toc}{chapter}{Úvod}','⌖'],['\\thispagestyle{empty}','⌖'],['\\setcounter{page}{1}','⌖'],['\\label{kap:a}','⌖'],['\\nocite{*}','⌖'],['\\Large ','⌖'],['\\bigskip','⌖'],['\\fontsize{20}{24}','⌖']]);
  assert.equal(plainText('\\chapter*{Závěr}\\addcontentsline{toc}{chapter}{Závěr}\nText\\label{x} dál.'),'Závěr Text dál.');
  assert.equal(plainText('{\\color{red} červená} a \\textbf{\\Large nadpis}'),'červená a nadpis');
});
test('a command is a sign or its source, not a word',()=>{
  labels([['\\textdegree ','°'],['\\texteuro','€'],['\\S ','§'],['\\copyright{}','©'],['\\texttimes','×'],['\\today{}','\\today'],['\\foo','\\foo'],['\\constructor','\\constructor'],['\\LaTeX','LaTeX'],['\\hspace{2cm}','\u2003'],['\\verb|a_b|','a_b']]);
  assert.equal(plainText('25\\,\\textdegree C'),'25\u202f°C');
});
test('citations keep their notes, texts with them their marks and addresses',()=>{
  labels([['\\parencite[srov.][12--18]{kralova2008}','[srov. kralova2008, 12–18]'],['\\textcite{a}','[a]'],['\\cites[1]{a}[2]{b}','[a, 1; b, 2]'],['\\cite{a,b}','[a,b]'],['\\url{https://a.cz/%C4~x}','https://a.cz/%C4~x']]);
  assert.equal(plainText('Srov. \\cite[102--109]{dolezel1997}, \\enquote{dvou krojů} % poznámka'),'Srov. [dolezel1997, 102–109], „dvou krojů“');
  assert.equal(plainText('Viz \\url{https://a.cz/b%20c}.'),'Viz https://a.cz/b%20c.');
  // Words are counted as before.
  assert.equal(bareText('\\SI{20}{\\milli\\ampere}'),'20');
});
test('a tracked change inside a protected piece is its text, not who made it',()=>{
  labels([['\\added[id=EV]{list}','list']]);
  assert.equal(plainText('Příkaz \\verb|hlidac| vypíše \\replaced[id=EV]{seznam}{výpis} souborů a\\added[id=JT, comment={proč [2]}]{ i další} konec\\deleted{ věty}.'),'Příkaz hlidac vypíše seznamvýpis souborů a i další konec věty.');
  assert.equal(plainText('\\texttt{\\replaced[id=EV]{nove}{stare}} text'),'novestare text');
});
test('cells: dashes, thin spaces, formats, values',()=>{
  const cell=raw=>cellPieces(raw).map(p=>p.kind+':'+p.text).join('|');
  for(const [raw,want] of [['10--20','text:10–20'],['\\texttt{a\\_1}','mono:a_1'],['12\\,480','text:12\u202f480'],['\\uv{D}','text:„D“'],['\\textpm 2','text:±2'],['$U$ [\\si{\\volt}]','math:U|text: [V]'],['$\\pm$2','math:\\pm|text:2'],
    ['\\textbf{A} -- b','bold:A|text: – b'],['a \\& b','text:a & b'],['\\num{12480}','text:12\u202f480'],['','']])assert.equal(cell(raw),want,raw);
});
test('a sample of code keeps its lines and signs',()=>{
  assert.deepEqual(look('\\begin{lstlisting}[language=C]\nint a; % x\n\tif (a) {\n\n  b--;\n}\n\\end{lstlisting}'),{kind:'lock',label:'Ukázka kódu',text:'int a; % x\n    if (a) {\n\n  b--;\n}',code:true});
  assert.equal(look('\\begin{verbatim}\n\\SI{5}{m}\n\\end{verbatim}').text,'\\SI{5}{m}');
});
test('a drawing is called by its caption, not by its coordinates, and has about its height',()=>{
  const figure=(draw,options='')=>`\\begin{figure}[ht]\n\\centering\n\\begin{tikzpicture}${options}\n${draw}\n\\end{tikzpicture}\n\\caption{Zapojení pro měření}\n\\label{fig:z}\n\\end{figure}`;
  assert.deepEqual(look(figure('\\draw (0,0) -- (1,3);','[scale=2]')),{kind:'lock',label:'Obrázek (TikZ)',text:'Zapojení pro měření',height:196});
  assert.equal(look(figure('\\begin{axis}[width=8cm, height=6.5cm]\n\\addplot {x};\n\\end{axis}')).height,210);
  assert.equal(look(figure('\\foreach \\x in {1,2} \\draw (\\x,0) -- (1,3) (2,9);')).height,undefined);
  assert.equal(look('\\begin{tikzpicture}\n\\draw (0,0);\n\\end{tikzpicture}').text,'');
});
test('a figure inside an item is called by its caption, never by the options of its picture',()=>{
  const figure=(rest,name='figure')=>'\n\\begin{'+name+'}[htbp]\n\\centering\n'+rest+'\n\\end{'+name+'}';
  labels([[figure('\\includegraphics[width=.5\\textwidth]{obr/foto.png}\n\\caption[Krátce]{Upnutí \\emph{vzorku} do~čelistí}'),'Obrázek: Upnutí vzorku do čelistí'],[figure('\\includegraphics{obr/foto.png}'),'Obrázek foto.png'],
    [figure('\\caption{Naměřeno}\\begin{tabular}{l}a\\end{tabular}','table'),'Tabulka: Naměřeno'],[figure('\\begin{subfigure}{3cm}\\includegraphics{a}\\caption{vlevo}\\end{subfigure}\\caption{Obě strany}'),'Obrázek: Obě strany']]);
  assert.equal(floatIn(figure('\\includegraphics{a}\\caption{B}').replace('htbp','H')).here,'\\includegraphics{a}');
  assert.equal(floatIn(figure('\\includegraphics{a}\\caption{B}')).here,null);
  assert.equal(floatIn(figure('\\includegraphics{a}')+' text'),null);
});
test('a locked piece with more than a text in it says what it holds, never a formula without its commands',()=>{
  labels([['\\[ E = \\frac12 m v^2 \\]','[vzorec]'],['$$ x = \\frac{a}{b} $$','[vzorec]'],['\\[ a = b + c \\]','a = b + c'],['\\begin{equation}\n  a = \\Delta v \\label{eq:a}\n\\end{equation}','[vzorec]'],
    ['\\includegraphics[width=6cm]{img/obr.png}','Obrázek obr.png'],['\n\\begin{itemize}\n\\item třetí\n\\[ E = \\frac12 m \\]\n\\end{itemize}\nText za ním.','• třetí [vzorec] Text za ním.'],
    ['\\begin{lstlisting}\nint a;\n\\end{lstlisting}','[ukázka kódu]'],['\\begin{tabular}{ll}\na & b\\\\\n\\end{tabular}','[tabulka]']]);
});
