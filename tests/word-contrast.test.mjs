// AUDIT-001 (ux-a11y-1): the Word page follows the theme, dark too; everything on it stays readable in both.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {BUILT_IN,contrast,mix,themeVariables} from '../src/themes.ts';

const css=['word-insert.css','hybrid-lab.css','word-compile.css'].map(f=>readFileSync(new URL('../src/'+f,import.meta.url),'utf8').replace(/\/\*[\s\S]*?\*\//g,'')).join('\n');
const rules=[...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m=>({selector:m[1].trim(),body:m[2]}));
/** The last value of a property in the rule with exactly this selector, as the page would take it. */
function value(selector,property){
  const found=rules.filter(r=>r.selector===selector);
  assert.ok(found.length,selector);
  const all=found.flatMap(r=>[...r.body.matchAll(new RegExp(`(?:^|;)\\s*${property}\\s*:([^;]+)`,'g'))].map(m=>m[1].trim()));
  return all.at(-1)??null;
}
/** A colour of CSS (hex, var(), color-mix over the page, rgba) as a hex colour on the page of a theme. */
function resolve(text,vars,under){
  text=text.replace(/!important/,'').trim().replace(/var\((--[\w-]+)\)/g,(_,name)=>vars[name]);
  let m=/^color-mix\(in srgb,\s*(#[0-9a-f]{3,6})\s+(\d+)%,\s*transparent\)$/i.exec(text);
  if(m)return mix(under,m[1],Number(m[2])/100);
  m=/^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/i.exec(text);
  if(m)return mix(under,'#'+[m[1],m[2],m[3]].map(v=>Number(v).toString(16).padStart(2,'0')).join(''),Number(m[4]));
  assert.match(text,/^#[0-9a-f]{3,6}$/i,text);
  return text;
}
// [what, the rule with the background (or null for the page), the rule with the text colour (or null: the text of the page)]
const PAIRS=[
  ['table header','.lab-table th',null],['cell being typed in','.lab-table td:focus,.lab-table th:focus',null],
  ['object under the mouse','.lab-page .lab-object[data-object]:hover',null],['caption',null,'.lab-cap'],
  ['caption being typed in','.lab-cap-text:focus','.lab-cap'],['caption of the author being typed in','.lab-cap-rich:focus-within','.lab-cap'],
  ['locked caption',null,'.lab-cap-locked'],['note under a table',null,'.lab-obj-note'],['footnotes',null,'.lab-footnotes'],
  ['footnote mark',null,'sup.lab-fn'],['formula under the mouse','.lab-math:hover',null],['missing picture',null,'.lab-fig-missing'],
  ['old number',null,'.lab-cap-num[data-number=old]::before,.lab-ref[data-number=old] .lab-num,.lab-eq[data-number=old]::after'],
  ['title of a part (Abstrakt, Klíčová slova)',null,'.lab-paper-title .lab-paper-chip'],['text under a title',null,'.lab-paper-title .lab-paper-text'],
  ['added text','.lab-rev-added','.lab-rev-added'],['deleted text',null,'.lab-rev-deleted del,.lab-rev-replaced del'],['commented text','.lab-rev-note','.lab-rev-note'],
];

// The locked parts: [what, the rule with the background, the rule with the text colour, how both look in every light theme].
const LOCKED=[
  ['locked part','.lab-paper-chip','.lab-paper-chip','#f3f3f6','#555'],['locked part under the mouse','.lab-paper-chip:hover','.lab-paper-chip','#ebebf1','#555'],
  ['text of a locked part','.lab-paper-chip','.lab-paper-text','#f3f3f6','#333'],['text of a locked part under the mouse','.lab-paper-chip:hover','.lab-paper-text','#ebebf1','#333'],
  ['locked LaTeX in the text','.lab-raw','.lab-raw','#ececf1','#333'],['label of an item','.lab-labelled::before','.lab-labelled::before','#ececf1','#333'],
  ['locked cell','.lab-foreign-table td.lab-cell-locked','.lab-foreign-table td.lab-cell-locked','#eeedf3','#555'],
  ['locked line',':root[data-lab-mode=word] .lab-word-chip',':root[data-lab-mode=word] .lab-word-chip','#eeedf3','#5b5873'],
  ['locked line under the mouse',':root[data-lab-mode=word] .lab-word-chip',':root[data-lab-mode=word] .lab-word-chip:hover','#eeedf3','#4b3a9c'],
];
test('locked parts of the Word page are dark and readable in every dark theme, and look as before in the light ones',()=>{
  const DARK=':root:not([data-theme=light])';
  const lock=Object.fromEntries(rules.filter(r=>r.selector===DARK).flatMap(r=>[...r.body.matchAll(/(--lock-[\w-]+)\s*:\s*([^;]+)/g)].map(m=>[m[1],m[2].trim()])));
  assert.ok(lock['--lock-bg']);
  assert.ok(rules.every(r=>r.selector===DARK||!/--lock-[\w-]+\s*:/.test(r.body)),'only the dark themes set these colours');
  // var(--lock-x, light value): the light value stands where the theme does not set the colour (--ws-accent is never set).
  const colour=(text,vars)=>{for(let i=0;i<3;i++)text=text.replace(/var\((--[\w-]+)(?:,\s*([^()]*))?\)/g,(_,name,other)=>vars[name]??other);return text.trim();};
  for(const theme of BUILT_IN){
    const dark=theme.base==='dark', own=themeVariables(theme), vars=dark?{...own,...lock}:own, page=own['--bg'];
    for(const [what,bgRule,fgRule,lightBg,lightFg] of LOCKED){
      const read=(rule,property)=>{let v=value(rule,property);for(let i=0;i<4&&/var\(/.test(v);i++)v=colour(v,vars);return v;};
      const bg=read(bgRule,'background'), fg=read(fgRule,'color');
      if(!dark){assert.deepEqual([bg,fg],[lightBg,lightFg],`${theme.id}: ${what}`);continue;}
      const ratio=contrast(fg,bg);
      assert.ok(ratio>=4.5,`${theme.id}: ${what} ${fg} on ${bg} is ${ratio.toFixed(2)}:1`);
      assert.ok(bg!==page&&contrast(bg,page)<2,`${theme.id}: ${what} ${bg} differs from the page ${page}, but does not shine on it`);
    }
  }
});

test('text on the Word page reaches 4.5:1 in the light and the dark theme',()=>{
  for(const id of ['tul-light','tul-dark']){
    const vars=themeVariables(BUILT_IN.find(t=>t.id===id)), page=vars['--bg'];
    for(const [what,bgRule,fgRule] of PAIRS){
      const bg=bgRule?resolve(value(bgRule,'background(?:-color)?')??'transparent',vars,page):page;
      const fg=resolve((fgRule&&value(fgRule,'color'))??'var(--fg)',vars,bg);
      const ratio=contrast(fg,bg);
      assert.ok(ratio>=4.5,`${id}: ${what} ${fg} on ${bg} is ${ratio.toFixed(2)}:1`);
    }
  }
});
