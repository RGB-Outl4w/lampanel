import './style.css';
import { Machine, CpuError, N, Z, C, O, RAM_SIZE, ROM_BASE } from './cpu.ts';
import { assemble, buildRom, decode1251, decodeText, disasm1, disasmRange, encode1251, formatRom, hex, parseRom, type AsmResult, type RomRoutine } from './asm.ts';
import { buildDefaultRom } from './rom.ts';
import { EXAMPLES, POLYAKOV_EXAMPLES, type Example } from './examples.ts';
import POLYAKOV_ROM from './polyakov/lampanel.rom?raw';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const store = {
  get: (k: string) => { try { return localStorage.getItem('lampanel.' + k); } catch { return null; } },
  set: (k: string, v: string | null) => { try { v === null ? localStorage.removeItem('lampanel.' + k) : localStorage.setItem('lampanel.' + k, v); } catch { /* private mode */ } },
};

// Inside the desktop app (Tauri) files and questions go through native dialogs
type Invoke = <T>(cmd: string, args?: object) => Promise<T>;
const tauri = (window as any).__TAURI__?.core as { invoke: Invoke } | undefined;
const ask = (q: string): Promise<boolean> => (tauri ? tauri.invoke<boolean>('ask', { message: q }) : Promise.resolve(confirm(q)));

// ---------- machine, ROM ----------
const m = new Machine();
let rom: RomRoutine[] = [];
let romName = '';
// two ROMs are built in: the original one by K. Yu. Polyakov (default) and one written from scratch
const BUILTIN_ROMS: Record<string, { name: string; load: () => RomRoutine[] }> = {
  original: { name: 'ПЗУ К.Ю. Полякова (из оригинальной программы)', load: () => parseRom(POLYAKOV_ROM) },
  new: { name: 'Новое ПЗУ (написано заново)', load: buildDefaultRom },
};
function useBuiltinRom(kind: string) {
  const b = BUILTIN_ROMS[kind] ?? BUILTIN_ROMS.original;
  useRom(b.load(), b.name);
}
function useRom(routines: RomRoutine[], name: string) {
  m.loadRom(buildRom(routines));
  rom = routines;
  romName = name;
}
function loadSavedRom() {
  const text = store.get('rom'), name = store.get('romName');
  if (text && name) {
    try { useRom(parseRom(text), `ПЗУ из файла ${name}`); return; } catch { store.set('rom', null); }
  }
  useBuiltinRom(store.get('romBuiltin') ?? 'original');
}
loadSavedRom();

// ---------- elements ----------
const src = $<HTMLTextAreaElement>('src');
const hl = $('hl'), gutter = $('gutter');
const dbg = $('dbg'), mem = $('mem'), regs = $<HTMLTableElement>('regs');
const statusEl = $('status');
const speedEl = $<HTMLInputElement>('speed');

// ---------- state ----------
let asm: AsmResult | null = null;   // last successful translation
let translated = '';                // source text it was made from
let errors = new Map<number, string>();
let running = false;
let until: (() => boolean) | null = null; // extra pause condition for F4 / step over
let fast = false;                   // run at full speed regardless of the slider (step over)
let steps = 0;
let fileName = store.get('fileName') || '';
let fileHandle: any = null;         // File System Access API handle or, in the desktop app, a file path
let savedText = '';
let prevR = [...m.r], prevPs = 0, prevPc = 0, prevSp = 0;
let prevRam = new Uint8Array(m.ram);

const SPEEDS = [1, 2, 4, 8, 15, 30, 60, 200, 2000, Infinity]; // instructions per second
speedEl.value = store.get('speed') ?? '5';
const speedTitle = () => {
  const s = SPEEDS[+speedEl.value];
  speedEl.title = s === Infinity ? 'максимальная' : `${s} команд в секунду`;
};
speedTitle();
speedEl.oninput = () => { store.set('speed', speedEl.value); speedTitle(); };

function status(text: string, kind: '' | 'ok' | 'err' = '') {
  statusEl.textContent = text;
  statusEl.className = 'status ' + kind;
}

// ---------- editor ----------
const MNEMONICS = new Set('NOP STOP MOV ADD SUB CMP MUL DIV AND OR XOR NOT MOVB CMPB SHL SHR SAR ROL ROR RCL RCR SHLB SHRB SARB ROLB RORB RCLB RCRB SWAPB JMP JGE JL JNZ JZ JLE JG CALL SYSTEM RET DATA PUSH POP IN OUT'.split(' '));
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

function highlightLine(line: string, labels: Set<string>) {
  let code = line, comment = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') q = !q;
    else if (line[i] === ';' && !q) { code = line.slice(0, i); comment = line.slice(i); break; }
  }
  let out: string;
  const lbl = /^(\s*)(\S+:)(\s*)$/.exec(code);
  if (lbl) out = `${lbl[1]}<span class="t-lbl">${esc(lbl[2])}</span>${lbl[3]}`;
  else {
    out = code.replace(/("[^"]*"?)|([^\s,()"+]+)|([^"]+?)/g, (all, str, word, other) => {
      if (str) return `<span class="t-str">${esc(str)}</span>`;
      if (other) return esc(other);
      const u = word.toUpperCase();
      if (MNEMONICS.has(u)) return `<span class="t-kw">${esc(word)}</span>`;
      if (/^(R[0-3]|SP|PC|P[0-7])$/.test(u)) return `<span class="t-reg">${esc(word)}</span>`;
      if (labels.has(u.replace(/^@/, ''))) return `<span class="t-lbl">${esc(word)}</span>`;
      if (/^-?[0-9A-F]+$/.test(u)) return `<span class="t-num">${esc(word)}</span>`;
      return esc(word);
    });
  }
  return out + (comment ? `<span class="t-com">${esc(comment)}</span>` : '');
}

let curLine = -1;
function renderEditor() {
  const lines = src.value.split('\n');
  const labels = new Set<string>();
  for (const l of lines) { const mm = /^\s*([^\s;]+):\s*(;.*)?$/.exec(l); if (mm) labels.add(mm[1].toUpperCase()); }
  hl.innerHTML = lines.map((l, i) => `<div class="line${errors.has(i) ? ' err' : ''}${i === curLine ? ' cur' : ''}">${highlightLine(l, labels) || ' '}</div>`).join('') + '<div class="line"> </div>';
  gutter.innerHTML = lines.map((_, i) => `<div${errors.has(i) ? ` class="err" title="${esc(errors.get(i)!)}"` : i === curLine ? ' class="cur"' : ''}>${i + 1}</div>`).join('') + '<div> </div>';
  syncScroll();
}
function syncScroll() {
  hl.scrollTop = src.scrollTop;
  hl.scrollLeft = src.scrollLeft;
  gutter.scrollTop = src.scrollTop;
}
src.addEventListener('scroll', syncScroll);
src.addEventListener('input', () => {
  store.set('src', src.value);
  if (errors.size) errors = new Map();
  renderEditor();
  renderFileName();
});
src.addEventListener('keydown', (e) => {
  if (e.key === 'Tab' && !e.ctrlKey && !e.altKey) {
    e.preventDefault();
    document.execCommand('insertText', false, '  ');
  }
});

function setSource(text: string, name: string) {
  src.value = text.replace(/\r\n?/g, '\n');
  savedText = src.value;
  fileName = name;
  store.set('src', src.value);
  store.set('fileName', name);
  stop();
  asm = null;
  translated = '';
  errors = new Map();
  curLine = -1;
  m.halted = true;
  renderAll();
  src.focus();
  src.setSelectionRange(0, 0);
  src.scrollTop = 0;
}
function renderFileName() {
  $('file-name').textContent = (fileName || 'без имени') + (src.value !== savedText ? ' •' : '');
}

// ---------- panel ----------
function buildPorts(host: HTMLElement, interactive: boolean) {
  host.innerHTML = '';
  for (let p = 0; p < 8; p++) {
    const name = document.createElement('span');
    name.className = 'pn';
    name.textContent = 'P' + p;
    const lamps = document.createElement('div');
    lamps.className = 'lamps';
    for (let b = 15; b >= 0; b--) {
      const lamp = document.createElement(interactive ? 'button' : 'span');
      lamp.className = 'lamp';
      if (interactive) {
        lamp.title = `P${p}, бит ${b}`;
        lamp.onclick = () => {
          if (running) return;
          m.ports[p] ^= 1 << b;
          renderPorts();
        };
      }
      lamps.append(lamp);
    }
    const val = document.createElement('span');
    val.className = 'pv';
    host.append(name, lamps, val);
  }
}
buildPorts($('ports'), true);
buildPorts($('big-ports'), false);
function renderPorts() {
  for (const host of [$('ports'), $('big-ports')]) {
    if (host.id === 'big-ports' && $('big').hidden) continue;
    const rows = host.querySelectorAll('.lamps'), vals = host.querySelectorAll('.pv');
    for (let p = 0; p < 8; p++) {
      const v = m.ports[p];
      const lamps = rows[p].children;
      for (let i = 0; i < 16; i++) lamps[i].classList.toggle('on', !!(v & (0x8000 >> i)));
      vals[p].textContent = hex(v);
    }
  }
}

// ---------- registers ----------
type RegName = 'R0' | 'R1' | 'R2' | 'R3' | 'PC' | 'SP' | 'PS';
const REGS: RegName[] = ['R0', 'R1', 'R2', 'R3', 'PC', 'SP', 'PS'];
const getReg = (r: RegName) => (r === 'PC' ? m.pc : r === 'SP' ? m.sp : r === 'PS' ? m.ps : m.r[+r[1]]);
function setReg(r: RegName, v: number) {
  v &= 0xffff;
  if (r === 'PC') m.pc = v;
  else if (r === 'SP') m.sp = v;
  else if (r === 'PS') m.ps = v & 0xf;
  else m.r[+r[1]] = v;
}
regs.innerHTML = '<tr><th></th><th>двоичный код</th><th>hex</th><th>без знака</th><th>со знаком</th></tr>' +
  REGS.map((r) => `<tr data-r="${r}"${r === 'PC' ? ' class="sep"' : ''}><td class="rn">${r}</td><td class="bin"></td><td><span class="hex" tabindex="0" role="button" title="Изменить ${r}"></span></td><td class="dec"></td><td class="sdec"></td></tr>`).join('') +
  `<tr><td></td><td colspan="4"><span class="flags">${[['O', O, 'переполнение'], ['C', C, 'перенос'], ['Z', Z, 'ноль'], ['N', N, 'знак (отрицательный результат)']].map(([n, bit, t]) => `<button class="flag" data-flag="${bit}" title="${n} — ${t}">${n}</button>`).join('')}</span></td></tr>`;
regs.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  if (t.dataset.flag && !running) { m.ps ^= +t.dataset.flag; renderRegs(); return; }
  if (t.classList.contains('hex')) editReg(t.closest('tr')!.dataset.r as RegName);
});
regs.addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement;
  if (t.classList.contains('hex') && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); editReg(t.closest('tr')!.dataset.r as RegName); }
});
function editReg(r: RegName) {
  if (running) return;
  const cell = regs.querySelector(`tr[data-r="${r}"] .hex`) as HTMLElement;
  const input = document.createElement('input');
  input.value = hex(getReg(r));
  input.maxLength = 4;
  input.setAttribute('aria-label', `Новое значение ${r} (шестнадцатеричное)`);
  cell.replaceWith(input);
  input.select();
  let done = false;
  const finish = (ok: boolean) => {
    if (done) return;
    done = true;
    if (ok && /^[0-9a-f]{1,4}$/i.test(input.value.trim())) setReg(r, parseInt(input.value.trim(), 16));
    input.replaceWith(cell);
    renderRegs();
    renderDebugger();
  };
  input.onkeydown = (e) => {
    if (e.key === 'Enter') finish(true);
    if (e.key === 'Escape') { e.stopPropagation(); finish(false); }
  };
  input.onblur = () => finish(true);
}
function renderRegs() {
  const prev: Record<RegName, number> = { R0: prevR[0], R1: prevR[1], R2: prevR[2], R3: prevR[3], PC: prevPc, SP: prevSp, PS: prevPs };
  for (const r of REGS) {
    const v = getReg(r), row = regs.querySelector(`tr[data-r="${r}"]`)!;
    const bits = v.toString(2).padStart(16, '0');
    row.querySelector('.bin')!.innerHTML = bits.replace(/[01]/g, (b) => `<b${b === '1' ? ' class="one"' : ''}>${b}</b>`).replace(/((?:<b[^>]*>[01]<\/b>){4})(?=<b)/g, '$1 ');
    const h = row.querySelector('.hex');
    if (h) h.textContent = hex(v);
    row.querySelector('.dec')!.textContent = String(v);
    row.querySelector('.sdec')!.textContent = String(v & 0x8000 ? v - 0x10000 : v);
    row.classList.toggle('changed', v !== prev[r]);
  }
  regs.querySelectorAll<HTMLElement>('.flag').forEach((f) => f.classList.toggle('on', !!(m.ps & +f.dataset.flag!)));
}

// ---------- debugger & memory ----------
const readWord = (a: number) => m.readWord(a);
let dbgKey = '';
function renderDebugger() {
  const inRom = m.pc >= ROM_BASE;
  const routine = inRom ? rom.find((r) => m.pc >= r.addr && m.pc < r.addr + 2 * r.words.length) : undefined;
  const from = routine ? routine.addr : 0, to = routine ? routine.addr + 2 * routine.words.length : RAM_SIZE;
  const active = asm !== null && !m.halted;
  const names = new Map<number, string[]>();
  if (!routine && asm) for (const [n, a] of asm.labels) names.set(a, [...(names.get(a) ?? []), n]);
  const lines = disasmRange(readWord, from, to);
  const html: string[] = [];
  if (routine) html.push(`<div class="src">; ПЗУ: ${esc(routine.name)}</div>`);
  for (const l of lines) {
    for (const n of names.get(l.addr) ?? []) html.push(`<div class="src">${esc(n.toLowerCase())}:</div>`);
    const cur = active && l.addr === m.pc;
    html.push(`<div${cur ? ' class="cur"' : ''}><span class="a">${hex(l.addr)}</span>  <span class="w">${hex(l.words[0])}</span>  ${esc(l.text)}</div>`);
    l.words.slice(1).forEach((w, i) => html.push(`<div${cur ? ' class="cur"' : ''}><span class="a">${hex(l.addr + 2 + 2 * i)}</span>  <span class="w">${hex(w)}</span></div>`));
  }
  const key = html.join('');
  if (key !== dbgKey) { dbg.innerHTML = key; dbgKey = key; }
  const cur = dbg.querySelector('.cur') as HTMLElement | null;
  if (cur && (cur.offsetTop < dbg.scrollTop || cur.offsetTop > dbg.scrollTop + dbg.clientHeight - 40)) dbg.scrollTop = cur.offsetTop - dbg.clientHeight / 3;

  // current source line in the editor
  let line = -1;
  if (active && !inRom && asm && src.value === translated) {
    for (const [l, a] of asm.lineAddr) if (a === m.pc) { line = l; break; }
  }
  if (line !== curLine) { curLine = line; renderEditor(); }
}

function renderMemory() {
  const rows: string[] = [];
  const active = asm !== null && !m.halted;
  for (let r = 0; r < RAM_SIZE; r += 8) {
    let bytes = '', chars = '';
    for (let i = r; i < r + 8; i++) {
      const b = m.ram[i];
      const cls = ['b'];
      if (b !== prevRam[i]) cls.push('chg');
      if (m.sp < RAM_SIZE && (i === m.sp || i === m.sp + 1)) cls.push('sp');
      if (active && (i === m.pc || i === m.pc + 1)) cls.push('pc');
      bytes += `<span class="${cls.join(' ')}">${hex(b, 2)}</span> `;
      chars += b >= 32 && b !== 127 && b !== 0x98 ? esc(decode1251(b)) : '.';
    }
    rows.push(`<div class="mem-row"><span class="a">${hex(r)}</span>  ${bytes} <span class="ch">${chars}</span></div>`);
  }
  mem.innerHTML = rows.join('');
}

function renderAll() {
  renderPorts();
  renderRegs();
  renderDebugger();
  renderMemory();
  renderEditor();
  renderFileName();
  renderButtons();
}
function renderButtons() {
  document.querySelectorAll<HTMLButtonElement>('[data-cmd="stop"]').forEach((b) => (b.disabled = !running));
  document.querySelectorAll<HTMLButtonElement>('[data-cmd="back"]').forEach((b) => (b.disabled = running || !m.history.length));
}
function snapshot() {
  prevR = [...m.r]; prevPc = m.pc; prevSp = m.sp; prevPs = m.ps;
  prevRam = new Uint8Array(m.ram);
}

// ---------- translation & execution ----------
function translate(): boolean {
  stop();
  const res = assemble(src.value);
  errors = new Map(res.errors.map((e) => [e.line, e.message]));
  curLine = -1;
  if (res.errors.length) {
    asm = null;
    const e = res.errors[0];
    status(`Строка ${e.line + 1}: ${e.message}` + (res.errors.length > 1 ? ` (и ещё ошибок: ${res.errors.length - 1})` : ''), 'err');
    renderEditor();
    const pos = src.value.split('\n').slice(0, e.line).join('\n').length + (e.line ? 1 : 0);
    src.focus();
    src.setSelectionRange(pos, pos);
    return false;
  }
  asm = res;
  translated = src.value;
  snapshot();
  m.reset(res.bytes);
  snapshot();
  steps = 0;
  status(`Программа оттранслирована: ${res.size} байт (${hex(res.size, 2)}h). Шаг — F8, выполнить — F9.`, 'ok');
  renderAll();
  return true;
}

/** Makes sure there is a current translation to execute; true if execution was (re)started. */
function ensureStarted(): 'fresh' | 'resume' | null {
  if (asm && src.value === translated && !m.halted) return 'resume';
  return translate() ? 'fresh' : null;
}

function describeNext() {
  const l = disasm1(readWord, m.pc);
  return `${hex(m.pc)}  ${l.text}`;
}

function oneStep(): boolean {
  try {
    m.step();
    steps++;
  } catch (e) {
    if (!(e instanceof CpuError)) throw e;
    running = false;
    status(`Ошибка при выполнении команды по адресу ${hex(m.pc)}: ${e.message}`, 'err');
    return false;
  }
  if (m.halted) {
    running = false;
    status(`Программа завершена (STOP). Выполнено команд: ${steps}.`, 'ok');
    return false;
  }
  return true;
}

let last = 0, credit = 0;
function frame(now: number) {
  if (!running) return;
  const sps = fast ? Infinity : SPEEDS[+speedEl.value];
  const deadline = performance.now() + 14;
  if (sps === Infinity) {
    outer: while (performance.now() < deadline) {
      for (let i = 0; i < 2000; i++) {
        if (!oneStep()) break outer;
        if (until?.()) { pause(); break outer; }
      }
    }
  } else {
    // ROM routines run at full speed whatever the slider says, as in the original
    const rom = () => {
      while (running && m.pc >= ROM_BASE && performance.now() < deadline) {
        if (!oneStep()) return;
        if (until?.()) { pause(); return; }
      }
    };
    rom();
    credit = Math.min(credit + ((now - last) / 1000) * sps, sps / 10 + 1);
    while (credit >= 1 && running && m.pc < ROM_BASE) {
      credit--;
      if (!oneStep()) break;
      if (until?.()) { pause(); break; }
      rom();
    }
  }
  last = now;
  renderPorts(); renderRegs(); renderDebugger(); renderMemory(); renderButtons();
  if (running) requestAnimationFrame(frame);
}

function start(cond: (() => boolean) | null, full = false) {
  until = cond;
  fast = full;
  running = true;
  credit = 1; // first instruction right away
  last = performance.now();
  snapshot();
  status(full ? 'Выполняется подпрограмма…' : 'Выполнение… (Esc — остановить)');
  renderButtons();
  requestAnimationFrame(frame);
}
function pause() {
  running = false;
  until = null;
  status(`Пауза. Следующая команда: ${describeNext()}`);
}
function stop() {
  if (!running) return;
  running = false;
  until = null;
  status(`Остановлено. Следующая команда: ${describeNext()} (F9 — продолжить)`);
  renderAll();
}

const commands: Record<string, () => void> = {
  translate,
  run() {
    if (running) return;
    if (ensureStarted()) start(null);
  },
  step() {
    if (running) return;
    const st = ensureStarted();
    if (st !== 'resume') { if (st) status(`Начало выполнения. Следующая команда: ${describeNext()}`); return; }
    const w = m.readWord(m.pc), op = (w >> 8) & 15;
    if ((op === 0xd && w >> 12 === 9) || (op === 0xc && w >> 12 === 9)) { // CALL / SYSTEM: run the whole subroutine
      const ret = m.pc + (op === 0xd ? 4 : 2), sp = m.sp;
      start(() => m.pc === ret && m.sp === sp, true);
      return;
    }
    snapshot();
    if (oneStep()) status(`Следующая команда: ${describeNext()}`);
    renderAll();
  },
  into() {
    if (running) return;
    const st = ensureStarted();
    if (st !== 'resume') { if (st) status(`Начало выполнения. Следующая команда: ${describeNext()}`); return; }
    snapshot();
    if (oneStep()) status(`Следующая команда: ${describeNext()}`);
    renderAll();
  },
  back() {
    if (running) return;
    snapshot();
    if (m.undo()) { steps = Math.max(0, steps - 1); status(`Шаг отменён. Следующая команда: ${describeNext()}`); }
    renderAll();
  },
  cursor() {
    if (running) return;
    const line = src.value.slice(0, src.selectionStart).split('\n').length - 1;
    const st = ensureStarted();
    if (!st || !asm) return;
    let target = -1;
    for (const [l, a] of [...asm.lineAddr].sort((x, y) => x[0] - y[0])) if (l >= line) { target = a; break; }
    if (target < 0) { status('В строке с курсором и ниже нет команд', 'err'); return; }
    if (m.pc === target && st === 'fresh') return;
    start(() => m.pc === target);
  },
  stop,
  async new() {
    if (unsaved() && !(await ask('Текущая программа не сохранена. Начать новую?'))) return;
    fileHandle = null;
    setSource('', '');
  },
  open: () => void openFile(),
  save: () => void saveFile(false),
  saveAs: () => void saveFile(true),
  big() {
    const b = $('big');
    b.hidden = !b.hidden;
    if (!b.hidden) { renderPorts(); b.requestFullscreen?.().catch(() => {}); }
    else if (document.fullscreenElement) void document.exitFullscreen();
  },
  rom: openRom,
  'rom-load': () => void loadRomFile(),
  'rom-original': () => switchBuiltinRom('original'),
  'rom-new': () => switchBuiltinRom('new'),
  'rom-save': () => void saveAsRom(),
  help() { ($('help-dlg') as HTMLDialogElement).showModal(); },
  theme() {
    const dark = document.documentElement.dataset.theme
      ? document.documentElement.dataset.theme === 'dark'
      : matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.dataset.theme = dark ? 'light' : 'dark';
    store.set('theme', document.documentElement.dataset.theme);
  },
};

document.addEventListener('click', (e) => {
  const link = (e.target as HTMLElement).closest('a[href^="https://"]') as HTMLAnchorElement | null;
  if (link && tauri) { e.preventDefault(); void tauri.invoke('open_url', { url: link.href }); return; } // desktop app: open in the browser
  const b = (e.target as HTMLElement).closest('[data-cmd]') as HTMLElement | null;
  if (b) commands[b.dataset.cmd!]?.();
  const close = (e.target as HTMLElement).closest('[data-close]');
  if (close) (close.closest('dialog') as HTMLDialogElement).close();
});

// ---------- keyboard: the same keys as in the original ----------
window.addEventListener('keydown', (e) => {
  const ctrl = e.ctrlKey || e.metaKey;
  const anyDialog = document.querySelector('dialog[open]');
  let cmd = '';
  if (e.key === 'F9') cmd = ctrl ? 'translate' : 'run';
  else if (e.key === 'F8') cmd = ctrl ? 'back' : 'step';
  else if (e.key === 'F7') cmd = 'into';
  else if (e.key === 'F4') cmd = 'cursor';
  else if (e.key === 'F10') cmd = 'big';
  else if (e.key === 'F1') cmd = 'help';
  else if (e.key === 'Escape' && !anyDialog) cmd = !$('big').hidden ? 'big' : 'stop';
  else if (ctrl && e.code === 'KeyO') cmd = 'open';
  else if (ctrl && e.code === 'KeyS') cmd = e.shiftKey ? 'saveAs' : 'save';
  else if (ctrl && e.code === 'KeyN' && (e.altKey || tauri)) cmd = 'new'; // browsers keep Ctrl+N for themselves
  else if (ctrl && /^Digit[0-6]$/.test(e.code) && !e.shiftKey) {
    e.preventDefault();
    editReg(REGS[+e.code.slice(5)]);
    return;
  }
  if (!cmd || (anyDialog && cmd !== 'help')) return;
  e.preventDefault();
  commands[cmd]();
});

// ---------- files ----------
const pickerTypes = [{ description: 'Программа ЛамПанель', accept: { 'text/plain': ['.asm', '.txt'] } }];
const unsaved = () => src.value !== savedText && src.value.trim() !== '';
const describe = (ext: string) => (ext === 'rom' ? 'Подпрограммы ПЗУ' : 'Программа ЛамПанель');
async function readPicked(accept: string): Promise<{ name: string; bytes: Uint8Array; handle?: any } | null> {
  if (tauri) {
    const extensions = accept.split(',').map((e) => e.slice(1));
    try {
      const f = await tauri.invoke<{ name: string; path: string; bytes: number[] } | null>('open_file', { description: describe(extensions[0]), extensions });
      return f && { name: f.name, bytes: Uint8Array.from(f.bytes), handle: f.path };
    } catch (e) { status(`Не удалось открыть файл: ${e}`, 'err'); return null; }
  }
  const w = window as any;
  if (w.showOpenFilePicker && accept === '.asm,.txt') {
    try {
      const [h] = await w.showOpenFilePicker({ types: pickerTypes });
      const f = await h.getFile();
      return { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()), handle: h };
    } catch (e: any) { if (e?.name === 'AbortError') return null; }
  }
  const input = $<HTMLInputElement>('file-in');
  input.accept = accept;
  input.value = '';
  return new Promise((resolve) => {
    input.onchange = async () => {
      const f = input.files?.[0];
      resolve(f ? { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) } : null);
    };
    input.click();
  });
}
async function openFile() {
  if (unsaved() && !(await ask('Текущая программа не сохранена. Открыть другую?'))) return;
  const f = await readPicked('.asm,.txt');
  if (!f) return;
  fileHandle = f.handle ?? null;
  setSource(decodeText(f.bytes), f.name);
  status(`Открыт файл ${f.name}`, 'ok');
}
/** Files are written in Windows-1251 when possible, so the original program can open them too. */
function encodeFile(text: string): Uint8Array {
  const t = text.replace(/\r?\n/g, '\r\n');
  const cp = encode1251(t);
  return cp ? Uint8Array.from(cp) : new TextEncoder().encode(t);
}
async function writeFile(name: string, bytes: Uint8Array, saveAs: boolean, ext: string): Promise<string | null> {
  if (tauri) {
    try {
      const f = await tauri.invoke<{ name: string; path: string } | null>('save_file', {
        name, description: describe(ext.slice(1)), extensions: [ext.slice(1)], bytes: Array.from(bytes),
        path: !saveAs && ext === '.asm' ? fileHandle : null,
      });
      if (f && ext === '.asm') fileHandle = f.path;
      return f?.name ?? null;
    } catch (e) { status(`Не удалось сохранить файл: ${e}`, 'err'); return null; }
  }
  const w = window as any;
  if (w.showSaveFilePicker) {
    try {
      let h = !saveAs && ext === '.asm' ? fileHandle : null;
      if (!h) h = await w.showSaveFilePicker({ suggestedName: name, types: [{ description: ext === '.rom' ? 'Подпрограммы ПЗУ' : 'Программа ЛамПанель', accept: { 'text/plain': [ext] } }] });
      const s = await h.createWritable();
      await s.write(bytes);
      await s.close();
      if (ext === '.asm') fileHandle = h;
      return h.name;
    } catch (e: any) {
      if (e?.name === 'AbortError') return null;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'text/plain' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return name;
}
async function saveFile(saveAs: boolean) {
  const name = await writeFile(fileName || 'program.asm', encodeFile(src.value), saveAs, '.asm');
  if (!name) return;
  fileName = name;
  savedText = src.value;
  store.set('fileName', name);
  renderFileName();
  status(`Сохранено: ${name}`, 'ok');
}
async function saveAsRom() {
  const res = assemble(src.value, 0, RAM_SIZE, true);
  if (res.errors.length) { ($('rom-dlg') as HTMLDialogElement).close(); translate(); return; }
  const words = Array.from({ length: res.size >> 1 }, (_, i) => res.bytes[2 * i] | (res.bytes[2 * i + 1] << 8));
  const title = /^\s*;\s*(.+)/m.exec(src.value)?.[1].trim() || 'Новая подпрограмма';
  const name = await writeFile((fileName.replace(/\.\w+$/, '') || 'routine') + '.rom', encodeFile(formatRom(title, words)), true, '.rom');
  if (name) status(`Сохранено как подпрограмма ПЗУ: ${name}. Допишите этот текст в конец файла ПЗУ и загрузите его.`, 'ok');
}
async function loadRomFile() {
  const f = await readPicked('.rom,.txt');
  if (!f) return;
  try {
    const text = decodeText(f.bytes);
    const routines = parseRom(text);
    if (!routines.length) throw new Error('В файле нет подпрограмм');
    useRom(routines, `ПЗУ из файла ${f.name}`);
    store.set('rom', text);
    store.set('romName', f.name);
    asm = null; m.halted = true;
    openRom();
    status(`Загружено ПЗУ из файла ${f.name}: подпрограмм ${routines.length}`, 'ok');
  } catch (e: any) {
    status(`Не удалось загрузить ПЗУ: ${e.message}`, 'err');
  }
}

function switchBuiltinRom(kind: string) {
  useBuiltinRom(kind);
  store.set('rom', null); store.set('romName', null); store.set('romBuiltin', kind);
  asm = null; m.halted = true;
  openRom();
  status(`Загружено: ${romName}`, 'ok');
}

// ---------- ROM viewer ----------
function openRom() {
  const dlg = $('rom-dlg') as HTMLDialogElement;
  const list = $('rom-list');
  list.innerHTML = rom.map((r, i) => `<li data-i="${i}"><b>${hex(i, 2)}</b> ${esc(r.name || 'без названия')}</li>`).join('');
  $('rom-src').textContent = romName;
  const show = (i: number) => {
    list.querySelectorAll('li').forEach((li) => li.classList.toggle('sel', li.dataset.i === String(i)));
    const r = rom[i];
    $('rom-info').textContent = `SYSTEM ${hex(i, 2)} — ${r.name}${r.comment ? '\n' + r.comment : ''}\nАдрес: ${hex(r.addr)}, длина: ${r.words.length * 2} байт`;
    const lines = disasmRange((a) => r.words[(a - r.addr) >> 1] ?? 0, r.addr, r.addr + r.words.length * 2)
      .map((l) => `${hex(l.addr)}  ${l.words.map((w) => hex(w)).join(' ').padEnd(14)} ${l.text}`);
    $('rom-code').textContent = lines.join('\n') + (r.source ? '\n\n; Исходный текст:\n' + r.source.replace(/^  /gm, '') : '');
  };
  list.onclick = (e) => {
    const li = (e.target as HTMLElement).closest('li');
    if (li) show(+li.dataset.i!);
  };
  if (rom.length) show(0);
  if (!dlg.open) dlg.showModal();
}

// ---------- examples ----------
const exSel = $<HTMLSelectElement>('examples');
const polyakovSources = import.meta.glob('./polyakov/examples/*.asm', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const examples: Example[] = [
  ...EXAMPLES,
  ...POLYAKOV_EXAMPLES.map((e) => ({ name: e.name, code: polyakovSources[`./polyakov/examples/${e.file}`], loop: e.loop })),
];
const addGroup = (label: string, from: number, to: number) => {
  const g = document.createElement('optgroup');
  g.label = label;
  for (let i = from; i < to; i++) g.append(new Option(examples[i].name, String(i)));
  exSel.append(g);
};
addGroup('Новые примеры', 0, EXAMPLES.length);
addGroup('Примеры К.Ю. Полякова', EXAMPLES.length, examples.length);
exSel.onchange = async () => {
  const ex = examples[+exSel.value];
  exSel.value = '';
  if (!ex) return;
  if (unsaved() && !(await ask('Текущая программа не сохранена. Открыть пример?'))) return;
  fileHandle = null;
  setSource(ex.code, '');
  status(`Пример «${ex.name}». F9 — выполнить, F8 — по шагам.`);
};

// ---------- start ----------
const theme = store.get('theme');
if (theme) document.documentElement.dataset.theme = theme;
src.value = store.get('src') ?? EXAMPLES[1].code;
savedText = src.value;
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && !$('big').hidden) $('big').hidden = true; });
renderAll();
status('Готово. F9 — выполнить программу, F8 — по шагам, F1 — справка.');
