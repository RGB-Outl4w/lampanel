// Assembler, disassembler and .rom text format for «ЛамПанель».
import { RAM_SIZE, ROM_BASE, ROM_CODE, ROM_SIZE } from './cpu.ts';

// ---- Windows-1251: the original keeps strings and files in this code page ----
const CP1251 = new TextDecoder('windows-1251').decode(Uint8Array.from({ length: 128 }, (_, i) => i + 128));
const toCp = new Map([...CP1251].map((ch, i) => [ch, i + 128]));
export function encode1251(s: string): number[] | null {
  const out: number[] = [];
  for (const ch of s) {
    const code = ch.charCodeAt(0);
    const b = code < 128 ? code : toCp.get(ch);
    if (b === undefined) return null;
    out.push(b);
  }
  return out;
}
export const decode1251 = (b: number) => (b < 128 ? String.fromCharCode(b) : CP1251[b - 128]);
/** Text files may come from the original (Windows-1251) or from modern editors (UTF-8). */
export function decodeText(bytes: Uint8Array) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return new TextDecoder('windows-1251').decode(bytes); }
}

export const hex = (v: number, w = 4) => v.toString(16).toUpperCase().padStart(w, '0');

// ---- instruction table ----
const TWO: Record<string, number> = { MOV: 0x01, ADD: 0x02, SUB: 0x03, CMP: 0x04, MUL: 0x05, DIV: 0x06, AND: 0x07, OR: 0x08, XOR: 0x09, MOVB: 0xc1, CMPB: 0xc4 };
const ONE: Record<string, number> = { NOT: 0x1e, PUSH: 0x2e, POP: 0x3e, SWAPB: 0xbe };
const SHIFT: Record<string, number> = { SHL: 4, SHR: 5, SAR: 6, ROL: 7, ROR: 8, RCL: 9, RCR: 0xa };
const JUMP: Record<string, number> = { JMP: 1, JGE: 2, JL: 3, JNZ: 4, JZ: 5, JLE: 6, JG: 7 };

export interface AsmError { line: number; message: string }
export interface AsmResult {
  bytes: Uint8Array;
  size: number;
  errors: AsmError[];
  lineAddr: Map<number, number>; // source line (0-based) → address of its code
  labels: Map<string, number>;
}

// label operands: `at` = @label (address as a value), otherwise the memory cell at the label
type Mode = { kind: 'mode'; nib: number; ext?: number; label?: string; at?: boolean };
type Op = Mode | { kind: 'port'; n: number } | { kind: 'sp' };

class LineError extends Error {}
const fail = (m: string): never => { throw new LineError(m); };

/** Splits off a `;` comment that is not inside a string. */
function stripComment(s: string) {
  let q = false;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '"') q = !q;
    else if (s[i] === ';' && !q) return s.slice(0, i);
  }
  return s;
}

function splitOperands(s: string) {
  const out: string[] = [];
  let cur = '', q = false;
  for (const ch of s) {
    if (ch === '"') q = !q;
    if (ch === ',' && !q) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim() || out.length) out.push(cur.trim());
  return out;
}

const parseNum = (s: string): number | null => {
  const m = /^(-?)([0-9A-F]{1,4})$/i.exec(s);
  if (!m) return null;
  const v = parseInt(m[2], 16);
  return m[1] ? (-v) & 0xffff : v;
};

/**
 * Like the original, a program is translated with absolute addresses (jumps xC0D, CALL 9D0D,
 * @label as an immediate, label cells in mode E). `relocatable` gives PC-relative code
 * (jumps xD0D, CALL 9D1D, modes C and F) — the form used for ROM routines.
 */
export function assemble(src: string, origin = 0, limit = RAM_SIZE, relocatable = false): AsmResult {
  const lines = src.split(/\r?\n/);
  const errors: AsmError[] = [];
  const labels = new Map<string, number>();
  const lineAddr = new Map<number, number>();
  const bytes = new Uint8Array(limit);

  // operand parser; `labels` may be incomplete in pass 1, which only needs sizes
  const operand = (raw: string, final: boolean): Op => {
    const t = raw.replace(/\s+/g, '');
    const u = t.toUpperCase();
    let m: RegExpExecArray | null;
    if ((m = /^R([0-3])$/.exec(u))) return { kind: 'mode', nib: +m[1] };
    if ((m = /^\(R([0-3])\)$/.exec(u))) return { kind: 'mode', nib: 4 + +m[1] };
    if ((m = /^\(R([0-3])\)\+$/.exec(u))) return { kind: 'mode', nib: 8 + +m[1] };
    if ((m = /^P([0-7])$/.exec(u))) return { kind: 'port', n: +m[1] };
    if (u === 'SP') return { kind: 'sp' };
    if (u.startsWith('@')) {
      const name = u.slice(1);
      if (final && !labels.has(name)) fail(`метка «${t.slice(1)}» не найдена`);
      return { kind: 'mode', nib: relocatable ? 0xc : 0xd, label: name, at: true };
    }
    if (labels.has(u)) return { kind: 'mode', nib: relocatable ? 0xf : 0xe, label: u }; // labels win over numbers ("1abc:" is a valid label)
    const n = parseNum(t);
    if (n !== null) return { kind: 'mode', nib: 0xd, ext: n };
    if (final && /^-?[0-9A-F]+$/i.test(t)) fail(`число ${t} не помещается в 16 бит`);
    if (!t) fail('пропущен операнд');
    if (final) fail(`неверный операнд «${raw.trim()}»`);
    return { kind: 'mode', nib: relocatable ? 0xf : 0xe, label: u }; // forward label reference
  };

  const target = (raw: string, final: boolean): { label: boolean; v: number } => {
    const u = raw.trim().toUpperCase();
    if (labels.has(u)) return { label: true, v: labels.get(u)! };
    const n = parseNum(u);
    if (n !== null) return { label: false, v: n };
    if (final) fail(`метка «${raw.trim()}» не найдена`);
    return { label: true, v: 0 };
  };

  const encodeLine = (text: string, addr: number, final: boolean): number[] => {
    const sp = text.search(/\s/);
    const mn = (sp < 0 ? text : text.slice(0, sp)).toUpperCase();
    const rest = sp < 0 ? '' : text.slice(sp + 1).trim();
    const ops = splitOperands(rest);
    const want = (n: number) => { if (ops.length !== n) fail(n ? `команда ${mn} требует операндов: ${n}` : `у команды ${mn} нет операндов`); };
    // words: opcode followed by extension words; PC-relative exts are fixed up once the length is known
    const words: (number | { rel: number })[] = [];
    const extOf = (o: Mode) => {
      if (o.label !== undefined) {
        const v = labels.get(o.label) ?? 0;
        words.push(relocatable ? { rel: v } : v);
      } else if (o.ext !== undefined) words.push(o.ext);
    };
    const modeOp = (raw: string, what: string, allowImm = true): Mode => {
      const o = operand(raw, final);
      if (o.kind !== 'mode') fail(`${what}: здесь нельзя использовать «${raw.trim()}»`);
      const m = o as Mode;
      if (m.at) fail(`${what}: адрес метки (@) можно только загрузить командой MOV`);
      if (m.nib === 0xd && !allowImm) fail(`${what}: здесь нельзя использовать число`);
      return m;
    };

    if (mn === 'NOP') { want(0); return [0x0000]; }
    if (mn === 'STOP') { want(0); return [0xffff]; }
    if (mn === 'DATA') {
      want(1);
      const s = ops[0];
      if (s.startsWith('"')) {
        if (s.length < 2 || !s.endsWith('"')) fail('строка должна заканчиваться кавычкой "');
        const b = encode1251(s.slice(1, -1));
        if (!b) fail('в строке есть символы, которых нет в кодировке Windows-1251');
        if (!b!.length) fail('пустая строка');
        if (b!.length & 1) b!.push(0);
        const out: number[] = [];
        for (let i = 0; i < b!.length; i += 2) out.push(b![i] | (b![i + 1] << 8));
        return out;
      }
      const n = parseNum(s);
      if (n === null) fail(`неверное число «${s}»`);
      return [n!];
    }

    if (mn in TWO) {
      want(2);
      const code = TWO[mn];
      const a = operand(ops[0], final), b = operand(ops[1], final);
      if (mn === 'MOV' && (a.kind === 'sp' || b.kind === 'sp')) { // MOV SP,Rx / MOV Rx,SP
        const reg = (o: Op) => (o.kind === 'mode' && o.nib < 4 ? o.nib : fail('с регистром SP можно обмениваться только регистрами R0–R3'));
        return a.kind === 'sp' ? [0xcec0 | reg(b)] : [0xce0c | (reg(a) << 4)];
      }
      if (a.kind !== 'mode' || b.kind !== 'mode') fail(`команда ${mn} не работает с портами и SP`);
      const s = a as Mode, d = b as Mode;
      if (s.at && code !== 0x01) fail('адрес метки (@) можно загрузить только командой MOV');
      if (d.nib === 0xd || d.at) fail('второй операнд (приёмник) не может быть числом');
      if (s.label !== undefined && d.label !== undefined) fail('операции «память-память» запрещены');
      words.push((code << 8) | (s.nib << 4) | d.nib);
      extOf(s); extOf(d);
    } else if (mn in ONE) {
      want(1);
      const o = modeOp(ops[0], mn, false);
      words.push((ONE[mn] << 8) | (o.nib << 4));
      extOf(o);
    } else if (mn in SHIFT || (mn.endsWith('B') && mn.slice(0, -1) in SHIFT)) {
      want(2);
      const byte = !(mn in SHIFT);
      const n = parseNum(ops[0].trim());
      if (n === null || n < 1 || n > 0x10) fail('величина сдвига — число от 1 до 10 (шестнадцатеричное)');
      const d = modeOp(ops[1], mn, false);
      words.push((SHIFT[byte ? mn.slice(0, -1) : mn] << 12) | ((byte ? 0xf : 0xe) << 8) | ((n! - 1) << 4) | d.nib);
      extOf(d);
    } else if (mn in JUMP || mn === 'CALL') {
      want(1);
      const t = target(ops[0], final);
      const rel = (t.v - (addr + 4)) & 0xffff;
      if (mn === 'CALL') return relocatable && t.label ? [0x9d1d, rel] : [0x9d0d, t.v];
      const op = (JUMP[mn] << 12) | (t.label ? 0x0d : 0);
      return relocatable ? [op | 0x0d00, rel] : [op | 0x0c00, t.v];
    } else if (mn === 'RET') {
      if (ops.length > 1) fail('у команды RET не больше одного операнда');
      const n = ops.length ? parseNum(ops[0]) : 0;
      if (n === null || n & 1 || n > 0x1fe) fail('RET n: n — чётное число байт от 0 до 1FE');
      return [0x0d00 | (n! >> 1)];
    } else if (mn === 'SYSTEM') {
      want(1);
      const n = parseNum(ops[0]);
      if (n === null || n > 0xff) fail('номер подпрограммы ПЗУ — число от 0 до FF');
      return [0x9c00 | n!];
    } else if (mn === 'IN' || mn === 'OUT') {
      want(2);
      const isIn = mn === 'IN';
      const p = operand(ops[isIn ? 0 : 1], final);
      const v = modeOp(ops[isIn ? 1 : 0], mn, false); // a number cannot go straight to a port
      let g = 0, pn = 0;
      if (p.kind === 'port') pn = p.n;
      else if (p.kind === 'mode' && p.nib >= 4 && p.nib < 0xc) { g = 1; pn = p.nib; }
      else fail('порт задаётся как P0–P7, (Rx) или (Rx)+');
      words.push(isIn ? ((g << 12) | 0x0a00 | (pn << 4) | v.nib) : ((g << 12) | 0x0b00 | (v.nib << 4) | pn));
      extOf(v);
    } else {
      fail(`неизвестная команда «${mn}»`);
    }
    // fix up PC-relative extension words: offset counts from the word after the one being read
    return words.map((w, i) => (typeof w === 'number' ? w : (w.rel - (addr + 2 * (i + 1))) & 0xffff));
  };

  const texts = lines.map((l) => stripComment(l).trim());
  const isLabel = (t: string) => t.endsWith(':') && !/\s/.test(t);
  // label names are known up front, so a forward reference like `d` is never taken for a hex number
  texts.forEach((t, i) => {
    if (!isLabel(t)) return;
    const name = t.slice(0, -1).toUpperCase();
    if (!name) errors.push({ line: i, message: 'пустое имя метки' });
    else if (labels.has(name)) errors.push({ line: i, message: `метка «${t.slice(0, -1)}» уже есть` });
    else labels.set(name, 0);
  });

  // pass 1 fixes label addresses, pass 2 encodes and reports errors
  let addr = origin;
  const seen = new Set<string>();
  for (const final of [false, true]) {
    addr = origin;
    for (let i = 0; i < lines.length; i++) {
      const text = texts[i];
      if (!text) continue;
      try {
        if (isLabel(text)) {
          const name = text.slice(0, -1).toUpperCase();
          if (!final && name && !seen.has(name)) { seen.add(name); labels.set(name, addr); }
          continue;
        }
        if (/^[^\s"]+:/.test(text)) fail('после метки с двоеточием в строке ничего не должно быть');
        const words = encodeLine(text, addr, final);
        if (final) {
          if (addr + 2 * words.length > origin + limit) {
            errors.push({ line: i, message: `программа не помещается в память (${hex(limit)} байт)` });
            break;
          }
          lineAddr.set(i, addr);
          for (const w of words) {
            bytes[addr - origin] = w & 0xff;
            bytes[addr - origin + 1] = w >> 8;
            addr += 2;
          }
        } else addr += 2 * words.length;
      } catch (e) {
        if (!(e instanceof LineError)) throw e;
        if (final) errors.push({ line: i, message: e.message });
      }
    }
  }
  errors.sort((a, b) => a.line - b.line);
  return { bytes, size: addr - origin, errors, lineAddr, labels };
}

// ---- disassembler ----
const NAMES2 = ['', 'MOV', 'ADD', 'SUB', 'CMP', 'MUL', 'DIV', 'AND', 'OR', 'XOR'];
const NAMESJ = ['', 'JMP', 'JGE', 'JL', 'JNZ', 'JZ', 'JLE', 'JG'];
const NAMESS = ['', '', '', '', 'SHL', 'SHR', 'SAR', 'ROL', 'ROR', 'RCL', 'RCR'];
const shortHex = (v: number) => v.toString(16).toUpperCase();
const signedOff = (d: number) => (d & 0x8000 ? `-${shortHex(0x10000 - d)}` : `+${shortHex(d)}`);

export interface DisLine { addr: number; words: number[]; text: string }

/** Decodes one instruction; `read(addr)` returns the word at addr. */
export function disasm1(read: (a: number) => number, addr: number): DisLine {
  const w = read(addr);
  const words = [w];
  let pc = addr + 2;
  const ext = () => { const v = read(pc); words.push(v); pc += 2; return v; };
  const op = (nib: number): string => {
    const r = `R${nib & 3}`;
    switch (nib >> 2) {
      case 0: return r;
      case 1: return `(${r})`;
      case 2: return `(${r})+`;
    }
    if (nib === 0xc) return `PC${signedOff(ext())}`;
    if (nib === 0xd) return shortHex(ext());
    if (nib === 0xe) return `(${shortHex(ext())})`;
    if (nib === 0xf) return `(PC${signedOff(ext())})`;
    return '?';
  };
  const g = w >> 12, o = (w >> 8) & 15, a = (w >> 4) & 15, b = w & 15;
  const done = (text: string): DisLine => ({ addr, words, text });
  if (w === 0xffff) return done('STOP');
  if (w === 0) return done('NOP');
  if (o >= 1 && o <= 9) { // the CPU ignores other values of the high nibble
    const s = op(a);
    return done(`${NAMES2[o]}${g === 0xc ? 'B' : ''} ${s}, ${op(b)}`);
  }
  if ((o === 0xa || o === 0xb) && g <= 1) {
    const port = (n: number) => (g ? op(n) : `P${n}`);
    return done(o === 0xa ? `IN ${port(a)}, ${op(b)}` : `OUT ${op(a)}, ${port(b)}`);
  }
  if (o === 0xc && g === 9) return done(`SYSTEM ${hex(w & 0xff, 2)}`);
  if (o === 0xc && g >= 1 && g <= 7) return done(`${NAMESJ[g]} ${hex(ext())}`);
  if (o === 0xd) {
    if (g === 0) return done((w & 0xff) ? `RET ${shortHex((w & 0xff) * 2)}` : 'RET');
    if (g === 9) { const d = ext(); return done(`CALL ${hex(a ? (pc + d) & 0xffff : d)}`); }
    if (g <= 7) { const d = ext(); return done(`${NAMESJ[g]} ${hex((pc + d) & 0xffff)}`); }
  }
  if (o === 0xe || o === 0xf) {
    if (g >= 4 && g <= 0xa) return done(`${NAMESS[g]}${o === 0xf ? 'B' : ''} ${shortHex(a + 1)}, ${op(b)}`);
    if (o === 0xe) {
      if (g === 1) return done(`NOT ${op(a)}`);
      if (g === 2) return done(`PUSH ${op(a)}`);
      if (g === 3) return done(`POP ${op(a)}`);
      if (g === 0xb) return done(`SWAPB ${op(a)}`);
      if (g === 0xc && a === 0xc && b < 4) return done(`MOV SP, R${b}`);
      if (g === 0xc && b === 0xc && a < 4) return done(`MOV R${a}, SP`);
    }
  }
  return done(`DATA ${hex(w)}`);
}

/** Linear sweep, like the original debugger window: one entry per instruction. */
export function disasmRange(read: (a: number) => number, from: number, to: number): DisLine[] {
  const out: DisLine[] = [];
  for (let a = from; a < to; ) {
    const l = disasm1(read, a);
    if (a + 2 * l.words.length > to) l.words.length = (to - a) >> 1;
    out.push(l);
    a += 2 * l.words.length;
  }
  return out;
}

// ---- ROM ----
export interface RomRoutine { name: string; comment: string; addr: number; words: number[]; source?: string }

/**
 * .rom text format (same as the original): routines are separated by comment blocks;
 * the first comment line is the routine name; code lines start with a hex word, the rest is ignored.
 */
export function parseRom(text: string): RomRoutine[] {
  const out: RomRoutine[] = [];
  let cur: RomRoutine | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith(';')) {
      const c = line.slice(1).trim();
      if (!cur || cur.words.length) { cur = { name: c, comment: '', addr: 0, words: [] }; out.push(cur); }
      else if (!/^-+$/.test(c)) cur.comment += (cur.comment ? '\n' : '') + c;
      continue;
    }
    const m = /^([0-9A-F]{1,4})\b/i.exec(line);
    if (!m) throw new Error(`Непонятная строка в файле ПЗУ: «${line}»`);
    if (!cur) { cur = { name: '', comment: '', addr: 0, words: [] }; out.push(cur); }
    cur.words.push(parseInt(m[1], 16));
  }
  return out.filter((r) => r.words.length);
}

/** Builds the ROM image: vector table at 0x4000, routines from 0x4200. */
export function buildRom(routines: RomRoutine[]): Uint8Array {
  if (routines.length > 256) throw new Error('В ПЗУ может быть не больше 256 подпрограмм');
  const img = new Uint8Array(ROM_SIZE);
  let addr = ROM_CODE;
  routines.forEach((r, i) => {
    if (addr + 2 * r.words.length > ROM_BASE + ROM_SIZE) throw new Error('Подпрограммы не помещаются в ПЗУ');
    r.addr = addr;
    img[2 * i] = addr & 0xff;
    img[2 * i + 1] = addr >> 8;
    for (const w of r.words) {
      img[addr - ROM_BASE] = w & 0xff;
      img[addr - ROM_BASE + 1] = w >> 8;
      addr += 2;
    }
  });
  return img;
}

/** Program → .rom text that can be appended to a ROM file. */
export function formatRom(name: string, words: number[]): string {
  const read = (a: number) => words[a >> 1] ?? 0;
  const lines = [`; ${name}`, ';---------------------------'];
  for (const l of disasmRange(read, 0, words.length * 2)) {
    lines.push(`${hex(l.words[0])} ${l.text}`);
    for (const e of l.words.slice(1)) lines.push(hex(e));
  }
  return lines.join('\r\n') + '\r\n';
}
