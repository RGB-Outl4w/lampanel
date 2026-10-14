// Example programs shipped with the app. `loop: true` marks programs that run until stopped (Esc).
export interface Example { name: string; code: string; loop?: boolean }

export const EXAMPLES: Example[] = [
  {
    name: 'Простейшая программа',
    code: `; Программа должна заканчиваться командой STOP
  nop        ; пустая команда
  stop
`,
  },
  {
    name: 'Регистры и порты: рисунок',
    code: `; Каждый порт управляет одним рядом лампочек.
; Единица в бите — лампочка горит.
  mov 0, R0
  out R0, P0
  out R0, P7
  mov 07E0, R0
  out R0, P1
  mov 0810, R0
  out R0, P2
  mov 1248, R0
  out R0, P3
  mov 1008, R0
  out R0, P4
  mov 13C8, R0
  out R0, P5
  mov 0C30, R0
  out R0, P6
  stop
`,
  },
  {
    name: 'Арифметика',
    code: `; Все числа записываются в шестнадцатеричной системе
  mov 123, R0   ; R0 := 123
  mul 10, R0    ; R0 := R0 * 10
  add 4, R0     ; R0 := R0 + 4
  mov 10, R1
  mov R0, R2
  div R1, R0    ; R0 := R0 div R1
  mul R0, R1    ; R1 := R1 * R0
  sub R1, R2    ; R2 := R2 - R1 (остаток)
  stop
`,
  },
  {
    name: 'Логические операции',
    code: `; Маски: AND сбрасывает биты, OR устанавливает, XOR меняет
  mov 5A5A, R0
  out R0, P0
  mov R0, R1
  and FF00, R1   ; оставить старший байт
  out R1, P1
  mov R0, R1
  or 000F, R1    ; установить 4 младших бита
  out R1, P2
  mov R0, R1
  xor FFFF, R1   ; инвертировать все биты
  out R1, P3
  not R1         ; и обратно
  out R1, P4
  stop
`,
  },
  {
    name: 'Сдвиги',
    code: `  mov 0F0F, R0
  out R0, P0
  shl 4, R0      ; логический сдвиг влево
  out R0, P1
  shr 8, R0      ; логический сдвиг вправо
  out R0, P2
  mov 8000, R1
  sar 3, R1      ; арифметический: знаковый бит размножается
  out R1, P3
  mov 8001, R2
  rol 1, R2      ; циклический сдвиг влево
  out R2, P4
  ror 2, R2      ; циклический сдвиг вправо
  out R2, P5
  stop
`,
  },
  {
    name: 'Бегущий огонь (бесконечный цикл)',
    loop: true,
    code: `; Остановить — клавиша Esc. Уменьшите скорость, чтобы увидеть движение.
  mov 8001, R0
again:
  out R0, P3
  out R0, P4
  ror 1, R0
  jmp again
`,
  },
  {
    name: 'Цикл: сумма 1 + 2 + … + 10',
    code: `  mov 0, R0     ; сумма
  mov A, R1     ; A = 10 — сколько слагаемых
next:
  add R1, R0
  sub 1, R1
  jnz next      ; пока R1 <> 0
  system 12     ; вывести R0 в десятичной системе
  stop
`,
  },
  {
    name: 'Обратный отсчёт',
    code: `  mov 10, R0    ; 10 = 16 в десятичной системе
next:
  system 12     ; вывести R0 (десятичная система)
  sub 1, R0
  jge next      ; пока результат >= 0
  stop
`,
  },
  {
    name: 'Подпрограмма и стек: факториал',
    code: `; Рекурсивное вычисление 5! = 120 (78 в шестнадцатеричной системе)
  mov 5, R0
  call fact
  system 12      ; вывести результат в десятичной системе
  stop
; fact: R0 := R0!
fact:
  cmp 1, R0      ; флаги по разности 1 - R0
  jge one        ; 1 - R0 >= 0, то есть R0 <= 1
  push R0
  sub 1, R0
  call fact      ; R0 := (R0 - 1)!
  pop R1
  mul R1, R0
  ret
one:
  mov 1, R0
  ret
`,
  },
  {
    name: 'Параметр через стек',
    code: `; Подпрограмма sqr берёт число из стека; RET 2 снимает его со стека
  mov 12, R0
  push R0
  call sqr
  stop
sqr:
  mov SP, R0     ; на вершине стека — адрес возврата
  add 2, R0      ; а под ним — параметр
  mov (R0), R0
  mul R0, R0
  ret 2
`,
  },
  {
    name: 'Картинка из памяти и прокрутка',
    code: `  mov @pic, R0
  system 5       ; вывести 8 слов, начиная с адреса R0
  mov 8, R2
roll:
  system 3       ; прокрутить вниз
  sub 1, R2
  jnz roll
  stop
pic:
  data 0000
  data 0180
  data 03C0
  data 07E0
  data 0FF0
  data 0180
  data 0180
  data 0000
`,
  },
  {
    name: 'Строки: заглавные буквы в строчные',
    code: `; Коды заглавных и строчных латинских букв отличаются битом 5 (маска 20)
  mov @text, R0
next:
  movb (R0), R1
  or 20, R1
  movb R1, (R0)+
  cmpb 0, (R0)   ; дошли до нулевого байта?
  jnz next
  stop
text:
  data "HELLO"
`,
  },
  {
    name: 'Массив: удвоение элементов',
    code: `  mov @arr, R0
next:
  mov (R0), R1
  mul 2, R1
  mov R1, (R0)+  ; записать и перейти к следующему слову
  cmp 0, (R0)    ; 0 — признак конца массива
  jnz next
  stop
arr:
  data 0101
  data 0202
  data 0303
  data 0
`,
  },
  {
    name: 'Самомодифицирующаяся программа',
    code: `; Код основной части «зашифрован» операцией XOR с маской 5555
  jmp decode
main:
  data 5485      ; mov 2A, R0  (после расшифровки)
  data 557F
  data C946      ; system 13
  data AAAA      ; stop
decode:
  mov @main, R0
  mov 4, R1
next:
  xor 5555, (R0)+
  sub 1, R1
  jnz next
  jmp main
`,
  },
];

/** Examples from the original program by K. Yu. Polyakov, kept in src/polyakov/examples with his permission. */
export const POLYAKOV_EXAMPLES: { file: string; name: string; loop?: boolean }[] = [
  { file: 'simplest.asm', name: 'Простейшая программа' },
  { file: 'reg-ports.asm', name: 'Регистры и порты' },
  { file: 'e97.asm', name: 'Надпись «E97»' },
  { file: 'ariphmetics.asm', name: 'Арифметика' },
  { file: 'mul-by-16-loop.asm', name: 'Умножение сложением в цикле' },
  { file: 'log-oper.asm', name: 'Логические операции' },
  { file: 'shifts.asm', name: 'Сдвиги' },
  { file: 'loop-ror.asm', name: 'Цикл с циклическим сдвигом' },
  { file: 'infinite-loop.asm', name: 'Бесконечный цикл', loop: true },
  { file: 'back-count.asm', name: 'Обратный отсчёт' },
  { file: 'stack.asm', name: 'Стек: обмен регистров' },
  { file: 'call-div-mod.asm', name: 'Подпрограмма: деление с остатком' },
  { file: 'call-proc-stack.asm', name: 'Параметр через стек' },
  { file: 'reg-reverse.asm', name: 'Перестановка битов в обратном порядке' },
  { file: 'invert-screen.asm', name: 'Инверсия экрана' },
  { file: 'call-system-logic.asm', name: 'ПЗУ: логические операции с панелью' },
  { file: 'call-system-shifts.asm', name: 'ПЗУ: сдвиги панели' },
  { file: 'loop-shift-screen.asm', name: 'Сдвиг картинки (Е.А. Ерёмин)' },
  { file: 'array-mul-2.asm', name: 'Массив: умножение на 2' },
  { file: 'array-to-low-reg.asm', name: 'Строка: строчные буквы' },
  { file: 'array-change-reg.asm', name: 'Строка: смена регистра букв' },
  { file: 'bit-font.asm', name: 'Свой шрифт: вывод цифр' },
  { file: 'self-modified.asm', name: 'Самомодифицирующаяся программа' },
];
