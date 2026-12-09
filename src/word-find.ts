import type { Node } from "prosemirror-model";

export type FindMatch = { from:number; to:number; index?:number };

/**
 * Case-insensitive search in the text of each paragraph, heading or list item. A match may span
 * formatting (bold inside a word) but not a line break or a block boundary. Only reads the document.
 */
export function findMatches(doc:Node, query:string):FindMatch[] {
  const needle=query.toLocaleLowerCase("cs");
  if(!needle)return [];
  const out:FindMatch[]=[];
  doc.descendants((block,pos)=>{
    if(!block.isTextblock)return true;
    let text="";
    const at:number[]=[];
    block.forEach((child,offset)=>{
      const start=pos+1+offset;
      if(child.isText)for(let i=0;i<child.text!.length;i++){text+=child.text![i];at.push(start+i);}
      else{text+="\n";at.push(start);}
    });
    const hay=text.toLocaleLowerCase("cs");
    // Lower-casing keeps the length for Czech and Latin text; skip the block if it does not.
    if(hay.length!==text.length)return false;
    for(let i=hay.indexOf(needle);i>=0;i=hay.indexOf(needle,i+needle.length))
      out.push({from:at[i],to:at[i+needle.length-1]+1});
    return false;
  });
  return out;
}
