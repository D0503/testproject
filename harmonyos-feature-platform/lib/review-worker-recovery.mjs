import {mkdir,readFile,writeFile,realpath,stat,unlink} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {hasEmptyAssistantMessage} from './backends/opencode.mjs';

export async function runReviewWorkerWithRecovery({directory,run,shouldStop,log,sessionId}) {
  try {return await run({});} catch(error) {
    if (!hasEmptyAssistantMessage(error.message) || shouldStop()) throw error;
    const archive=path.join(directory,`session-recovery-${randomUUID()}`);
    await mkdir(archive,{mode:0o700});
    const files=[];
    const root=await realpath(directory);
    for (const name of ['records.jsonl','result.json']) {
      const source=path.join(directory,name);
      try {
        const resolved=await realpath(source),relative=path.relative(root,resolved);
        if (relative.startsWith('..'+path.sep) || relative==='..' || path.isAbsolute(relative)) throw new Error('审查恢复文件路径越界');
        if ((await stat(resolved)).size>32*1024*1024) throw new Error('审查恢复文件超过 32 MiB');
        const content=await readFile(resolved),target=path.join(archive,name);
        await writeFile(target,content,{mode:0o600,flag:'wx'});
        files.push({source,path:target,sha256:createHash('sha256').update(content).digest('hex')});
      } catch(failure) {if (failure.code!=='ENOENT') throw failure;}
    }
    await writeFile(path.join(archive,'recovery.json'),JSON.stringify({reason:'empty_assistant_message',
      error:error.message,previousSessionId:sessionId() || null,files,at:new Date().toISOString()},null,2),{mode:0o600,flag:'wx'});
    if (shouldStop()) throw error;
    // A completed status left by the failed process must not complete the retry.
    await unlink(path.join(directory,'result.json')).catch(failure=>{if(failure.code!=='ENOENT')throw failure;});
    await log('检测到空 assistant 消息，隔离本组会话并自动恢复（1/1）；保留已落盘记录，其他已完成组不重跑。');
    if (shouldStop()) throw error;
    return run({databaseName:`opencode-recovery-${randomUUID()}.db`,archive,
      promptSuffix:`\n本组空 assistant 历史恢复（1/1）：使用全新会话和数据库，不续接旧 session。先读取 ${archive}/recovery.json 及其中保存的原始记录，并核对本目录仍保留的 records.jsonl。仅补齐未完成工作，不重新全量审查，不丢失已保存发现、证据与阅读台账。原始记录不是已校验继承基线；在 context.output 指定原路径保留并提交完整 records.jsonl，重新写 result.json；未完成须如实 partial/waiting，不凭旧 completed 声明完成。`});
  }
}
