import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { assemble, buildRom, disasmRange, formatRom, parseRom } from '../src/asm.ts';
import { buildDefaultRom } from '../src/rom.ts';
import { Machine } from '../src/cpu.ts';
import { EXAMPLES, POLYAKOV_EXAMPLES } from '../src/examples.ts';

// ROM and examples of the original program, included with the author's permission
const POLYAKOV = new URL('../src/polyakov/', import.meta.url);
const polyakovRom = () => parseRom(readFileSync(new URL('lampanel.rom', POLYAKOV), 'utf8'));
const polyakovExample = (file: string) => readFileSync(new URL(`examples/${file}`, POLYAKOV), 'utf8');
const words = (src: string, reloc = false) => {
  const r = assemble(src.split('|').join('\n'), 0, 0x100, reloc);
  assert.deepEqual(r.errors, [], src);
  return Array.from({ length: r.size >> 1 }, (_, i) => (r.bytes[2 * i] | (r.bytes[2 * i + 1] << 8)).toString(16).toUpperCase().padStart(4, '0')).join(' ');
};

test('original examples translate to the same bytes as in lampanel.exe', () => {
  // SHA-256 of each 256-byte memory image produced by lampanel.exe (the images themselves are not stored)
  const golden: Record<string, string> = JSON.parse(readFileSync(new URL('./examples-golden.json', import.meta.url), 'utf8'));
  for (const [name, sha] of Object.entries(golden)) {
    const r = assemble(polyakovExample(name));
    assert.deepEqual(r.errors, [], name);
    assert.equal(createHash('sha256').update(r.bytes).digest('hex'), sha, name);
  }
});

test('relocatable encodings match the original "save as ROM"', () => {
  const cases: [string, string][] = [
    ['mov R0, R1|mov 5, R2|mov (R1), R2|mov (R2)+, R3|mov R0, (R1)|mov R0, (R1)+|mov (R0)+, (R1)+', '0101 01D2 0005 0152 01A3 0105 0109 0189'],
    ['movb R0, R1|cmpb R0, R1|movb 1, R1|cmpb 1, R1|movb (R0)+, (R1)+', 'C101 C401 C1D1 0001 C4D1 0001 C189'],
    ['not R1|not (R1)|not (R2)+|swapb R1|swapb (R1)|swapb (R1)+', '1E10 1E50 1EA0 BE10 BE50 BE90'],
    ['shl 1, R1|shr 2, R1|sar 3, R1|rol 4, R1|ror 5, R1|rcl 6, R1|rcr 10, R1', '4E01 5E11 6E21 7E31 8E41 9E51 AEF1'],
    ['shlb 1, R1|shrb 2, R1|sarb 3, R1|rolb 4, R1|rorb 5, R1|rclb 6, R1|rcrb 10, R1', '4F01 5F11 6F21 7F31 8F41 9F51 AFF1'],
    ['q:|jmp q|jge q|jl q|jnz q|jz q|jle q|jg q|call q', '1D0D FFFC 2D0D FFF8 3D0D FFF4 4D0D FFF0 5D0D FFEC 6D0D FFE8 7D0D FFE4 9D1D FFE0'],
    ['system 0|system 13|system FF|ret|ret 2|ret 10', '9C00 9C13 9CFF 0D00 0D01 0D08'],
    ['push R0|push R3|pop R0|pop R3|push (R1)|push (R1)+|pop (R1)|pop (R1)+', '2E00 2E30 3E00 3E30 2E50 2E90 3E50 3E90'],
    ['mov SP, R0|mov R0, SP|mov SP, R2|mov R3, SP', 'CEC0 CE0C CEC2 CE3C'],
    ['in P0, R0|in P7, R3|out R0, P0|out R3, P7|in (R2), R1|out R1, (R2)|out (R0)+, P1|in P1, (R0)+', '0A00 0A73 0B00 0B37 1A61 1B16 0B81 0A18'],
    ['not d|swapb d|shl 2, d|push d|pop d|stop|d:|data 0', '1EF0 0012 BEF0 000E 4E1F 000A 2EF0 0006 3EF0 0002 FFFF 0000'],
    ['mov 7, d|stop|d:|data 1234', '01DF 0007 0002 FFFF 1234'],
    ['mov @d, R0|mov @e, R1|stop|d:|e:|data 1', '01C0 0006 01C1 0002 FFFF 0001'],
    ['jmp 4', '1D00 0000'],
    ['jmp FFFE', '1D00 FFFA'],
    ['data 1234|data "AB"|data "ABC"|data -1', '1234 4241 4241 0043 FFFF'],
  ];
  for (const [src, want] of cases) assert.equal(words(src, true), want, src);
});

test('absolute encodings match the original normal translation', () => {
  const cases: [string, string][] = [
    ['q:|nop|jmp q|jge q|call q|stop', '0000 1C0D 0000 2C0D 0000 9D0D 0000 FFFF'],
    ['jmp e|call e|stop|e:|stop', '1C0D 000A 9D0D 000A FFFF FFFF'],
    ['jmp 10', '1C00 0010'],
    ['mov @d,R0|mov d,R1|mov R1,d|mov 7,d|stop|d:|data 1234', '01D0 0014 01E1 0014 011E 0014 01DE 0007 0014 FFFF 1234'],
    ['cmp d,R1|movb d,R0|movb R0,d|cmpb 1,d|stop|d:|data 0', '04E1 0014 C1E0 0014 C10E 0014 C4DE 0001 0014 FFFF 0000'],
    ['in P0,d|stop|d:|data 0', '0A0E 0006 FFFF 0000'],
  ];
  for (const [src, want] of cases) assert.equal(words(src), want, src);
});

test('rejects what the original rejects', () => {
  for (const src of ['push 5', 'mov 1, 2', 'cmp R0, 5', 'jmp R0', 'jmp (R0)', 'call (R0)', 'q: nop', 'mov 10000, R0',
    'out 5, P0', 'in P8, R0', 'shl 0, R0', 'shl 11, R0', 'ret 3', 'mov SP, (R0)', 'mov (R0), SP', 'mov 100, SP',
    "data 'AB'", 'data 12345', 'data', 'mov d, d|d:|data 0', 'mov @d, d|d:|data 0', 'add @d, R1|d:|data 0',
    'jmp nowhere', 'foo R0', 'nop R0', 'mov R0', 'a:|a:', 'data ""']) {
    assert.ok(assemble(src.split('|').join('\n')).errors.length, src);
  }
  // labels: any characters, any case, may look like a hex number
  assert.equal(words('a-b:|jmp A-B|1abc:|jmp 1ABC|метка:|jmp МЕТКА'), '1C0D 0000 1C0D 0004 1C0D 0008');
  assert.equal(assemble('nop\n'.repeat(129)).errors[0].line, 128);
});

test('disassembler names like the original', () => {
  const ws = [0x010e, 0x000a, 0x1c0d, 0x0014, 0x01e0, 0x000a, 0x2c00, 0x0010, 0x9d0d, 0x0010, 0x01d0, 0x0012, 0x01c0, 0x0002, 0x01f1, 0xfffa, 0x0e01, 0xffff];
  const text = disasmRange((a) => ws[a >> 1], 0, ws.length * 2).map((l) => l.text);
  assert.deepEqual(text, ['MOV R0, (A)', 'JMP 0014', 'MOV (A), R0', 'JGE 0010', 'CALL 0010', 'MOV 12, R0', 'MOV PC+2, R0', 'MOV (PC-6), R1', 'DATA 0E01', 'STOP']);
});

test('ROM: text format round trip and the original lampanel.rom', () => {
  const rom = buildDefaultRom();
  assert.equal(rom.length, 0x14);
  const again = parseRom(rom.map((r) => formatRom(r.name, r.words)).join(''));
  assert.deepEqual(again.map((r) => r.words), rom.map((r) => r.words));

  const orig = polyakovRom();
  assert.equal(orig.length, 0x14);
  assert.equal(orig[0].name, 'Очистка портов');
  const m = new Machine();
  m.loadRom(buildRom(orig));
  // panel contents recorded from lampanel.exe
  const runs: [string, string][] = [
    ['mov 123,R0|system 13|stop', '0000 19CE 0821 0826 08C1 0901 09EE 0000'],
    ['mov ABC,R0|system 12|stop', '0000 3C66 04A9 0926 11E9 2029 2026 0000'],
    ['mov 5,R0|mov 1,R1|system 10|stop', '0000 3DE6 0509 09C6 1029 2029 21C6 0000'],
    ['mov FFFF,R0|system 11|stop', '0000 18C6 2529 2529 2529 2529 18C6 0000'],
  ];
  for (const [src, ports] of runs) {
    m.reset(assemble(src.split('|').join('\n')).bytes);
    while (m.step());
    assert.equal([...m.ports].map((v) => v.toString(16).toUpperCase().padStart(4, '0')).join(' '), ports, src);
  }
});

test('bundled examples translate and stop, with both built-in ROMs', () => {
  const all = [...EXAMPLES, ...POLYAKOV_EXAMPLES.map((e) => ({ ...e, code: polyakovExample(e.file) }))];
  for (const romImage of [buildRom(polyakovRom()), buildRom(buildDefaultRom())]) {
    const m = new Machine();
    m.loadRom(romImage);
    for (const ex of all) {
      const r = assemble(ex.code);
      assert.deepEqual(r.errors, [], ex.name);
      m.reset(r.bytes);
      let n = 0;
      while (m.step() && n < 200000) n++;
      assert.equal(m.halted, !ex.loop, ex.name);
    }
  }
  const m = new Machine();
  m.loadRom(buildRom(buildDefaultRom()));
  m.reset(assemble(EXAMPLES.find((e) => e.name.includes('факториал'))!.code).bytes);
  while (m.step());
  assert.equal(m.r[0], 120);
});
