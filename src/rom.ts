// Built-in ROM: the same routine numbers and calling conventions as the original
// lampanel.rom, written from scratch. A user .rom file (including the original one) can replace it.
import { assemble, type RomRoutine } from './asm.ts';
import { ROM_CODE, ROM_SIZE } from './cpu.ts';

// 4×6 digit glyphs; the leftmost column is bit 3
const GLYPHS: string[][] = [
  ['.##.', '#..#', '#..#', '#..#', '#..#', '.##.'],
  ['..#.', '.##.', '#.#.', '..#.', '..#.', '..#.'],
  ['.##.', '#..#', '...#', '..#.', '.#..', '####'],
  ['###.', '...#', '.##.', '...#', '...#', '###.'],
  ['#..#', '#..#', '####', '...#', '...#', '...#'],
  ['####', '#...', '###.', '...#', '...#', '###.'],
  ['.##.', '#...', '###.', '#..#', '#..#', '.##.'],
  ['####', '...#', '..#.', '.#..', '.#..', '.#..'],
  ['.##.', '#..#', '.##.', '#..#', '#..#', '.##.'],
  ['.##.', '#..#', '#..#', '.###', '...#', '.##.'],
  ['.##.', '#..#', '#..#', '####', '#..#', '#..#'],
  ['###.', '#..#', '###.', '#..#', '#..#', '###.'],
  ['.###', '#...', '#...', '#...', '#...', '.###'],
  ['###.', '#..#', '#..#', '#..#', '#..#', '###.'],
  ['####', '#...', '###.', '#...', '#...', '####'],
  ['####', '#...', '###.', '#...', '#...', '#...'],
];
const row = (s: string) => parseInt(s.replace(/#/g, '1').replace(/\./g, '0'), 2);
const font = GLYPHS.map((g, d) =>
  [0, 2, 4].map((i, k) => `  data ${((row(g[i + 1]) << 8) | row(g[i])).toString(16).toUpperCase().padStart(4, '0')}${k ? '' : ` ; ${d.toString(16).toUpperCase()}`}`).join('\n'),
).join('\n');

// port loop applying one instruction to every port (routines 6–9)
const eachPort = (title: string, input: string, body: string) => `
; ${title}
; ${input}
;-----------------------------------
  push R0
  push R2
  mov 0, R2        ; номер порта
next:
  in (R2), R0
  ${body}
  out R0, (R2)
  add 1, R2
  cmp 8, R2
  jnz next
  pop R2
  pop R0
  ret
`;

// every port shifted R1 times (routines A–E)
const shiftPorts = (title: string, op: string) => `
; ${title}
; Вход: R1 — величина сдвига
;-----------------------------------
  push R0
  push R2
  push R3
  mov 0, R2        ; номер порта
port:
  in (R2), R0
  mov R1, R3       ; счётчик сдвигов
bit:
  cmp 0, R3
  jz store
  ${op} 1, R0
  sub 1, R3
  jmp bit
store:
  out R0, (R2)
  add 1, R2
  cmp 8, R2
  jnz port
  pop R3
  pop R2
  pop R0
  ret
`;

export const ROM_SOURCE = `
; Очистка панели
; Гасит все лампочки
;-----------------------------------
  push R0
  mov 0, R0
  system 2
  pop R0
  ret

; Зажечь все лампочки
; Записывает FFFF во все порты
;-----------------------------------
  push R0
  mov FFFF, R0
  system 2
  pop R0
  ret

; Запись R0 во все порты
; Вход: R0 — значение
;-----------------------------------
  out R0, P0
  out R0, P1
  out R0, P2
  out R0, P3
  out R0, P4
  out R0, P5
  out R0, P6
  out R0, P7
  ret

; Прокрутка панели вниз
; Нижний ряд переходит наверх
;-----------------------------------
  push R0
  push R1
  push R2
  push R3
  in P7, R0        ; нижний ряд
  mov 6, R2        ; откуда
  mov 7, R3        ; куда
next:
  in (R2), R1
  out R1, (R3)
  sub 1, R3
  sub 1, R2
  jge next
  out R0, P0
  pop R3
  pop R2
  pop R1
  pop R0
  ret

; Прокрутка панели вверх
; Верхний ряд переходит вниз
;-----------------------------------
  push R0
  push R1
  push R2
  push R3
  in P0, R0        ; верхний ряд
  mov 1, R2        ; откуда
  mov 0, R3        ; куда
next:
  in (R2), R1
  out R1, (R3)
  add 1, R3
  add 1, R2
  cmp 8, R2
  jnz next
  out R0, P7
  pop R3
  pop R2
  pop R1
  pop R0
  ret

; Вывод картинки из памяти
; Вход: R0 — адрес 8 слов (ряды P0–P7)
;-----------------------------------
  push R0
  push R2
  mov 0, R2
next:
  out (R0)+, (R2)
  add 1, R2
  cmp 8, R2
  jnz next
  pop R2
  pop R0
  ret
${eachPort('Инверсия панели (NOT)', 'Меняет состояние всех лампочек', 'not R0')}
${eachPort('Операция AND со всеми портами', 'Вход: R1 — маска', 'and R1, R0')}
${eachPort('Операция OR со всеми портами', 'Вход: R1 — маска', 'or R1, R0')}
${eachPort('Операция XOR со всеми портами', 'Вход: R1 — маска', 'xor R1, R0')}
${shiftPorts('Логический сдвиг влево всех портов', 'shl')}
${shiftPorts('Логический сдвиг вправо всех портов', 'shr')}
${shiftPorts('Циклический сдвиг влево всех портов', 'rol')}
${shiftPorts('Циклический сдвиг вправо всех портов', 'ror')}
${shiftPorts('Арифметический сдвиг вправо всех портов', 'sar')}
; Деление с остатком
; Вход: R0 — делимое, R1 — делитель
; Выход: R0 — частное, R1 — остаток
;-----------------------------------
  push R2
  mov R0, R2
  div R1, R0       ; R0 — частное
  mul R0, R1       ; R1 — частное * делитель
  sub R1, R2
  mov R2, R1       ; R1 — остаток
  pop R2
  ret

; Вывод цифры на панель
; Вход: R0 — цифра (0..F), R1 — позиция (0..2, справа налево)
; Цифра 4×6 занимает ряды P1–P6
;-----------------------------------
  push R0
  push R1
  push R2
  push R3
  mul 6, R0        ; 6 байт на цифру
  mov @font, R3
  add R0, R3       ; R3 — адрес образа цифры
  mul 5, R1        ; R1 — номер младшего бита позиции
  mov 1F, R0
  call shift
  not R0
  mov R0, mask     ; маска для очистки позиции
  mov 1, R2        ; первый ряд — P1
row:
  movb (R3)+, R0
  and F, R0
  call shift
  push R1
  in (R2), R1
  and mask, R1
  or R0, R1
  out R1, (R2)
  pop R1
  add 1, R2
  cmp 7, R2
  jnz row
  pop R3
  pop R2
  pop R1
  pop R0
  ret
shift:             ; R0 := R0 shl R1
  push R1
again:
  cmp 0, R1
  jz done
  shl 1, R0
  sub 1, R1
  jmp again
done:
  pop R1
  ret
mask:
  data 0
font:
${font}

; Вывод числа на панель
; Вход: R0 — число, R1 — основание системы счисления (2..10)
; Выводятся три младшие цифры
;-----------------------------------
  push R0
  push R1
  push R2
  system 0
  mov 0, R2        ; позиция цифры
next:
  push R1
  system F         ; R0 — частное, R1 — цифра
  push R0
  mov R1, R0
  mov R2, R1
  system 10
  pop R0
  pop R1
  add 1, R2
  cmp 3, R2
  jz done
  cmp 0, R0
  jnz next
done:
  pop R2
  pop R1
  pop R0
  ret

; Вывод R0 в десятичной системе
;-----------------------------------
  push R1
  mov A, R1
  system 11
  pop R1
  ret

; Вывод R0 в шестнадцатеричной системе
;-----------------------------------
  push R1
  mov 10, R1
  system 11
  pop R1
  ret
`;

/** Splits ROM source into routines (comment block = header) and assembles each in place. */
export function buildDefaultRom(): RomRoutine[] {
  const chunks: { head: string[]; code: string[] }[] = [];
  for (const line of ROM_SOURCE.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    if (t.startsWith(';')) {
      const last = chunks.at(-1);
      if (!last || last.code.length) chunks.push({ head: [], code: [] });
      chunks.at(-1)!.head.push(t.slice(1).trim());
    } else chunks.at(-1)!.code.push(line);
  }
  let addr = ROM_CODE;
  return chunks.map(({ head, code }) => {
    const source = code.join('\n');
    const res = assemble(source, addr, ROM_SIZE, true);
    if (res.errors.length) throw new Error(`ПЗУ, «${head[0]}»: ${res.errors[0].message}`);
    const words = Array.from({ length: res.size >> 1 }, (_, i) => res.bytes[2 * i] | (res.bytes[2 * i + 1] << 8));
    const r: RomRoutine = { name: head[0], comment: head.slice(1).filter((h) => !/^-+$/.test(h)).join('\n'), addr, words, source };
    addr += res.size;
    return r;
  });
}
