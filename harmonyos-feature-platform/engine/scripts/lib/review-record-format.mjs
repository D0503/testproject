import {createHash} from 'node:crypto';

const digest=value=>createHash('sha256').update(value).digest('hex');

// Only recover a missing outer record brace. Never close an unfinished string,
// inner object/array, add a value, remove characters, or reinterpret JSON syntax.
function missingOuterBrace(raw) {
  const text=raw.trim();
  if (!text.startsWith('{') || !text.endsWith('}')) return false;
  const stack=[];
  let quoted=false,escaped=false;
  for (const char of text) {
    if (quoted) {
      if (escaped) escaped=false;
      else if (char==='\\') escaped=true;
      else if (char==='"') quoted=false;
      continue;
    }
    if (char==='"') quoted=true;
    else if (char==='{' || char==='[') stack.push(char);
    else if (char==='}' || char===']') {
      if (stack.pop()!==(char==='}'?'{':'[')) return false;
    }
  }
  return !quoted && !escaped && stack.length===1 && stack[0]==='{';
}

export function inspectReviewRecordsFormat(content) {
  if (Buffer.byteLength(content)>32*1024*1024) throw new Error('审查记录超过 32 MiB');
  const lines=content.split('\n'),repairs=[],errors=[];
  for (let index=0;index<lines.length;index++) {
    const original=lines[index];
    const raw=index===0?original.replace(/^\uFEFF/,''):original;
    if (!raw.trim()) continue;
    if (Buffer.byteLength(raw)>64*1024) {
      errors.push({line:index+1,message:'记录超过 64 KiB'});continue;
    }
    try {JSON.parse(raw);continue;} catch(error) {
      if (missingOuterBrace(raw)) {
        const fixed=original.replace(/(\s*)$/,'}$1');
        try {
          const value=JSON.parse(index===0?fixed.replace(/^\uFEFF/,''):fixed);
          if (typeof value.kind==='string' && value.value && typeof value.value==='object' && !Array.isArray(value.value)) {
            lines[index]=fixed;
            repairs.push({line:index+1,appended:'}',beforeSha256:digest(original),afterSha256:digest(fixed)});
            continue;
          }
        } catch {}
      }
      errors.push({line:index+1,message:error.message});
    }
  }
  const repairedContent=lines.join('\n');
  return {content:repairedContent,repairs,errors,originalSha256:digest(content),repairedSha256:digest(repairedContent)};
}
