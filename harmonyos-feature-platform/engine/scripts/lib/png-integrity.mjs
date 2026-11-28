import {inflateSync} from 'node:zlib';
import {createHash} from 'node:crypto';
const signature = Buffer.from([137,80,78,71,13,10,26,10]);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit=0; bit<8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
export function validateAndRepairPng(bytes) {
  if (!bytes.subarray(0,8).equals(signature)) throw new Error('PNG 文件签名无效');
  const kept=[signature], idat=[], removed=[];
  let position=8, header, ended=false, dataEnded=false;
  while(position<bytes.length) {
    if(position+12>bytes.length) throw new Error('PNG 数据块截断');
    const size=bytes.readUInt32BE(position), end=position+12+size;
    if(end>bytes.length) throw new Error('PNG 数据块长度无效');
    const type=bytes.toString('ascii',position+4,position+8);
    if(!/^[A-Za-z]{4}$/.test(type)) throw new Error('PNG 数据块类型无效');
    const chunk=bytes.subarray(position,end), data=chunk.subarray(8,8+size);
    if(!header && type!=='IHDR') throw new Error('PNG 缺少首个 IHDR');
    const valid=crc32(chunk.subarray(4,8+size))===chunk.readUInt32BE(8+size);
    if(!valid) {
      if(!['zTXt','tEXt','iTXt'].includes(type)) throw new Error(`PNG ${type} CRC 校验失败，不能安全修复`);
      removed.push({type,reason:'CRC mismatch'});
    } else {
      if(type==='acTL') throw new Error('按用户偏好跳过 APNG 动图');
      if(type==='IHDR') {if(header || size!==13) throw new Error('PNG IHDR 无效');header=Buffer.from(data);}
      if(type==='IDAT') {if(dataEnded) throw new Error('PNG IDAT 顺序无效');idat.push(data);}
      else if(idat.length) dataEnded=true;
      if(type==='IEND') {if(size!==0) throw new Error('PNG IEND 无效');ended=true;}
      kept.push(chunk);
    }
    position=end;
    if(ended) break;
  }
  if(!ended || position!==bytes.length || !idat.length) throw new Error('PNG 不完整或包含尾随数据');
  const w=header.readUInt32BE(0),h=header.readUInt32BE(4),depth=header[8],color=header[9];
  const channels={0:1,2:3,3:1,4:2,6:4}[color];
  const depths={0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]};
  if(!w||!h||w*h>40_000_000||!channels||!depths[color].includes(depth)||header[10]||header[11]||header[12]>1) throw new Error('PNG 图像参数无效或过大');
  const passes=header[12]?[[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]]:[[0,0,1,1]];
  const rows=[];let expected=0;
  for(const [x,y,dx,dy] of passes) {
    const pw=Math.max(0,Math.ceil((w-x)/dx)),ph=Math.max(0,Math.ceil((h-y)/dy));
    if(!pw||!ph) continue;
    const row=1+Math.ceil(pw*channels*depth/8);expected+=row*ph;rows.push([row,ph]);
  }
  if(expected>160*1024*1024) throw new Error('PNG 解压大小超过限制');
  const pixels=inflateSync(Buffer.concat(idat),{maxOutputLength:expected+1});
  if(pixels.length!==expected) throw new Error('PNG 像素数据长度错误');
  let offset=0;for(const [row,count] of rows) for(let i=0;i<count;i++,offset+=row) if(pixels[offset]>4) throw new Error('PNG 行过滤器无效');
  return {bytes:removed.length?Buffer.concat(kept):bytes,repaired:removed.length>0,removedChunks:removed,
    originalSha256:digest(bytes),pixelDataSha256:digest(pixels),width:w,height:h};
}
