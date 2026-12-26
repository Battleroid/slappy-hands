// The cards: title, room, results, problems.
const h = (tag, attributes = {}, ...children) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attributes)) if (k.startsWith('on')) e[k] = v; else if (k === 'style') e.setAttribute('style', v); else if (v === true) e.setAttribute(k, ''); else if (v !== false && v != null) e.setAttribute(k, v);
  e.append(...children.filter((c) => c != null && c !== false));
  return e;
};
const pick = (name, label, options, settings, changed) => h('fieldset', {}, h('legend', {}, label), ...options.map(([value, text]) => h('label', { class: 'pick' },
  h('input', { type: 'radio', name, value, checked: String(settings[name]) === String(value), onchange: () => { settings[name] = value; changed(); } }), h('span', {}, text))));

export function createMenu(root, settings) {
  const put = (...children) => { root.replaceChildren(h('section', { class: 'pack' }, ...children)); root.querySelector('button.big')?.focus({ preventScroll: true }); };
  let code;
  return {
    clear() { root.replaceChildren(); },
    wait(text, cancel) { put(h('h1', {}, 'Slappy'), h('p', {}, text), cancel && h('div', { class: 'row' }, h('button', { onclick: cancel }, 'Cancel'))); },
    problem(text, back) { put(h('h1', {}, 'Slappy'), h('p', { class: 'problem' }, text), h('div', { class: 'row' }, h('button', { onclick: back }, 'Try again'))); },
    home({ alone, host, join, changed, problem }) {
      code = h('input', { 'aria-label': 'Room code', maxlength: 4, placeholder: 'CODE', autocomplete: 'off', spellcheck: 'false' });
      put(
        h('h1', {}, 'Slappy'),
        h('dl', { class: 'how' },
          h('dt', {}, 'Swing'), h('dd', {}, 'Hold the button and circle the mouse.'),
          h('dt', {}, 'Slap'), h('dd', {}, 'Let go when the hand flies at the money.'),
          h('dt', {}, 'Drag'), h('dd', {}, 'Pull the mouse back until the bill is on your mat.'),
          h('dt', {}, 'Steal'), h('dd', {}, 'Any pile is fair game. First to $100 wins.')),
        problem && h('p', { class: 'problem' }, problem),
        h('button', { class: 'big', onclick: alone }, 'Play against bots'),
        h('div', { class: 'row' }, h('button', { onclick: host }, 'Host a room'),
          h('form', { class: 'field', onsubmit: (e) => { e.preventDefault(); if (code.value.trim().length === 4) join(code.value.trim().toUpperCase()); else code.focus(); } }, code, h('button', {}, 'Join'))),
        pick('level', 'Bots', [[0, 'Butterfingers'], [1, 'Sticky'], [2, 'Ruthless']], settings, changed),
        pick('quality', 'Picture', [['low', 'Fast'], ['medium', 'Nice'], ['high', 'Best']], settings, changed),
        pick('sound', 'Sound', [['on', 'On'], ['off', 'Off']], settings, changed));
    },
    fill(value) { if (code) { code.value = value.slice(0, 4).toUpperCase(); code.form.querySelector('button').focus(); } },
    pause({ waits, go, leave }) {
      put(h('h2', {}, waits ? 'Paused' : 'Hands off!'), h('p', {}, waits ? 'The table waits for you.' : 'The match goes on without you.'), h('button', { class: 'big', onclick: go }, 'Keep playing'), h('div', { class: 'row' }, h('button', { onclick: () => leave() }, 'Leave')));
    },
    lobby({ code: name, people, seat, host, start, leave }) {
      const link = `${location.origin}${location.pathname}?room=${name}`, copy = h('button', { onclick: async () => { try { await navigator.clipboard.writeText(link); copy.textContent = 'Copied'; } catch { copy.textContent = link; } } }, 'Copy link');
      put(
        h('h2', {}, 'Your room'), h('p', { class: 'code' }, name),
        h('ul', { class: 'people' }, ...people.map((p, s) => h('li', { style: `--gel:${['#1f9bff', '#ffd21a', '#ff3b2f', '#6fdc2c'][s]}` }, h('i'), s === seat ? 'You' : p ? p.name : 'A bot, until somebody joins'))),
        host ? h('button', { class: 'big', onclick: start }, 'Start') : h('p', {}, 'The host starts the match.'),
        h('div', { class: 'row' }, copy, h('button', { onclick: leave }, 'Leave')));
    },
    results({ money, won, again, canAgain, leave }) {
      put(
        h('h2', {}, won ? 'You’re loaded!' : `${money[0].name} cleaned up.`),
        h('table', { class: 'score' }, h('tbody', {}, ...money.map((p) => h('tr', {}, h('td', {}, h('span', { class: 'puffy', style: `color:${p.css}` }, p.name)), h('td', {}, `$${p.money}`))))),
        canAgain ? h('button', { class: 'big', onclick: again }, 'Play again') : h('p', {}, 'The host can start another.'),
        h('div', { class: 'row' }, h('button', { onclick: leave }, 'Leave')));
    },
  };
}
