// What \SI and its relatives print, as TeX Live 2025 (siunitx 3.4) set it: the expected texts were read from its PDFs.
import assert from 'node:assert/strict';
import test from 'node:test';
import {setUnits,unitsFormula,unitsLabel,unitsTex} from '../src/tex-units.ts';

const paper=(settings='',language='')=>setUnits([`\\documentclass{article}\n${language}\n\\usepackage{siunitx}\n${settings}\n\\begin{document}`]);
/** A thin space is written "_" here, the space around × and ± ":". */
const shown=source=>unitsLabel(source).replace(/\u202f/gu,'_').replace(/\u205f/gu,':');
const all=pairs=>{for(const [source,want] of pairs)assert.equal(shown(source),want,source);};

test('values have their units, a range is never one number',()=>{
  paper();
  all([['\\SI{20}{\\milli\\ampere}','20_mA'],['\\qty{3}{\\um}','3_µm'],['\\SI{0.5}{\\percent}','0.5_%'],['\\ang{-45}','−45°'],['\\ang{1;2;3}','1°2′3″'],
    ['\\SIrange{10}{100000}{\\hertz}','10_Hz to 100_000_Hz'],['\\numrange{1000}{20000}','1000 to 20_000'],['\\SIlist{1;2;3}{\\metre}','1_m, 2_m and 3_m'],['\\numlist{1;2}','1 and 2'],
    ['\\SI{1450}{\\per\\minute}','1450_min⁻¹'],['\\SI{58}{\\milli\\metre\\squared}','58_mm²'],['\\SI{58}{\\square\\milli\\metre}','58_mm²'],['\\SI{3.4e5}{\\newton\\per\\milli\\metre}','3.4:×:10⁵_N_mm⁻¹'],
    ['\\SI{9.81}{\\metre\\per\\second\\squared}','9.81_m_s⁻²'],['\\si{\\kilo\\gram\\metre\\squared\\per\\second\\cubed}','kg_m²_s⁻³'],['\\SI{1.04(3)}{\\kilo\\hertz}','1.04(3)_kHz'],['\\num{1.04 +- 0.03}','1.04(3)'],
    ['\\SI{25}{m.s^{-1}}','25_m_s⁻¹'],['\\SI{25}{kg.m^2}','25_kg_m²'],['\\SI{25}{m/s}','25_m/s'],['\\SI{25}{\\kWh}','25_kWh'],['\\SI{25}{\\kilo\\watt\\hour}','25_kW_h'],['\\SI{60}{\\degree}','60°'],['\\SI{60}{\\celsius}','60_°C'],
    ['\\num{0.12345}','0.123_45'],['\\num{0,5}','0.5'],['\\num{.5}','0.5'],['\\num{1e-05}','1:×:10⁻⁵'],['\\num{1.0e0}','1.0'],['\\num{007}','7'],['\\SI[output-decimal-marker={,}]{5.2}{\\metre}','5,2_m']]);
});
test('the settings of the paper decide: decimal sign, separators, words of a range',()=>{
  paper('\\sisetup{output-decimal-marker={,}}','\\usepackage[czech]{babel}');
  // siunitx has no Czech word for a range and prints this; the page says the same as the PDF.
  all([['\\SI{0.5}{\\percent}','0,5_%'],['\\SIrange{10}{100}{\\hertz}','10_Hz to (numerical range) 100_Hz']]);
  paper('\\sisetup{locale=DE}');
  all([['\\num{3.4e5}','3,4:·:10⁵'],['\\numrange{1}{2}','1 to 2']]);
  paper('\\sisetup{separate-uncertainty=true,per-mode=symbol,inter-unit-product=\\ensuremath{{}\\cdot{}},group-digits=integer,range-phrase=\\,až\\,,range-units=single,list-final-separator={ a },list-pair-separator={ a },exponent-product=\\cdot}');
  all([['\\SIrange{10}{100}{\\hertz}','10_až_100_Hz'],['\\numlist{1;2;3}','1, 2 a 3'],['\\SI{1.04(3)}{\\kilo\\hertz}','(1.04:±:0.03)_kHz'],['\\num{1.0(12)}','1.0:±:1.2'],['\\SI{5}{\\joule\\per\\mole\\per\\kelvin}','5_J/(mol:·:K)'],
    ['\\si{\\per\\second}','1/s'],['\\SI{5}{\\per\\kilo\\metre}','5/km'],['\\num{12345.6789}','12_345.6789']]);
  paper('\\sisetup{group-minimum-digits=4,range-phrase=--}');
  all([['\\num{1234}','1_234'],['\\SIrange{1}{2}{\\metre}','1_m–2_m']]);
  paper('\\DeclareSIUnit\\rpm{\\text{ot./min}}');
  all([['\\SI{5}{\\rpm}','5_ot./min']]);
});
test('what is not certain is shown as it is written, never as a bare number',()=>{
  paper();
  const same=list=>{for(const source of list)assert.equal(unitsLabel(source),source,source);};
  same(['\\SI{5}{\\foo}','\\num{1,234.5}','\\num{a}','\\num{2x3}','\\SI{5}{\\metre\\of{x}}','\\SI[per-mode=fraction]{5}{\\metre\\per\\second}','\\num[round-mode=places]{5.26}','\\SI{5}{}\\relax','\\numproduct{2 x 3}','\\si{\\exa\\yotta\\metre}','\\SI{5']);
  paper('\\sisetup{round-mode=places}');same(['\\num{5.26}']);
  // The same setting twice in different ways, a language that was not measured, \qty of the physics package.
  setUnits(['\\documentclass{article}\\sisetup{output-decimal-marker={,}}','\\sisetup{output-decimal-marker=.}']);same(['\\num{5.2}']);assert.equal(unitsLabel('\\num{52}'),'\\num{52}');
  paper('','\\usepackage[french]{babel}');same(['\\numrange{1}{2}']);assert.equal(unitsLabel('\\num{1}'),'1');
  // Without the file with \documentclass nothing is known.
  setUnits(['Text \\num{5.2}']);same(['\\num{5.2}']);
  paper('\\usepackage{physics}');assert.equal(unitsLabel('\\qty{5}{\\metre}'),null);
  paper('\\newcommand{\\num}[1]{#1}');assert.equal(unitsLabel('\\num{5}'),null);assert.equal(unitsTex('a\\num{5}'),'a\\num{5}');
  paper('%\\sisetup{round-mode=places}');assert.equal(unitsLabel('\\num{5.26}'),'5.26');
});
test('formulas get the values in signs KaTeX knows, everything else in them stays',()=>{
  paper('\\sisetup{output-decimal-marker={,}}');
  assert.equal(unitsTex('p_D = \\SI{150}{\\mega\\pascal}'),'p_D = {150\\,\\mathrm{MPa}}');
  assert.equal(unitsTex('\\pm\\SI{2.5}{\\percent}'),'\\pm{2{,}5\\,\\%}');
  assert.equal(unitsTex('\\SI{1.5}{\\kilo\\ohm}^2'),'{1{,}5\\,\\mathrm{k}\\Omega }^2');
  assert.equal(unitsTex('\\SI{1e5}{\\newton\\per\\metre}'),'{1\\:{\\times}\\:10^{5}\\,\\mathrm{N}\\,\\mathrm{m}^{-1}}');
  assert.equal(unitsTex('\\SI{5}{\\foo} + \\sin x'),'\\verb|\\SI{5}{\\foo}| + \\sin x');
  assert.equal(unitsTex('\\sqrt{x} \\\\ \\sigma'),'\\sqrt{x} \\\\ \\sigma');
});
test('in the text a value with an exponent, ± or × is a formula: a line may end behind the sign, never in the unit',()=>{
  paper('\\sisetup{output-decimal-marker={,}, separate-uncertainty=true}');
  assert.equal(unitsFormula('\\SI{12.35(5)}{\\milli\\metre}'),'(12{,}35\\pm 0{,}05)\\,{\\mathrm{mm}}');
  assert.equal(unitsFormula('\\SI{1.5e-3}{\\ampere}'),'1{,}5\\times 10^{-3}\\,{\\mathrm{A}}');
  assert.equal(unitsFormula('\\SI{90}{\\kilo\\metre\\per\\hour}'),'90\\,{\\mathrm{km}\\,\\mathrm{h}^{-1}}');
  assert.equal(unitsFormula('\\num{e5}'),'10^{5}');assert.equal(unitsFormula('\\si{\\metre\\squared}'),'{\\mathrm{m}^{2}}');
  // What is only letters stays a text; so does what is not certain, and a range, whose lines end between its words.
  for(const source of ['\\SI{20}{\\milli\\ampere}','\\num{1500000}','\\SI{5e3}{\\foo}','\\SIrange{1e3}{2e3}{\\metre}','\\numlist{1e3;2e3}','\\ang{45}','\\foo{a}'])assert.equal(unitsFormula(source),null,source);
  paper('\\sisetup{inter-unit-product=\\ensuremath{{}\\cdot{}}}');assert.equal(unitsFormula('\\SI{5e3}{\\newton\\metre}'),'5\\times 10^{3}\\,{\\mathrm{N}\\:{\\cdot}\\:\\mathrm{m}}');
});
