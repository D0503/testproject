import JSON5 from 'json5';
import {isDeepStrictEqual} from 'node:util';

// Token positions let us change just the product reference without rewriting
// signing materials, JSON5 comments, or the rest of the project configuration.
function tokens(content) {
  const result=[];
  for(let i=0;i<content.length;) {
    if (/\s/.test(content[i])) {i++;continue;}
    if(content.startsWith('//',i)) {const end=content.indexOf('\n',i+2);i=end<0?content.length:end;continue;}
    if(content.startsWith('/*',i)) {const end=content.indexOf('*/',i+2);if(end<0)throw new Error('配置注释未闭合');i=end+2;continue;}
    const start=i;
    if(content[i]==='"'||content[i]==="'") {
      const quote=content[i++];
      while(i<content.length) {if(content[i]==='\\'){i+=2;continue;}if(content[i++]===quote)break;}
      result.push({start,end:i,value:JSON5.parse(content.slice(start,i)),kind:'string'});
    } else if('{}[]:,'.includes(content[i])) {
      result.push({start,end:++i,value:content[start],kind:'punctuation'});
    } else {
      while(i<content.length&&!/[\s{}\[\]:,]/.test(content[i])&&!content.startsWith('//',i)&&!content.startsWith('/*',i))i++;
      result.push({start,end:i,value:content.slice(start,i),kind:'literal'});
    }
  }
  return result;
}
function property(list,open,key) {
  let depth=0;
  for(let i=open+1;i<list.length;i++) {
    const token=list[i];
    if(token.kind==='punctuation') {
      if(token.value==='{'||token.value==='[')depth++;
      if(token.value==='}'||token.value===']') {if(depth===0)break;depth--;}
    }
    if(depth===0&&token.kind!=='punctuation'&&token.value===key&&list[i+1]?.value===':')return i+2;
  }
  return -1;
}

export function selectProductSigning(profile) {
  const product=profile?.app?.products?.[0];
  if(!product||typeof product.name!=='string'||!product.name.trim())throw new Error('原工程缺少有效的构建产品');
  if(typeof product.signingConfig==='string'&&product.signingConfig.trim())
    return {name:product.signingConfig,needsReference:false};
  if(product.signingConfig!==undefined&&product.signingConfig!==null&&product.signingConfig!=='')
    throw new Error('构建产品的 signingConfig 格式无效');
  const configs=profile.app.signingConfigs || [];
  if(!Array.isArray(configs))throw new Error('signingConfigs 必须是数组');
  if(configs.length>1)throw new Error('原工程存在多套签名配置，无法自动选择；请在 DevEco Studio 为当前产品明确选择签名配置后保存');
  if(!configs.length)return {name:null,needsReference:false};
  const name=configs[0]?.name;
  if(typeof name!=='string'||!name.trim())throw new Error('唯一签名配置缺少有效名称，请在 DevEco Studio 修正');
  return {name,needsReference:true};
}

export function addProductSigningReference(content,name) {
  const profile=JSON5.parse(content);
  const selected=selectProductSigning(profile);
  if(!selected.needsReference||selected.name!==name)throw new Error('工程签名选择已变化，请重新检查');
  const list=tokens(content);
  const app=property(list,0,'app');
  const products=app>=0?property(list,app,'products'):-1;
  const first=products+1;
  if(products<0||list[products]?.value!=='['||list[first]?.value!=='{')throw new Error('无法定位原工程构建产品');
  const existing=property(list,first,'signingConfig');
  let updated;
  if(existing>=0) {
    const token=list[existing];
    updated=content.slice(0,token.start)+JSON.stringify(name)+content.slice(token.end);
  } else {
    const start=list[first].end;
    updated=content.slice(0,start)+` "signingConfig": ${JSON.stringify(name)},`+content.slice(start);
  }
  profile.app.products[0].signingConfig=name;
  if(!isDeepStrictEqual(JSON5.parse(updated),profile))throw new Error('无法安全补齐签名引用，原配置保持不变');
  return updated;
}
