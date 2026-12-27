// WORD-CHECK-001: every text of the panel "Kontrola před odevzdáním" is readable in every built-in theme.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {BUILT_IN,contrast,mix,themeVariables} from '../src/themes.ts';

const css=readFileSync(new URL('../src/thesis-check.css',import.meta.url),'utf8').replace(/\/\*[\s\S]*?\*\//g,'');
const own=selector=>{
  const at=css.indexOf(selector+' {');assert.ok(at>=0,selector);
  return Object.fromEntries([...css.slice(at,css.indexOf('}',at)).matchAll(/(--tc-[\w-]+)\s*:\s*([^;]+);/g)].map(m=>[m[1],m[2].trim()]));
};
const light=own('#thesis-check'), dark=own(':root:not([data-theme="light"]) #thesis-check');
const colour=(text,vars)=>{
  text=text.replace(/var\((--[\w-]+)(?:,[^()]*)?\)/g,(_,name)=>{assert.ok(vars[name],name);return vars[name];});
  const m=/^color-mix\(in srgb, (#[0-9a-f]{6}) (\d+)%, (#[0-9a-f]{3,6})\)$/i.exec(text);
  if(m)return mix(m[3],m[1],Number(m[2])/100);
  assert.match(text,/^#[0-9a-f]{3,6}$/i,text);
  return text;
};
const property=(selector,name)=>new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\s*\\{[^}]*?[\\s{;]'+name+':\\s*([^;}]+)').exec(css)?.[1].trim();

test('texts of the panel reach 4.5:1 and the dots 3:1 in every theme',()=>{
  for(const theme of BUILT_IN){
    const vars=themeVariables(theme), set={...light,...theme.base==='dark'?dark:{}};
    const tc=name=>colour(set[name],vars), bg=vars['--bg'], panel=vars['--panel'];
    const pairs=[['errors',tc('--tc-err'),panel,4.5],['warnings',tc('--tc-warn'),panel,4.5],['information',tc('--tc-info'),panel,4.5],
      ['button',tc('--tc-accent'),bg,4.5],['action in the note',tc('--tc-accent'),bg,4.5],['button under the mouse',tc('--tc-on-accent'),tc('--tc-accent'),4.5],
      ['text',vars['--fg'],bg,4.5],['hint',vars['--fg-dim'],bg,4.5],['place',vars['--muted'],bg,4.5],['hint of the chosen one',vars['--fg-dim'],panel,4.5],['place of the chosen one',vars['--muted'],panel,4.5],
      ['dot of errors',tc('--tc-err'),bg,3],['dot of warnings',tc('--tc-warn-dot'),bg,3],['dot of information',tc('--tc-info'),bg,3]];
    for(const [what,fg,under,need] of pairs){const r=contrast(fg,under);assert.ok(r>=need,`${theme.id}: ${what} ${fg} on ${under} is ${r.toFixed(2)}:1`);}
  }
});

test('the rules use these colours, and the panel starts under the ribbon or the tabs',()=>{
  assert.equal(property('#thesis-check .tc-count[data-severity="upozornění"]','color'),'var(--tc-warn)');
  assert.equal(property('#thesis-check .tc-group[data-severity="upozornění"] .tc-dot','background'),'var(--tc-warn-dot)');
  assert.match(css,/\.tc-action:hover \{ background: var\(--tc-accent\); color: var\(--tc-on-accent\); \}/);
  assert.match(css,/#thesis-check \{[^}]*top: var\(--tc-top, 132px\)/);
  assert.match(css,/data-lab-mode="word"\]\[data-thesis-check\] #lab-projection \.lab-page \{[^}]*margin-right/,'the Word page makes room for the panel');
});
