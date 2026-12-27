// AUDIT-001: text typed into a cell or a caption is written before a save, a close or a change of the file, and after a pause.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {commitPendingFields,holdsTyped,PENDING_DELAY,pendingSoon} from '../src/word-pending.ts';
import {nextTab} from '../src/word-tabs.ts';

const node=parentElement=>({parentElement});
const withFocus=(activeElement,run)=>{const was=globalThis.document;globalThis.document={activeElement};try{return run();}finally{globalThis.document=was;}};

test('only the object with the caret writes its text, found from the focused field upwards',()=>{
  const page=node(null), card=node(page), cell=node(node(card)), other=node(page);
  const calls=[];
  holdsTyped(card,()=>calls.push('card'));holdsTyped(other,()=>calls.push('other'));
  withFocus(cell,commitPendingFields);
  assert.deepEqual(calls,['card']);
  // A field with its own text (a cell of the author's table) goes before the object around it.
  holdsTyped(cell,()=>calls.push('cell'));
  withFocus(cell,commitPendingFields);
  assert.deepEqual(calls,['card','cell']);
  withFocus(page,commitPendingFields);withFocus(null,commitPendingFields);
  assert.equal(calls.length,2);
});

test('a pause in typing writes the text once; a failing write never stops the save',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const field=node(null);let written=0;
  holdsTyped(field,()=>{written++;});
  globalThis.document={activeElement:field};
  try{
    pendingSoon();t.mock.timers.tick(PENDING_DELAY-1);pendingSoon();t.mock.timers.tick(PENDING_DELAY-1);
    assert.equal(written,0);
    t.mock.timers.tick(1);assert.equal(written,1);
    pendingSoon();commitPendingFields();t.mock.timers.tick(PENDING_DELAY*2);assert.equal(written,2);
    holdsTyped(field,()=>{throw Error('x');});
    assert.doesNotThrow(commitPendingFields);
  }finally{delete globalThis.document;}
});

test('saving, closing the window, tabs and projects write the typed text before they ask whether anything is unsaved',()=>{
  const body=(file,start)=>{const text=readFileSync(new URL('../src/'+file,import.meta.url),'utf8'), at=text.indexOf(start);assert.ok(at>=0,start);return text.slice(at,text.indexOf('\n}\n',at));};
  for(const [file,start,asks] of [['close-guard.ts','export async function confirmClose','hasUnsaved()'],['close-guard.ts','export function initCloseGuard','hasUnsaved()'],['project.ts','export async function save()','!dirty'],
    ['project.ts','export async function openFile','if (dirty)'],['project.ts','export async function openProject','if (dirty)'],['project.ts','export async function closeProject','if (dirty)'],['tabs.ts','export async function closeTab','if (dirty)']]){
    const text=body(file,start), at=text.indexOf('commitPendingFields()');
    assert.ok(at>=0&&at<text.indexOf(asks),file+' '+start);
  }
});

test('the arrow keys, Home and End move over the ribbon tabs and around',()=>{
  const tabs=['home','insert','refs','review'];
  assert.equal(nextTab(tabs,'home','ArrowRight'),'insert');assert.equal(nextTab(tabs,'review','ArrowRight'),'home');
  assert.equal(nextTab(tabs,'home','ArrowLeft'),'review');assert.equal(nextTab(tabs,'refs','ArrowLeft'),'insert');
  assert.equal(nextTab(tabs,'refs','Home'),'home');assert.equal(nextTab(tabs,'home','End'),'review');
  for(const key of ['Tab','Enter','ArrowDown','a'])assert.equal(nextTab(tabs,'home',key),null);
  assert.equal(nextTab(tabs,'file','ArrowRight'),null);
});
