import { displayDate } from './ui.js';

const toolStatuses = {pending:'等待执行', running:'执行中', completed:'已完成', error:'执行失败'};
const displayMessage = message => message.replace(/^(工具 [^：]+：)(pending|running|completed|error)(?=\s*(?:·|$))/,
  (_, prefix, status) => prefix + toolStatuses[status]);

export const nearBottom = (element) => element.scrollHeight - element.clientHeight - element.scrollTop <= 24;
export const formatLogs = (entries, stageId) =>
  entries
    .filter((entry) => !stageId || entry.stageId === stageId)
    .filter((entry) => entry.level === 'error' || !/^工具 (?:glob|read)：completed\s*$/.test(entry.message))
    .map((entry) => '[' + displayDate(entry.time) + '] ' + displayMessage(entry.message))
    .join('\n');

export function createLogPanel({
  request,
  isCurrent,
  output,
  moreButton,
  statusElement,
  followButton,
  onError = () => {},
}) {
  const caches = new Map(),
    pending = new Map();
  let currentId = null,
    stageId = '',
    follow = true,
    context = 0;
  function status(message) {
    const node = statusElement();
    if (node) node.textContent = message;
  }
  function track() {
    const element = output();
    if (element) {
      follow = nearBottom(element);
      updateFollow();
    }
  }
  function updateFollow() {
    const button = followButton();
    if (button) {
      button.textContent = follow ? '暂停跟随' : '跟随最新';
      button.setAttribute('aria-pressed', String(follow));
    }
  }
  function paint() {
    const element = output();
    if (!element || !isCurrent(currentId)) return;
    const cache = caches.get(currentId),
      text = formatLogs(cache?.logs || [], stageId) || '暂无日志';
    const previous = element.scrollTop;
    if (element.textContent !== text) {
      const previousText = element.textContent;
      if (previousText && text.startsWith(previousText) && element.append && element.ownerDocument)
        element.append(element.ownerDocument.createTextNode(text.slice(previousText.length)));
      else element.textContent = text;
    }
    if (follow) element.scrollTop = element.scrollHeight;
    else element.scrollTop = previous;
    const more = moreButton();
    if (more) more.hidden = !cache?.hasMore;
    updateFollow();
  }
  function attach(id, filter = '') {
    if (currentId !== id) {
      currentId = id;
      stageId = filter;
      follow = true;
      context++;
    } else if (stageId !== filter) {
      stageId = filter;
      context++;
    }
    const element = output();
    if (element) element.onscroll = track;
    paint();
  }
  function detach() {
    currentId = null;
    context++;
  }
  function setFilter(value) {
    stageId = value;
    context++;
    paint();
  }
  function toggleFollow() {
    follow = !follow;
    paint();
  }
  function read(id) {
    if (pending.has(id)) return pending.get(id);
    const generation = context;
    const promise = (async () => {
      if (id === currentId) status('正在读取日志…');
      try {
        const before = caches.get(id) || { logs: [], cursor: 0 };
        const result = await request(
          '/api/tasks/' + encodeURIComponent(id) + '/log?cursor=' + before.cursor + '&limit=200',
        );
        caches.set(id, { logs: [...before.logs, ...result.logs], cursor: result.cursor, hasMore: result.hasMore });
        if (id === currentId && generation === context && isCurrent(id)) {
          paint();
          status(result.hasMore ? '还有日志，可继续读取' : '已读取最新日志');
        }
      } catch (error) {
        if (id === currentId && generation === context && isCurrent(id)) {
          status('日志读取失败：' + error.message);
          onError(error);
        }
      } finally {
        pending.delete(id);
      }
    })();
    pending.set(id, promise);
    return promise;
  }
  return { caches, attach, detach, read, setFilter, toggleFollow, paint };
}
