// WORD-WYSIWYG-001: heights of formulas as TeX has them (src/page-math.ts, pure). The numbers are \ht and \dp of \hbox{$…$} in the two templates.
import test from 'node:test';
import assert from 'node:assert/strict';
import {roomOf} from '../src/page-math.ts';
import {mathTree} from '../src/word-math.ts';

const tall=(tex,big,tfm)=>roomOf(mathTree(tex),big,tfm).reduce(([h,d],[a,b])=>[Math.max(h,a),Math.max(d,b)],[0,0]);
test('Heights and depths of formulas with big signs of 10 pt (the semester template)',()=>{
  for(const [tex,height,depth,by=0.45] of [
    ['x',5.17,0],['\\frac{a}{b}',8.17,4.14],['\\left(1 + \\frac{1}{n}\\right)',12,6],['Q^{*} = \\sqrt{\\frac{2 D c_o}{c_s}} \\doteq 925',12.38,6.02],
    ['U = k\\sqrt{u_A^2 + u_B^2} \\doteq 113',13.03,5.37],['\\sum_{i=1}^{n} \\zeta_i',8.33,2.97],['y = \\sum_{k=0}^{3} a_k x^k',9.99,2.97],
    ['u_A = \\sqrt{\\frac{\\sum_{j=1}^{m}(c_j - \\bar{c})^2}{m(m-1)}} = 12',17.47,6.93],['\\frac{\\varrho w^2}{2}',11.85,4.14],['\\bar{N}',10.59,0],['\\dot{Q}',10.59,2.33],['x_p^2',9.51,4.52]]){
    const [h,d]=tall(tex,10,true);
    assert.ok(Math.abs(h-height)<by&&Math.abs(d-depth)<by,`${tex}: ${h.toFixed(2)} ${d.toFixed(2)}, TeX ${height} ${depth}`);
  }
});
test('With amsmath in the thesis the big signs grow with the text',()=>{
  const [h,d]=tall('\\left(\\lambda\\,\\frac{l}{d} + \\sum\\zeta\\right)',12);
  assert.ok(h>9.5&&h<10.5&&d>3.8&&d<4.6,h+' '+d);
});
test('Every piece between two line ends has its own height',()=>assert.equal(roomOf(mathTree('a = b + \\frac{1}{2}'),10).length,3));
