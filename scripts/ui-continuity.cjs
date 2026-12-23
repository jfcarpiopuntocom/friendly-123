'use strict';

// Serialized by Playwright. Parse both documents in the same engine without
// running the old app or opening a customer notebook.
function inventory(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return Array.from(doc.querySelectorAll('input,select,textarea,button'), el => {
    const attr = ['id','data-vista','data-lang','data-estado','data-i18n','onclick','name']
      .find(key => el.hasAttribute(key));
    const identity = attr ? attr + '=' + el.getAttribute(attr) : el.textContent.trim();
    const view = el.closest('section.vista')?.id || '';
    let hidden = false;
    for (let n = el; n; n = n.parentElement) {
      if (n.hidden || n.inert || n.style.display === 'none' || n.style.visibility === 'hidden' ||
          n.style.opacity === '0' || n.style.pointerEvents === 'none') hidden = true;
    }
    return {
      key: [view, el.localName, identity].join('/'), type: el.type,
      hidden, disabled: el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true',
      readOnly: !!el.readOnly, required: !!el.required, action: !!el.getAttribute('onclick'),
      limit: el.maxLength >= 0 ? el.maxLength : null,
      choices: Array.from(el.options || []).filter(o => !o.matches(':disabled') && !o.hidden).map(o => o.value)
    };
  });
}

function losses(before, after) {
  const errors = [];
  const indexed = new Map();
  for (const item of after) {
    if (!indexed.has(item.key)) indexed.set(item.key, []);
    indexed.get(item.key).push(item);
  }
  for (const old of before) {
    const matches = indexed.get(old.key);
    if (!matches?.length) { errors.push(old.key + ' missing'); continue; }
    const now = matches.shift();
    if (now.type !== old.type) errors.push(old.key + ' type changed');
    for (const flag of ['hidden','disabled','readOnly','required']) {
      if (!old[flag] && now[flag]) errors.push(old.key + ' became ' + flag);
    }
    if (old.action && !now.action) errors.push(old.key + ' lost handler');
    if ((now.limit ?? Infinity) < (old.limit ?? Infinity)) errors.push(old.key + ' shortened');
    for (const value of old.choices) if (!now.choices.includes(value)) errors.push(old.key + ' lost option ' + value);
  }
  for (const [key, rest] of indexed) {
    if (rest.length && before.some(old => old.key === key)) errors.push(key + ' duplicated');
  }
  return errors;
}
module.exports = {inventory, losses};
