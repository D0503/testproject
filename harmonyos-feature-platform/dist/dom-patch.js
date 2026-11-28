// Update matching DOM nodes in place so polling does not replace controls or scroll containers.
const nodeKey = (node) => (node.nodeType === 1 ? node.getAttribute('data-key') || node.id || null : null);
const compatible = (left, right) =>
  left.nodeType === right.nodeType &&
  (left.nodeType !== 1 || left.tagName === right.tagName) &&
  nodeKey(left) === nodeKey(right);

export function patchNode(current, next) {
  if (!compatible(current, next)) {
    const replacement = next.cloneNode(true);
    current.replaceWith(replacement);
    return replacement;
  }
  if (current.nodeType !== 1) {
    if (current.nodeValue !== next.nodeValue) current.nodeValue = next.nodeValue;
    return current;
  }
  const preserve = (name) =>
    name === 'data-busy' ||
    (name === 'disabled' && current.dataset.busy === 'true') ||
    (name === 'open' && current.tagName === 'DETAILS');
  for (const attribute of [...current.attributes]) {
    if (!preserve(attribute.name) && !next.hasAttribute(attribute.name)) current.removeAttribute(attribute.name);
  }
  for (const attribute of [...next.attributes]) {
    if (!preserve(attribute.name) && current.getAttribute(attribute.name) !== attribute.value)
      current.setAttribute(attribute.name, attribute.value);
  }
  if (current.hasAttribute('data-preserve-content')) return current;
  if (current.tagName === 'INPUT') {
    if (['checkbox', 'radio'].includes(current.type)) current.checked = next.checked;
    return current;
  }
  // The value entered by the user belongs to the existing control, not a polling response.
  if (current.tagName === 'TEXTAREA') return current;
  const selected = current.tagName === 'SELECT' ? current.value : null;
  patchChildren(current, next);
  if (selected !== null && [...current.options].some((option) => option.value === selected)) current.value = selected;
  return current;
}

export function patchChildren(current, next) {
  const existing = [...current.childNodes];
  const keyed = new Map(existing.map((node) => [nodeKey(node), node]).filter(([key]) => key));
  const used = new Set();
  let index = 0;
  for (const wanted of [...next.childNodes]) {
    const key = nodeKey(wanted);
    let node = key
      ? keyed.get(key)
      : existing.find((candidate) => !used.has(candidate) && !nodeKey(candidate) && compatible(candidate, wanted));
    if (node && !compatible(node, wanted)) node = null;
    if (node) {
      used.add(node);
      patchNode(node, wanted);
    } else node = wanted.cloneNode(true);
    const position = current.childNodes[index];
    if (position !== node) current.insertBefore(node, position || null);
    index++;
  }
  for (const node of existing) if (!used.has(node) && node.parentNode === current) node.remove();
}

export function patchHTML(element, html) {
  const focused = document.activeElement;
  const keepFocus = focused && element.contains(focused);
  const selection =
    keepFocus && typeof focused.selectionStart === 'number'
      ? [focused.selectionStart, focused.selectionEnd, focused.selectionDirection]
      : null;
  const template = document.createElement('template');
  template.innerHTML = html;
  patchChildren(element, template.content);
  if (keepFocus && element.contains(focused)) {
    if (document.activeElement !== focused) focused.focus({ preventScroll: true });
    if (selection) focused.setSelectionRange(...selection);
  }
}

export function appView() {
  return {
    set html(value) {
      patchHTML(document.querySelector('#app'), value);
    },
  };
}
