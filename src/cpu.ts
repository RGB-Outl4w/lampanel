// Processor model of «ЛамПанель»: 4 general registers, PC, SP, PS (bits O C Z N),
// 256 bytes of RAM, ROM at 0x4000 (256-entry vector table, code from 0x4200),
// 8 sixteen-bit ports driving an 8×16 lamp panel. Encoding is bit-compatible
// with the original program, so its .rom files and machine codes work as-is.

export const RAM_SIZE = 0x100;
export const ROM_BASE = 0x4000;
export const ROM_CODE = 0x4200;
export const ROM_SIZE = 0x4000;
export const STACK_TOP = 0x100;

export const N = 1, Z = 2, C = 4, O = 8;

export class CpuError extends Error {}

/** One step of history: registers before the step plus every byte/port overwritten by it. */
interface Undo { r: number[]; pc: number; sp: number; ps: number; writes: number[] }

// Operand location: register 0..3, memory address, or an immediate value.
type Loc = { reg: number } | { addr: number } | { imm: number };

const hex4 = (v: number) => v.toString(16).toUpperCase().padStart(4, '0');

export class Machine {
  r = new Uint16Array(4);
  pc = 0;
  sp = STACK_TOP;
  ps = 0;
  ram = new Uint8Array(RAM_SIZE);
  rom = new Uint8Array(ROM_SIZE);
  romImage: Uint8Array = new Uint8Array(ROM_SIZE); // pristine copy, restored on reset
  ports = new Uint16Array(8);
  halted = true;
  history: Undo[] = [];
  private journal: number[] | null = null;
  private at = 0; // address of the instruction being executed

  loadRom(image: Uint8Array) {
    this.romImage = image;
    this.rom.set(image);
  }

  /** Prepare a fresh run: program into RAM, ROM restored. Registers R0–R3 and ports survive, like in the original. */
  reset(program: Uint8Array) {
    this.ram.fill(0);
    this.ram.set(program.subarray(0, RAM_SIZE));
    this.rom.set(this.romImage);
    this.pc = 0;
    this.sp = STACK_TOP;
    this.ps = 0;
    this.halted = false;
    this.history = [];
  }

  // ---- memory ----
  private where(addr: number): [Uint8Array, number] | null {
    if (addr < RAM_SIZE) return [this.ram, addr];
    if (addr >= ROM_BASE && addr < ROM_BASE + ROM_SIZE) return [this.rom, addr - ROM_BASE];
    return null;
  }
  /** Reading a missing cell gives 0, as in the original. */
  readByte(addr: number) {
    const w = this.where(addr & 0xffff);
    return w ? w[0][w[1]] : 0;
  }
  writeByte(addr: number, v: number) {
    addr &= 0xffff;
    const w = this.where(addr);
    if (!w) throw new CpuError(`Запись в несуществующую ячейку памяти ${hex4(addr)}`);
    // ROM routines keep their variables inside the ROM, user programs may not write there
    if (w[0] === this.rom && this.at < ROM_BASE) throw new CpuError(`Запись в ПЗУ запрещена (адрес ${hex4(addr)})`);
    this.journal?.push(addr, w[0][w[1]]);
    w[0][w[1]] = v & 0xff;
  }
  readWord(addr: number) {
    return this.readByte(addr) | (this.readByte(addr + 1) << 8);
  }
  writeWord(addr: number, v: number) {
    this.writeByte(addr, v);
    this.writeByte(addr + 1, v >> 8);
  }
  private setPort(i: number, v: number) {
    this.journal?.push(-1 - i, this.ports[i]);
    this.ports[i] = v;
  }
  private fetch() {
    if (!this.where(this.pc)) throw new CpuError(`Выполнение вышло за пределы памяти (адрес ${hex4(this.pc)}). Нет команды STOP?`);
    const w = this.readWord(this.pc);
    this.pc = (this.pc + 2) & 0xffff;
    return w;
  }
  private push(v: number) {
    this.sp = (this.sp - 2) & 0xffff;
    this.writeWord(this.sp, v);
  }
  private pop() {
    const v = this.readWord(this.sp);
    this.sp = (this.sp + 2) & 0xffff;
    return v;
  }

  // ---- operands ----
  // nibble = mode(2 bits) + register(2 bits); mode 3: C = PC+n (address value), D = immediate,
  // E = memory at address n, F = memory at PC+n
  private operand(nib: number, byte: boolean): Loc {
    const reg = nib & 3;
    switch (nib >> 2) {
      case 0: return { reg };
      case 1: return { addr: this.r[reg] };
      case 2: {
        const addr = this.r[reg];
        this.r[reg] = addr + (byte ? 1 : 2);
        return { addr };
      }
    }
    if (nib === 0xc) { const d = this.fetch(); return { imm: (this.pc + d) & 0xffff }; }
    if (nib === 0xd) return { imm: this.fetch() };
    if (nib === 0xe) return { addr: this.fetch() };
    const d = this.fetch();
    return { addr: (this.pc + d) & 0xffff }; // F
  }
  private get(l: Loc, byte: boolean) {
    if ('imm' in l) return byte ? l.imm & 0xff : l.imm;
    if ('reg' in l) return byte ? this.r[l.reg] & 0xff : this.r[l.reg];
    return byte ? this.readByte(l.addr) : this.readWord(l.addr);
  }
  private put(l: Loc, v: number, byte: boolean, extend = false) {
    if ('imm' in l) throw new CpuError('Результат нельзя записать в число');
    if ('reg' in l) {
      // MOVB into a register sign-extends (as the original does); other byte ops keep the high byte
      this.r[l.reg] = !byte ? v : extend ? (v & 0x80 ? 0xff00 : 0) | (v & 0xff) : (this.r[l.reg] & 0xff00) | (v & 0xff);
    } else if (byte) this.writeByte(l.addr, v);
    else this.writeWord(l.addr, v);
  }

  // ---- flags ----
  private nz(v: number, byte: boolean, keep = 0) {
    const sign = byte ? 0x80 : 0x8000, mask = byte ? 0xff : 0xffff;
    this.ps = (this.ps & keep) | (v & sign ? N : 0) | ((v & mask) === 0 ? Z : 0);
  }
  private sub(a: number, b: number, byte: boolean) {
    const mask = byte ? 0xff : 0xffff, sign = byte ? 0x80 : 0x8000;
    const r = (a - b) & mask;
    this.nz(r, byte);
    if (a < b) this.ps |= C;
    if ((a ^ b) & (a ^ r) & sign) this.ps |= O;
    return r;
  }

  private condition(g: number) {
    // conditions look at the sign of the last result only (O is ignored), as in the original
    const z = !!(this.ps & Z), lt = !!(this.ps & N);
    switch (g) {
      case 1: return true;        // JMP
      case 2: return !lt;         // JGE
      case 3: return lt;          // JL
      case 4: return !z;          // JNZ
      case 5: return z;           // JZ
      case 6: return lt || z;     // JLE
      case 7: return !lt && !z;   // JG
    }
    return false;
  }

  /** Executes one instruction. Returns false when STOP was executed. */
  step(): boolean {
    if (this.halted) return false;
    const undo: Undo = { r: [...this.r], pc: this.pc, sp: this.sp, ps: this.ps, writes: [] };
    this.journal = undo.writes;
    try {
      this.exec();
    } catch (e) {
      this.restore(undo);
      this.halted = true;
      throw e;
    } finally {
      this.journal = null;
    }
    this.history.push(undo);
    if (this.history.length > 10000) this.history.shift();
    return !this.halted;
  }

  undo() {
    const u = this.history.pop();
    if (!u) return false;
    this.restore(u);
    this.halted = false;
    return true;
  }

  private restore(u: Undo) {
    for (let i = u.writes.length - 2; i >= 0; i -= 2) {
      const a = u.writes[i], v = u.writes[i + 1];
      if (a < 0) this.ports[-1 - a] = v;
      else { const [m, j] = this.where(a)!; m[j] = v; }
    }
    this.r.set(u.r);
    this.pc = u.pc; this.sp = u.sp; this.ps = u.ps;
  }

  private exec() {
    this.at = this.pc;
    const w = this.fetch();
    if (w === 0xffff) { this.halted = true; return; }
    const g = w >> 12, op = (w >> 8) & 15, a = (w >> 4) & 15, b = w & 15;

    // NOP, and like in the original every undefined code also does nothing
    if (op === 0) return;

    if (op <= 9) {
      const byte = g === 0xc; // other values of the high nibble are ignored, as in the original
      const src = this.operand(a, byte), s = this.get(src, byte);
      const dst = this.operand(b, byte);
      const mask = byte ? 0xff : 0xffff, sign = byte ? 0x80 : 0x8000;
      if (op === 4) { this.sub(s, this.get(dst, byte), byte); return; } // CMP: flags of src − dst
      if (op === 1) { this.put(dst, s, byte, true); this.nz(s, byte); return; }
      const d = this.get(dst, byte);
      let r: number;
      switch (op) {
        case 2: {
          r = (d + s) & mask;
          this.nz(r, byte);
          if (d + s > mask) this.ps |= C;
          if (~(d ^ s) & (d ^ r) & sign) this.ps |= O;
          break;
        }
        case 3: r = this.sub(d, s, byte); break;
        case 5: {
          const p = d * s;
          r = p & mask;
          this.nz(r, byte);
          if (p > mask) this.ps |= C | O;
          break;
        }
        case 6:
          if (s === 0) throw new CpuError('Деление на ноль');
          r = Math.floor(d / s);
          this.nz(r, byte);
          break;
        case 7: r = d & s; this.nz(r, byte); break;
        case 8: r = d | s; this.nz(r, byte); break;
        default: r = d ^ s; this.nz(r, byte); break;
      }
      this.put(dst, r, byte);
      return;
    }

    if (op === 0xa || op === 0xb) { // IN / OUT; g=1: port number taken from a register operand
      if (g > 1) return;
      const portOf = (nib: number) => {
        let port = nib;
        if (g === 1) {
          const pl = this.operand(nib, true);
          port = 'reg' in pl ? this.r[pl.reg] : 'addr' in pl ? pl.addr : pl.imm;
        }
        if (port > 7) throw new CpuError(`Нет порта с номером ${port.toString(16).toUpperCase()}`);
        return port;
      };
      if (op === 0xa) {
        const v = this.ports[portOf(a)];
        this.put(this.operand(b, false), v, false);
        this.nz(v, false);
      } else {
        const v = this.get(this.operand(a, false), false);
        this.setPort(portOf(b), v);
        this.nz(v, false);
      }
      return;
    }

    if (op === 0xc && g >= 1 && g <= 7) { // jumps to an absolute address
      const t = this.fetch();
      if (this.condition(g)) this.pc = t;
      return;
    }
    if (op === 0xc) { // SYSTEM n
      if (g !== 9) return;
      const n = w & 0xff, target = this.readWord(ROM_BASE + 2 * n);
      if (!target) throw new CpuError(`В ПЗУ нет подпрограммы ${n.toString(16).toUpperCase()}`);
      this.push(this.pc);
      this.pc = target;
      return;
    }

    if (op === 0xd) {
      if (g === 0) { // RET n: low byte = number of extra words to drop
        this.pc = this.pop();
        this.sp = (this.sp + 2 * (w & 0xff)) & 0xffff;
        return;
      }
      if (g > 7 && g !== 9) return;
      const d = this.fetch();
      if (g === 9) { // CALL: a=1 relative, a=0 absolute
        this.push(this.pc);
        this.pc = a ? (this.pc + d) & 0xffff : d;
        return;
      }
      if (this.condition(g)) this.pc = (this.pc + d) & 0xffff;
      return;
    }

    // op E (word) / F (byte): one-operand group
    const byte = op === 0xf;
    if (g >= 4 && g <= 0xa) { this.shift(g, a + 1, this.operand(b, byte), byte); return; }
    if (byte) return;
    switch (g) {
      case 1: { const l = this.operand(a, false); const v = ~this.get(l, false) & 0xffff; this.put(l, v, false); this.nz(v, false); return; } // NOT
      case 2: { const v = this.get(this.operand(a, false), false); this.push(v); return; }                                                    // PUSH
      case 3: { const v = this.pop(); this.put(this.operand(a, false), v, false); this.nz(v, false); return; }                                // POP
      case 0xb: { const l = this.operand(a, false); const v = this.get(l, false); this.put(l, ((v >> 8) | (v << 8)) & 0xffff, false); return; } // SWAPB
      case 0xc: // MOV SP,Rx / MOV Rx,SP (C stands for SP)
        if (a === 0xc && b < 4) { this.r[b] = this.sp; this.nz(this.sp, false); return; }
        if (b === 0xc && a < 4) { this.sp = this.r[a]; this.nz(this.sp, false); return; }
    }
  }

  private shift(g: number, count: number, l: Loc, byte: boolean) {
    const bits = byte ? 8 : 16, mask = byte ? 0xff : 0xffff, top = byte ? 0x80 : 0x8000;
    let v = this.get(l, byte), c = this.ps & C ? 1 : 0;
    for (let i = 0; i < count; i++) {
      switch (g) {
        case 4: c = v & top ? 1 : 0; v = (v << 1) & mask; break;                       // SHL
        case 5: c = v & 1; v >>= 1; break;                                             // SHR
        case 6: c = v & 1; v = (v >> 1) | (v & top); break;                            // SAR
        case 7: c = v & top ? 1 : 0; v = ((v << 1) | c) & mask; break;                 // ROL
        case 8: c = v & 1; v = (v >> 1) | (c << (bits - 1)); break;                    // ROR
        case 9: { const o = v & top ? 1 : 0; v = ((v << 1) | c) & mask; c = o; break; } // RCL
        default: { const o = v & 1; v = (v >> 1) | (c << (bits - 1)); c = o; break; }  // RCR
      }
    }
    this.put(l, v, byte);
    this.ps = (this.ps & ~C) | (c ? C : 0); // shifts change only the carry flag, as in the original
  }
}
