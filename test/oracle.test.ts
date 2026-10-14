// Replays runs recorded from the original lampanel.exe (2024 build) and compares registers,
// flags, ports and RAM. Each run starts from the state the previous one left behind,
// because the original keeps R0–R3 and ports between runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assemble, buildRom, parseRom } from '../src/asm.ts';
import { Machine, CpuError, N } from '../src/cpu.ts';

interface Rec { src: string; r: string[]; sp: string; ps: string; p: string[]; ram: string; err: boolean }
const recs: Rec[] = JSON.parse(readFileSync(new URL('./oracle.json', import.meta.url), 'utf8'));

// Deliberate differences from the original (its bugs), see README
const DIFFERENT: [RegExp, string][] = [
  [/mul FFFF|FFFF,R1\|mul/, 'the original overflows its 32-bit integer on FFFF*FFFF'],
  [/\(R1\)\+,R2|,\(R1\)\+/, 'the original adds 3 to the register in IN/OUT (Rx)+'],
  [/^mov 5,R0$/, 'the original runs off the end of RAM through zeros'],
  [/^mov FFFF,R0\|system 11/, 'the original never sets N after POP (here at the end of ROM routine 11)'],
];

test('matches the original program run by run', () => {
  const m = new Machine();
  // the original ROM, as lampanel.exe had it when the runs were recorded
  m.loadRom(buildRom(parseRom(readFileSync(new URL('../src/polyakov/lampanel.rom', import.meta.url), 'utf8'))));
  let checked = 0;
  for (let i = 1; i < recs.length; i++) {
    const prev = recs[i - 1], rec = recs[i];
    if (rec.src.startsWith('#') || DIFFERENT.some(([re]) => re.test(rec.src))) continue;
    m.r.set(prev.r.map((x) => parseInt(x, 16)));
    m.ports.set(prev.p.map((x) => parseInt(x, 16)));
    const asm = assemble(rec.src.split('|').join('\n'));
    assert.deepEqual(asm.errors, [], rec.src);
    m.reset(asm.bytes);
    let err = false;
    try { for (let n = 0; m.step() && n < 100000; n++); } catch (e) { if (!(e instanceof CpuError)) throw e; err = true; }
    const msg = `#${i} ${rec.src}`;
    assert.equal(err, rec.err, msg);
    if (err) continue;
    assert.deepEqual([...m.r].map((x) => x.toString(16).toUpperCase().padStart(4, '0')), rec.r, msg);
    assert.equal(m.sp, parseInt(rec.sp, 16), msg);
    let ps = parseInt(rec.ps, 16);
    if (/(not|pop) R1\|stop$/.test(rec.src) && m.r[1] & 0x8000) ps |= N; // the original never sets N after NOT and POP
    assert.equal(m.ps, ps, msg);
    assert.deepEqual([...m.ports].map((x) => x.toString(16).toUpperCase().padStart(4, '0')), rec.p, msg);
    assert.equal(Buffer.from(m.ram.subarray(0, rec.ram.length / 2)).toString('hex'), rec.ram, msg);
    checked++;
  }
  assert.ok(checked > 500, `checked ${checked}`);
});
