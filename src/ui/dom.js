// Element builder. Text children are inserted as text nodes, so user data (recipe names) is never parsed as HTML.
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === false || value === null || value === undefined) continue;
    if (name.startsWith('on')) el.addEventListener(name.slice(2), value);
    else el.setAttribute(name, value === true ? '' : value);
  }
  el.append(...children.filter((c) => c !== false && c !== null && c !== undefined));
  return el;
}

// Stand-in for a view that is not ported yet; delete once no view uses it.
export function placeholder(title, ticket, text) {
  return h('m3e-card', { class: 'placeholder', variant: 'outlined' },
    h('div', { slot: 'content' }, h('h2', {}, title), h('p', {}, text), h('p', {}, `Not ported yet (#${ticket}).`)));
}
