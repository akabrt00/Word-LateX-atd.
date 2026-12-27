import test from 'node:test';
import assert from 'node:assert/strict';
import {longParts,longPieces,partHeight,scaleOf} from '../src/page-tables.ts';

// The source above every row and under the last one.
const HL='\\hline';
const near=(a,b)=>assert.ok(Math.abs(a-b)<.011,a+' is not '+b);
test('the parts of a long table by its marks',()=>{
  // Row 0 is the first head, row 1 the head, row 2 the foot, row 3 the last foot, 4… the body.
  const t=longParts(['\\caption{A}\\\\\\hline','\\hline\\endfirsthead\\hline','\\hline\\endhead\\hline','\\endfoot\\hline','\\hline\\endlastfoot',HL,HL]);
  assert.deepEqual([t.first.rows,t.head.rows,t.foot.rows,t.last.rows,t.body.rows,t.caption],[[0],[1],[2],[3],[4,5],'first']);
  assert.deepEqual([t.head.rules.length,t.head.rules.every(Boolean),t.body.rules[0]],[2,true,null]);
  // Only a head: it holds the caption and stands on every page.
  const h=longParts(['\\caption{A}\\\\\\hline','\\hline\\endhead',HL,HL]);
  assert.deepEqual([h.first,h.head.rows,h.caption,h.foot],[null,[0],'head',null]);
  assert.equal(longParts(['',HL,HL]).head,null);
  // A foot that is only a rule is a part too.
  assert.deepEqual(longParts(['\\hline\\endfoot','','']).foot.rows,[]);
});
test('a long table nobody can read for sure is not divided',()=>{
  assert.equal(longParts(['\\hline\\endhead\\hline\\endhead','']),null);
  assert.equal(longParts(['\\hline','\\hline','\\caption{Dole}']),null);
  assert.equal(longParts(['\\hline\\endhead']),null);
});
test('rules have the height of TeX: .4 pt, booktabs with its space',()=>{
  const t=longParts(['\\toprule','\\midrule\\endhead','','\\bottomrule']);
  near(partHeight(t.head,[17.86,14.5,14.5]),17.86+.94+.59+.65*5.167);
  assert.equal(partHeight({rows:[],rules:[{width:.4,over:0,under:0,open:true}]},[]),.4);
});
test('a long table on one page has its head once, with the caption over it',()=>{
  const t=longParts(['\\caption{A}\\\\\\hline','\\hline\\endfirsthead\\hline','\\hline\\endhead',HL,HL]),pieces=longPieces(t,Array(4).fill(14.5),26);
  near(pieces[0].height,26+.4+14.5+.4);
  // Both heads are never in the body, and the first row stays with the head.
  assert.deepEqual(pieces.flatMap(p=>p.rows),[2,3]);
  assert.deepEqual(pieces.map(p=>p.penalty).slice(1,3),[10000,-51]);
  // What a page opens with under the repeated head: its two rules and its row.
  near(pieces[2].opens,15.3);assert.equal(pieces[2].headed,true);
  near(pieces.reduce((s,p)=>s+p.height,0),26+15.3+2*14.9);
});
test('the last \\hline may be alone on the next page; without \\hline there is nothing to leave there',()=>{
  const last=gaps=>longPieces(longParts(gaps),[14.5,14.5],0).at(-1);
  assert.deepEqual(last([HL,HL,HL]),{rows:[],lead:0,height:0,depth:0,penalty:-51,opens:12,headed:false,tail:true});
  assert.equal(last(['\\toprule','','\\bottomrule']).tail,undefined);
});
test('without a head the next page begins with the second half of an \\hline or on \\topskip',()=>{
  const pieces=longPieces(longParts([HL,HL,'','']),[14.5,14.5,14.5],0);
  near(pieces[1].opens,12);near(pieces[2].opens,1.85);
  assert.deepEqual(pieces.map(p=>p.depth),[0,4.35,4.35]);
});
test('a page ends under a rule of booktabs, never above it; one over some columns stays with the row under it',()=>{
  const [a,b]=longPieces(longParts(['\\toprule','\\midrule','']),[20.7,17.86,14.5],0);
  // The rule is in the first row; on the next page the space under it is gone, so its letters stand on \\topskip.
  near(a.height,.94+20.7+.59);assert.equal(a.depth,0);assert.equal(b.lead,0);near(b.height,17.86);near(b.opens,1.85-.65*5.167);
  // Under a head, which is put there before it, the space stays.
  const [,c,e]=longPieces(longParts(['\\toprule','\\midrule\\endhead','\\midrule','']),[20.7,17.86,17.86,14.5],0);
  near(c.height,17.86+.59);near(e.opens,.94+20.7+.59+.65*5.167);near(e.lead,0);
  const [f,g]=longPieces(longParts(['\\toprule','\\cmidrule{1-2}','']),[20.7,17.86,14.5],0);
  near(f.height,.94+20.7);near(g.lead,.4);
});
test('a foot closes the table: \\endlastfoot, or the foot of all pages',()=>{
  const t=longParts(['\\hline\\endhead\\hline','\\endfoot\\hline','\\hline\\endlastfoot','','']),p=longPieces(t,Array(4).fill(14.5),0);
  assert.equal(p.at(-1).closes,true);near(p.at(-1).height,14.5+.8);assert.equal(p.at(-1).headed,true);
  const only=longPieces(longParts([HL,'\\hline\\endfoot','','']),Array(3).fill(14.5),0);
  assert.equal(only.at(-1).closes,true);near(only.at(-1).height,15.3);

});
test('\\resizebox, \\scalebox and \\adjustbox scale a table',()=>{
  const length=t=>({'\\textwidth':453.6,'\\linewidth':453.6,'.5\\textwidth':226.8}[t.trim()]??null),of=(before,natural=543.6)=>scaleOf(before,natural,453.6,length);
  near(of('\\resizebox{\\textwidth}{!}{%\n'),.8344);near(of('\\resizebox{\\textwidth}{!}{',226.8),2);near(of('\\resizebox{.5\\textwidth}{!}{'),.4172);
  assert.equal(of('\\scalebox{0.8}{'),.8);near(of('\\adjustbox{max width=\\textwidth}{'),.8344);assert.equal(of('\\adjustbox{max width=\\textwidth}{',200),1);
  assert.equal(of('\\begin{table}\\centering'),1);
  // What nobody can say here stays at least on the paper.
  near(of('\\resizebox{\\mojesirka}{!}{'),.8344);near(of('\\resizebox{\\textwidth}{5cm}{'),.8344);assert.equal(of('\\resizebox{\\mojesirka}{!}{',300),1);
});
