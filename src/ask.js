// The Pi question window: tabs per question, options with
// descriptions, a free "Type something." answer, Submit, Esc. A port of Pi's examples/extensions/questionnaire.ts
// plus multi-select, modelled on Claude Code's AskUserQuestion: a question with `multiSelect: true` shows
// checkboxes (Space/Enter toggles) and a Next/Submit row instead of answering on the first Enter.
// Nothing here imports Pi packages or pi-tui: omp 19 removed the pi-tui component API, so the window is a
// plain { render(width), handleInput(data) } rows object with its own key decoding, width/wrap helpers and editor.
export const ASK_LIMITS = { questions: 4, minOptions: 2, options: 4, header: 12, context: 600 };
const OTHER_LABEL = 'Type something.';
const text = (value) => (typeof value === 'string' ? value.trim() : '');
const CURSOR_MARKER = '\x1b_pi:c\x07';
const ANSI_PATTERN = '\\x1b(?:\\[[0-?]*[ -/]*[@-~]|[\\]_][^\\x07\\x1b]*(?:\\x07|\\x1b\\\\))';
const ANSI_GLOBAL = new RegExp(ANSI_PATTERN, 'g');
const ANSI_AT = new RegExp(ANSI_PATTERN, 'y');
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
function graphemeWidth(segment) {
  if (!segment) return 0;
  if (/\p{Extended_Pictographic}/u.test(segment) || segment.includes('\ufe0f')) return 2;
  const cp = segment.codePointAt(0);
  if (cp === undefined || cp < 32 || (cp >= 0x7f && cp < 0xa0)) return 0;
  if (/\p{Mark}|\p{Default_Ignorable_Code_Point}/u.test(segment)) return 0;
  if (
    (cp >= 0x1100 && cp <= 0x115f) || cp === 0x2329 || cp === 0x232a
    || (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f)
    || (cp >= 0xac00 && cp <= 0xd7a3) || (cp >= 0xf900 && cp <= 0xfaff)
    || (cp >= 0xfe10 && cp <= 0xfe19) || (cp >= 0xfe30 && cp <= 0xfe6f)
    || (cp >= 0xff00 && cp <= 0xff60) || (cp >= 0xffe0 && cp <= 0xffe6)
    || (cp >= 0x1f300 && cp <= 0x1faff) || (cp >= 0x20000 && cp <= 0x3fffd)
  ) return 2;
  return 1;
}
function visibleWidth(value) {
  let width = 0;
  for (const { segment } of graphemes.segment(String(value).replace(ANSI_GLOBAL, ''))) width += graphemeWidth(segment);
  return width;
}
function tokenize(value) {
  const tokens = [];
  let index = 0;
  while (index < value.length) {
    ANSI_AT.lastIndex = index;
    const ansi = ANSI_AT.exec(value);
    if (ansi) { tokens.push({ ansi: ansi[0] }); index += ansi[0].length; continue; }
    const cp = value.codePointAt(index);
    let chunk = String.fromCodePoint(cp);
    index += chunk.length;
    while (index < value.length) {
      const next = value.codePointAt(index);
      const nextChunk = String.fromCodePoint(next);
      if (!/\p{Mark}|\u200d|\ufe0f/u.test(nextChunk)) break;
      chunk += nextChunk;
      index += nextChunk.length;
    }
    tokens.push({ chunk });
  }
  return tokens;
}
function wrapTextWithAnsi(value, width) {
  const maxWidth = Math.max(1, width);
  const lines = [];
  for (const rawLine of String(value).split('\n')) {
    let line = '';
    let lineWidth = 0;
    let active = '';
    for (const token of tokenize(rawLine)) {
      if (token.ansi) {
        line += token.ansi;
        if (token.ansi.endsWith('m')) active = /^\x1b\[0?m$/.test(token.ansi) ? '' : active + token.ansi;
        continue;
      }
      const w = graphemeWidth(token.chunk);
      if (lineWidth > 0 && lineWidth + w > maxWidth) {
        lines.push(line + (active ? '\x1b[0m' : ''));
        line = active;
        lineWidth = 0;
      }
      line += token.chunk;
      lineWidth += w;
    }
    lines.push(line);
  }
  return lines.length ? lines : [''];
}
const KEY_SEQUENCES = new Map([
  ['\x1b', 'escape'], ['\r', 'enter'], ['\n', 'enter'], ['\x1bOM', 'enter'],
  ['\t', 'tab'], ['\x1b[Z', 'shift+tab'], [' ', 'space'], ['\x7f', 'backspace'], ['\x08', 'backspace'],
  ['\x1b[A', 'up'], ['\x1bOA', 'up'], ['\x1b[B', 'down'], ['\x1bOB', 'down'],
  ['\x1b[C', 'right'], ['\x1bOC', 'right'], ['\x1b[D', 'left'], ['\x1bOD', 'left'],
  ['\x1b[H', 'home'], ['\x1bOH', 'home'], ['\x1b[1~', 'home'], ['\x1b[7~', 'home'],
  ['\x1b[F', 'end'], ['\x1bOF', 'end'], ['\x1b[4~', 'end'], ['\x1b[8~', 'end'],
  ['\x1b[3~', 'delete'], ['\x1b[5~', 'pageUp'], ['\x1b[[5~', 'pageUp'],
  ['\x1b[6~', 'pageDown'], ['\x1b[[6~', 'pageDown'],
]);
const KITTY_KEYS = new Map([
  [27, 'escape'], [9, 'tab'], [13, 'enter'], [57414, 'enter'], [32, 'space'], [127, 'backspace'], [8, 'backspace'],
  [57417, 'left'], [57418, 'right'], [57419, 'up'], [57420, 'down'],
  [57421, 'pageUp'], [57422, 'pageDown'], [57423, 'home'], [57424, 'end'], [57426, 'delete'],
]);
function kittyKey(codepoint, modifier) {
  const effectiveModifier = modifier & ~(64 | 128);
  const key = KITTY_KEYS.get(codepoint);
  if (key === 'tab' && (effectiveModifier & 1)) return 'shift+tab';
  if (key) return key;
  if (effectiveModifier === 0 || effectiveModifier === 1) {
    if (codepoint >= 32 && !(codepoint >= 0x7f && codepoint < 0xa0) && !(codepoint >= 0xe000 && codepoint <= 0xf8ff)) {
      return { text: String.fromCodePoint(codepoint) };
    }
  }
  return undefined;
}
/** Decodes one terminal input chunk into { key } or { text }. Unknown escape sequences are ignored. */
function parseInput(data) {
  if (typeof data !== 'string' || data.length === 0) return {};
  const csiU = data.match(/^\x1b\[(\d+)(?::(\d*))?(?::(\d+))?(?:;(\d+))?(?::(\d+))?u$/);
  if (csiU) {
    if (csiU[5] && Number(csiU[5]) === 3) return { key: 'release' };
    const codepoint = Number(csiU[1]);
    const shifted = csiU[2] ? Number(csiU[2]) : undefined;
    const modifier = (csiU[4] ? Number(csiU[4]) : 1) - 1;
    const decoded = kittyKey(codepoint, modifier);
    if (typeof decoded === 'string') return { key: decoded };
    if (decoded) {
      if (shifted !== undefined) decoded.text = String.fromCodePoint(shifted);
      return decoded;
    }
    return { key: 'unknown' };
  }
  const arrow = data.match(/^\x1b\[1;(\d+)(?::(\d+))?([ABCD])$/);
  if (arrow) {
    if (arrow[2] && Number(arrow[2]) === 3) return { key: 'release' };
    const modifier = Number(arrow[1]) - 1;
    if (modifier === 0) return { key: { A: 'up', B: 'down', C: 'right', D: 'left' }[arrow[3]] };
    return { key: 'unknown' };
  }
  const func = data.match(/^\x1b\[(\d+)(?:;(\d+))?(?::(\d+))?~$/);
  if (func) {
    if (func[3] && Number(func[3]) === 3) return { key: 'release' };
    const modifier = func[2] ? Number(func[2]) - 1 : 0;
    if (modifier === 0) {
      const key = { 3: 'delete', 5: 'pageUp', 6: 'pageDown', 7: 'home', 8: 'end' }[Number(func[1])];
      if (key) return { key };
    }
    return { key: 'unknown' };
  }
  const homeEnd = data.match(/^\x1b\[1;(\d+)(?::(\d+))?([HF])$/);
  if (homeEnd) {
    if (homeEnd[2] && Number(homeEnd[2]) === 3) return { key: 'release' };
    if (Number(homeEnd[1]) === 1) return { key: homeEnd[3] === 'H' ? 'home' : 'end' };
    return { key: 'unknown' };
  }
  const sequence = KEY_SEQUENCES.get(data);
  if (sequence) return { key: sequence };
  if (data.length === 1) {
    const code = data.charCodeAt(0);
    if (code >= 32 && code !== 127) return { text: data };
    return { key: 'unknown' };
  }
  if (!/[\x00-\x08\x0b-\x1f\x7f]/.test(data) && !data.startsWith('\x1b')) return { text: data };
  return { key: 'unknown' };
}

/** Checks and trims the tool parameters: { ok: true, questions } or { ok: false, error }. */
export function normalizeAskParams(params) {
  const raw = Array.isArray(params?.questions) ? params.questions : [];
  if (raw.length < 1 || raw.length > ASK_LIMITS.questions) {
    return { ok: false, error: `${raw.length} questions (1-${ASK_LIMITS.questions} allowed)` };
  }
  const questions = [];
  for (const [index, item] of raw.entries()) {
    const where = `question ${index + 1}`;
    const question = text(item?.question);
    const header = text(item?.header);
    // Optional context is displayed above the question.
    const context = text(item?.context);
    const options = Array.isArray(item?.options) ? item.options : [];
    const multiSelect = item?.multiSelect ?? false;
    if (typeof multiSelect !== 'boolean') return { ok: false, error: `${where}: multiSelect must be true or false` };
    if (!question) return { ok: false, error: `${where}: empty question text` };
    if (!header) return { ok: false, error: `${where}: empty header` };
    if (header.length > ASK_LIMITS.header) {
      return { ok: false, error: `${where}: header "${header}" is ${header.length} characters (up to ${ASK_LIMITS.header})` };
    }
    if (context.length > ASK_LIMITS.context) {
      return { ok: false, error: `${where}: context is ${context.length} characters (up to ${ASK_LIMITS.context})` };
    }
    if (options.length < ASK_LIMITS.minOptions || options.length > ASK_LIMITS.options) {
      return { ok: false, error: `${where}: ${options.length} options (${ASK_LIMITS.minOptions}-${ASK_LIMITS.options} allowed)` };
    }
    const normalized = options.map((option) => ({ label: text(option?.label), description: text(option?.description) }));
    const labels = new Set();
    for (const { label } of normalized) {
      if (!label) return { ok: false, error: `${where}: an option without a label` };
      if (labels.has(label)) return { ok: false, error: `${where}: duplicate option "${label}"` };
      labels.add(label);
    }
    questions.push({ question, header, context, multiSelect, options: normalized });
  }
  return { ok: true, questions };
}

/** The text the agent gets back from the tool. */
export function askResultText({ answers = [], cancelled = false, reason, status = reason, mode, error } = {}) {
  if (status === 'invalid') {
    return `Invalid questions: ${error}. Limits: 1-${ASK_LIMITS.questions} questions, a header of up to ${ASK_LIMITS.header} characters, `
      + `a context of up to ${ASK_LIMITS.context} characters, ${ASK_LIMITS.minOptions}-${ASK_LIMITS.options} options each; shorten the context or split the questions into several calls.`;
  }
  if (status === 'no-ui') return `No interactive terminal UI (mode ${mode}). Ask the same questions as numbered text instead.`;
  if (status === 'aborted') return 'The questions were interrupted before an answer.';
  if (cancelled || status === 'cancelled') return 'The user cancelled the questions (Esc); nothing was answered.';
  return answers.map(describeAnswer).join('\n');
}

function describeAnswer({ header, kind, label, selections }) {
  if (kind !== 'multi') return `${header}: ${kind === 'text' ? 'wrote' : 'selected'} "${label}"`;
  const quote = (kindOfPick) => selections.filter((pick) => pick.kind === kindOfPick).map((pick) => `"${pick.label}"`).join(', ');
  const parts = [];
  if (selections.some((pick) => pick.kind === 'option')) parts.push(`selected ${quote('option')}`);
  if (selections.some((pick) => pick.kind === 'text')) parts.push(`wrote ${quote('text')}`);
  return `${header}: ${parts.join('; ')}`;
}

/**
 * The component for ctx.ui.custom. done({ answers, cancelled, reason? }) is called exactly once:
 * on Submit, Esc, or when `signal` aborts (ctx.ui.custom takes no signal, so the component listens itself).
 * It returns a rows object, which both Pi's custom component API and omp's pi-tui replacement draw.
 */
export function createAskComponent({ questions, tui, theme, signal, done }) {
  const hasTabs = questions.length > 1;
  const submitTab = questions.length;
  const answers = new Map(); // single-select: question index -> { header, kind, label }
  const picks = new Map(); // multi-select: question index -> { chosen: Set of option indexes, text: typed answer or '' }
  let tab = 0;
  let cursor = 0;
  let editing = false;
  let focused = false;
  let notice = ''; // a one-line warning under the options; the next key clears it
  let finished = false;
  let cachedLines;
  let cachedWidth;
  let editorText = '';
  let editorCursor = 0;
  const onAbort = () => finish({ answers: [], cancelled: true, reason: 'aborted' });
  function finish(result) {
    if (finished) return;
    finished = true;
    signal?.removeEventListener('abort', onAbort);
    done(result);
  }
  signal?.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) onAbort();

  const refresh = () => {
    cachedLines = undefined;
    if (typeof tui?.requestRender === 'function') tui.requestRender();
  };
  const pickOf = (index) => {
    if (!picks.has(index)) picks.set(index, { chosen: new Set(), text: '' });
    return picks.get(index);
  };
  // A multi-select answer is read live from the checkboxes, so Submit always sends what the tab shows.
  // Nothing checked and nothing typed is no answer: it must not read as approval.
  function answerFor(index) {
    const { header, multiSelect, options } = questions[index];
    if (!multiSelect) return answers.get(index);
    const pick = pickOf(index);
    const selections = options.flatMap((option, i) => (pick.chosen.has(i) ? [{ kind: 'option', label: option.label }] : []));
    if (pick.text) selections.push({ kind: 'text', label: pick.text });
    if (!selections.length) return undefined;
    return { header, kind: 'multi', label: selections.map((item) => item.label).join(', '), selections };
  }
  const allAnswered = () => questions.every((_, index) => answerFor(index));
  const ordered = () => questions.map((_, index) => answerFor(index));
  const rows = (index) => {
    const { options, multiSelect } = questions[index];
    const list = [...options, { label: OTHER_LABEL, description: '', isOther: true }];
    if (multiSelect) list.push({ label: hasTabs ? 'Next' : 'Submit', description: '', isConfirm: true });
    return list;
  };

  function advance() {
    if (!hasTabs) return finish({ answers: ordered(), cancelled: false });
    tab = tab < questions.length - 1 ? tab + 1 : submitTab;
    cursor = 0;
    refresh();
  }

  function commit(answer) {
    answers.set(tab, { header: questions[tab].header, ...answer });
    advance();
  }

  function openEditor(value = '') {
    editing = true;
    editorText = value;
    editorCursor = value.length;
    refresh();
  }
  function insertEditorText(value) {
    const clean = value.replace(/\r?\n/g, ' ').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '');
    if (!clean) return;
    editorText = editorText.slice(0, editorCursor) + clean + editorText.slice(editorCursor);
    editorCursor += clean.length;
  }
  function submitEditor() {
    const answer = editorText.trim();
    if (questions[tab].multiSelect) {
      pickOf(tab).text = answer; // here an empty answer clears the typed one (unchecks it) instead of recording anything
      editing = false;
      editorText = '';
      editorCursor = 0;
      return refresh();
    }
    if (!answer) return; // an empty answer is never recorded: it must not read as approval
    editing = false;
    editorText = '';
    editorCursor = 0;
    commit({ kind: 'text', label: answer });
  }
  function handleEditorInput(input) {
    if (input.key === 'escape') {
      editing = false;
      editorText = '';
      editorCursor = 0;
      return;
    }
    if (input.key === 'enter') return submitEditor();
    if (input.key === 'backspace') {
      if (editorCursor > 0) {
        editorText = editorText.slice(0, editorCursor - 1) + editorText.slice(editorCursor);
        editorCursor -= 1;
      }
      return;
    }
    if (input.key === 'delete') {
      editorText = editorText.slice(0, editorCursor) + editorText.slice(editorCursor + 1);
      return;
    }
    if (input.key === 'left') { editorCursor = Math.max(0, editorCursor - 1); return; }
    if (input.key === 'right') { editorCursor = Math.min(editorText.length, editorCursor + 1); return; }
    if (input.key === 'home') { editorCursor = 0; return; }
    if (input.key === 'end') { editorCursor = editorText.length; return; }
    if (input.key === 'space' || input.key === 'tab') insertEditorText(' ');
    else if (input.text !== undefined) insertEditorText(input.text);
  }
  function renderEditor(width) {
    const renderWidth = Math.max(1, width);
    const before = editorText.slice(0, editorCursor);
    const after = editorText.slice(editorCursor);
    const first = after ? [...after][0] : ' ';
    const rest = after ? after.slice(first.length) : '';
    const marker = focused ? CURSOR_MARKER : '';
    const cursor = `\x1b[7m${first}\x1b[27m`;
    return wrapTextWithAnsi(before + marker + cursor + rest, renderWidth);
  }
  function handleInput(data) {
    if (finished) return;
    const input = parseInput(data);
    if (input.key === 'release') return;
    if (editing) {
      handleEditorInput(input);
      return refresh();
    }
    if (notice) { notice = ''; refresh(); }
    if (input.key === 'escape') return finish({ answers: [], cancelled: true });
    if (hasTabs && (input.key === 'tab' || input.key === 'right')) {
      tab = (tab + 1) % (submitTab + 1);
      cursor = 0;
      return refresh();
    }
    if (hasTabs && (input.key === 'shift+tab' || input.key === 'left')) {
      tab = (tab + submitTab) % (submitTab + 1);
      cursor = 0;
      return refresh();
    }
    if (tab === submitTab) {
      if (input.key === 'enter' && allAnswered()) finish({ answers: ordered(), cancelled: false });
      return;
    }
    const options = rows(tab);
    if (input.key === 'up') { cursor = Math.max(0, cursor - 1); return refresh(); }
    if (input.key === 'down') { cursor = Math.min(options.length - 1, cursor + 1); return refresh(); }
    const choice = options[cursor];
    if (questions[tab].multiSelect) {
      // Space and Enter both toggle a checkbox; only Enter on the Next/Submit row moves on.
      const space = input.key === 'space';
      if (!space && input.key !== 'enter') return;
      if (choice.isConfirm) {
        if (space) return;
        if (answerFor(tab)) return advance();
        notice = 'Select at least one option';
        return refresh();
      }
      if (choice.isOther) {
        const pick = pickOf(tab);
        if (space && pick.text) { pick.text = ''; return refresh(); }
        return openEditor(pick.text); // Enter edits the typed answer in place
      }
      const { chosen } = pickOf(tab);
      if (!chosen.delete(cursor)) chosen.add(cursor);
      return refresh();
    }
    if (input.key === 'enter') {
      if (!choice.isOther) return commit({ kind: 'option', label: choice.label });
      openEditor();
    }
  }

  function render(width) {
    // Keyed by the width: a terminal resize only requests a render, it does not invalidate.
    if (cachedLines && cachedWidth === width) return cachedLines;
    const renderWidth = Math.max(1, width);
    const lines = [];
    const add = (prefix, value) => {
      const prefixWidth = visibleWidth(prefix);
      if (prefixWidth >= renderWidth) { lines.push(...wrapTextWithAnsi(prefix + value, renderWidth)); return; }
      wrapTextWithAnsi(value, renderWidth - prefixWidth)
        .forEach((line, index) => lines.push((index === 0 ? prefix : ' '.repeat(prefixWidth)) + line));
    };
    const renderOptions = () => {
      const pick = questions[tab].multiSelect ? pickOf(tab) : undefined;
      rows(tab).forEach((option, index) => {
        const selected = index === cursor;
        const prefix = selected ? theme.fg('accent', '> ') : '  ';
        if (option.isConfirm) {
          lines.push('');
          const ready = answerFor(tab) !== undefined;
          return add(prefix, theme.fg(selected ? 'accent' : ready ? 'success' : 'dim', `✓ ${option.label}`));
        }
        const checked = pick && (option.isOther ? pick.text !== '' : pick.chosen.has(index));
        const box = pick ? `${checked ? '[✓]' : '[ ]'} ` : '';
        const label = `${index + 1}. ${box}${option.label}${option.isOther && editing ? ' ✎' : ''}`;
        add(prefix, theme.fg(selected || (option.isOther && editing) ? 'accent' : checked ? 'success' : 'text', label));
        const description = option.isOther && pick ? pick.text : option.description; // the typed answer shows under its row
        if (description) add('     ', theme.fg('muted', description));
      });
    };
    const describe = (answer) => (answer.kind === 'multi'
      ? answer.selections.map((item) => (item.kind === 'text' ? '(wrote) ' : '') + item.label).join(', ')
      : (answer.kind === 'text' ? '(wrote) ' : '') + answer.label);

    lines.push(theme.fg('accent', '─'.repeat(renderWidth)));
    if (hasTabs) {
      const tabs = questions.map((question, index) => {
        const answered = answerFor(index) !== undefined;
        const label = ` ${answered ? '■' : '□'} ${question.header} `;
        return index === tab ? theme.bg('selectedBg', theme.fg('text', label)) : theme.fg(answered ? 'success' : 'muted', label);
      });
      const submit = ' ✓ Submit ';
      tabs.push(tab === submitTab ? theme.bg('selectedBg', theme.fg('text', submit)) : theme.fg(allAnswered() ? 'success' : 'dim', submit));
      add(' ', ['←', ...tabs, '→'].join(' '));
      lines.push('');
    }
    if (tab === submitTab) {
      add(' ', theme.fg('accent', theme.bold('Ready to submit')));
      lines.push('');
      for (const [index, question] of questions.entries()) {
        const answer = answerFor(index);
        if (answer) add(' ', `${theme.fg('muted', `${question.header}: `)}${theme.fg('text', describe(answer))}`);
      }
      lines.push('');
      const missing = questions.filter((_, index) => !answerFor(index)).map((question) => question.header).join(', ');
      add(' ', missing ? theme.fg('warning', `Unanswered: ${missing}`) : theme.fg('success', 'Press Enter to submit'));
    } else {
      const { context } = questions[tab];
      if (context) {
        for (const line of context.split('\n')) add(' ', theme.fg('muted', line));
        lines.push('');
      }
      add(' ', theme.fg('text', questions[tab].question));
      lines.push('');
      renderOptions();
      if (notice) {
        lines.push('');
        add(' ', theme.fg('warning', notice));
      }
      if (editing) {
        lines.push('');
        add(' ', theme.fg('muted', 'Your answer:'));
        for (const line of renderEditor(Math.max(1, renderWidth - 3))) lines.push(`  ${line}`);
      }
    }
    lines.push('');
    const multiSelect = questions[tab]?.multiSelect;
    const help = editing
      ? (multiSelect ? 'Enter to save (empty clears) • Esc to go back' : 'Enter to submit • Esc to go back')
      : multiSelect ? `${hasTabs ? 'Tab/←→ navigate • ' : ''}↑↓ move • Space/Enter toggle • Esc cancel`
        : hasTabs ? 'Tab/←→ navigate • ↑↓ select • Enter confirm • Esc cancel' : '↑↓ navigate • Enter select • Esc cancel';
    add(' ', theme.fg('dim', help));
    lines.push(theme.fg('accent', '─'.repeat(renderWidth)));
    cachedLines = lines;
    cachedWidth = width;
    return lines;
  }

  return {
    get focused() { return focused; },
    set focused(value) { focused = value; refresh(); },
    render,
    invalidate: () => { cachedLines = undefined; },
    handleInput,
  };
}
