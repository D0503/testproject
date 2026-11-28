// Both SDKs are bundled locally in vendor/ and loaded before app.js.
import { icon } from './ui.js';
let md;
export function renderMarkdown(text, { resolveAssetUrl, headingPrefix = 'md' } = {}) {
  md ||= window.markdownit({ html: true, linkify: true, breaks: false });
  const fragment = window.DOMPurify.sanitize(md.render(String(text ?? '')), {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['style', 'form', 'input', 'button'],
    FORBID_ATTR: ['style', 'srcset'],
    RETURN_DOM_FRAGMENT: true,
  });
  const anchors = new Map(), used = new Set();
  for (const heading of fragment.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    const slug = heading.textContent.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}_-]/gu, '') || 'section';
    let id = slug, number = 2;
    while (used.has(id)) id = `${slug}-${number++}`;
    used.add(id);
    const prefixed = `${headingPrefix}-${id}`;
    anchors.set(id, prefixed); heading.id = prefixed;
  }
  for (const element of fragment.querySelectorAll('[id]')) {
    if (element.matches('h1,h2,h3,h4,h5,h6')) continue;
    const id = element.id; element.id = `${headingPrefix}-${id}`; anchors.set(id, element.id);
  }
  for (const link of fragment.querySelectorAll('a[href]')) {
    const href = link.getAttribute('href');
    if (href.startsWith('#')) {
      let anchor = href.slice(1); try { anchor = decodeURIComponent(anchor); } catch { /* keep literal */ }
      if (anchors.has(anchor)) link.setAttribute('href', '#' + anchors.get(anchor));
    } else if (/^https?:\/\//i.test(href)) { link.target = '_blank'; link.rel = 'noopener noreferrer'; }
    else link.removeAttribute('href');
  }
  for (const image of fragment.querySelectorAll('img')) {
    const reference = image.getAttribute('src');
    if (!reference) { image.remove(); continue; }
    if (resolveAssetUrl && !/^(?:https?:|data:)/i.test(reference)) image.setAttribute('src', resolveAssetUrl(reference));
    else if (!/^(?:https?:|data:image\/(?:png|jpeg|webp|gif|bmp);)/i.test(reference)) { image.remove(); continue; }
    image.loading = 'lazy'; image.decoding = 'async'; image.classList.add('report-image');
    image.setAttribute('tabindex', '0'); image.setAttribute('role', 'button'); image.title = '点击放大截图';
    image.removeAttribute('height');
  }
  for (const table of fragment.querySelectorAll('table')) {
    const wrapper = document.createElement('div'); wrapper.className = 'markdown-table';
    table.replaceWith(wrapper); wrapper.append(table);
  }
  const container = document.createElement('div'); container.append(fragment);
  return container.innerHTML;
}

export function enhanceMarkdown(root) {
  root.onclick = (event) => {
    const anchor = event.target.closest('a[href^="#"]');
    if (anchor) {
      const id = anchor.getAttribute('href').slice(1), target = root.querySelector(`[id="${CSS.escape(id)}"]`);
      if (target) { event.preventDefault(); target.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
      return;
    }
    const image = event.target.closest('img.report-image');
    if (image && image.naturalWidth) openImage(image);
  };
  root.onkeydown = (event) => {
    if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('img.report-image')) {
      event.preventDefault(); if (event.target.naturalWidth) openImage(event.target);
    }
  };
  for (const image of root.querySelectorAll('img.report-image')) {
    const missing = () => {
      const message = document.createElement('p'); message.className = 'report-image-missing';
      message.textContent = `截图无法加载：${image.alt || '图片文件缺失或不可访问'}`;
      image.replaceWith(message);
    };
    image.addEventListener('error', missing, { once: true });
    if (image.complete && !image.naturalWidth) missing();
  }
}
function openImage(source) {
  const dialog = document.createElement('dialog'); dialog.className = 'report-image-dialog';
  const close = document.createElement('button'); close.className = 'close'; close.innerHTML = icon('close'); close.setAttribute('aria-label', '关闭截图');
  close.onclick = () => dialog.close();
  const image = document.createElement('img'); image.src = source.currentSrc || source.src; image.alt = source.alt;
  const caption = document.createElement('p'); caption.textContent = source.alt || '报告截图';
  dialog.append(close, caption, image);
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.body.append(dialog); dialog.showModal();
}
