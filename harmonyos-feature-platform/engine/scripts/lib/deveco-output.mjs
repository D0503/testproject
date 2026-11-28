import {stripVTControlCharacters} from 'node:util';

// Only accept a complete JSON value at the beginning. Recognized informational
// lines are retained separately; arbitrary output must not become trusted JSON.
export function parseDevecoJson(stdout) {
  const raw = String(stdout ?? '');
  const text = stripVTControlCharacters(raw).replace(/^\uFEFF/, '').trimStart();
  if (text[0] !== '{' && text[0] !== '[') throw new Error('设备命令输出未以 JSON 对象或数组开头');
  const stack = [];
  let quoted = false, escaped = false, end = -1;
  for (let i=0;i<text.length;i++) {
    const char=text[i];
    if (quoted) {
      if (escaped) escaped=false;
      else if (char==='\\') escaped=true;
      else if (char==='"') quoted=false;
      continue;
    }
    if (char==='"') {quoted=true;continue;}
    if (char==='{' || char==='[') stack.push(char);
    else if (char==='}' || char===']') {
      if (stack.pop() !== (char==='}' ? '{' : '[')) throw new Error('设备命令 JSON 括号不匹配');
      if (!stack.length) {end=i+1;break;}
    }
  }
  if (end<0) throw new Error('设备命令 JSON 不完整');
  const content=text.slice(0,end);
  const value=JSON.parse(content);
  if (!value || typeof value!=='object') throw new Error('设备命令未返回 JSON 对象或数组');
  const notices=text.slice(end).trim().split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
  const notice = /^(?:(?:a\s+)?new\s+version(?:\s+[0-9][\w.+-]*)?\s+(?:is\s+)?available(?:[,.:]\s*(?:run|use)\s+`?devecocli\s+update`?(?:\s+to\s+upgrade)?)?[.!]?|(?:update|upgrade)\s+(?:is\s+)?available[.!]?|(?:run|use)\s+`?devecocli\s+update`?(?:\s+to\s+upgrade)?[.!]?)$/i;
  const componentNotice = /^new (cli|docs) version [0-9][\w.+-]* available, run `devecocli( docs)? update` to (?:update|upgrade)[.!]?$/i;
  const recognizedNotice = line => {
    if (notice.test(line)) return true;
    const match = componentNotice.exec(line);
    return !!match && (match[1].toLowerCase() === 'docs') === !!match[2];
  };
  if (notices.some(line=>!recognizedNotice(line))) throw new Error('设备命令 JSON 后存在无法识别的内容');
  return {value,content,notices,raw};
}

// Support direct nodes and documented wrappers, but reject arbitrary JSON and
// malformed attributes/children rather than treating them as a component tree.
export function parseDevecoLayout(stdout) {
  const parsed=parseDevecoJson(stdout);
  let found=false, count=0;
  const visit=value=>{
    if (!value || typeof value!=='object') return;
    if (++count>100000) throw new Error('组件树节点过多');
    if (Array.isArray(value)) {for(const item of value) visit(item);return;}
    if ('attributes' in value) {
      if (!value.attributes || typeof value.attributes!=='object' || Array.isArray(value.attributes)) throw new Error('组件树 attributes 无效');
      found=true;
    }
    if ('children' in value) {
      if (!Array.isArray(value.children)) throw new Error('组件树 children 无效');
      found=true;
    }
    if (['id','text','type','bounds'].some(key=>typeof value[key]==='string' || Array.isArray(value[key]))) found=true;
    for(const [key,child] of Object.entries(value)) if(key!=='attributes') visit(child);
  };
  visit(parsed.value);
  if (!found) throw new Error('设备命令返回的 JSON 不包含组件树节点');
  return parsed;
}
