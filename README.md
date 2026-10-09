<div align="center">

<img src="src-tauri/icons/128x128.png" width="96" alt="">

# ЛамПанель 2

**An educational computer that drives a panel of lamps: write assembly, run it step by step, and watch the bits light up.**

A modern, cross-platform remake of K. Polyakov's classic Russian school program [«ЛамПанель»](https://kpolyakov.spb.ru/prog/lamp.htm).
It is compatible with the original's machine codes, so existing programs and ROM files still work.

[![CI](https://github.com/RGB-Outl4w/lampanel/actions/workflows/ci.yml/badge.svg)](https://github.com/RGB-Outl4w/lampanel/actions/workflows/ci.yml)
![Platforms](https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Web-4d8bf5)
![Tauri](https://img.shields.io/badge/desktop-Tauri%202-24c8db)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)

<img src="docs/screenshot.png" alt="ЛамПанель 2: lamp panel, registers, program editor, debugger and memory view" width="900">

</div>

---

## Contents

- [What it is](#what-it-is)
- [Features](#features)
- [Getting started](#getting-started)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [A first program](#a-first-program)
- [Development](#development)
- [Project layout](#project-layout)
- [Compatibility with the original](#compatibility-with-the-original)
- [Credits and license](#credits-and-license)

## What it is

«ЛамПанель» is a model computer used in Russian school informatics lessons. It has:

- a processor with 4 general registers (R0–R3), a program counter (PC), a stack pointer
  (SP) and flags (N Z C O)
- 256 bytes of RAM and a ROM of system routines
- an output device: a panel of **8 rows × 16 lamps**, where every row is a 16-bit port

Students write programs in a PDP-11-style assembly language, translate them to machine
codes, and run them all at once or one instruction at a time. They watch the registers,
the memory and the lamps change.

The original is a Windows-only Delphi program. Version 2 runs everywhere: as a desktop app
on Windows, macOS and Linux, or as a single HTML file in any browser.

## Features

- 🧠 **The same machine.** Same instruction set, encodings, flag behaviour and ROM
  routines, checked against the original program (see [compatibility](#compatibility-with-the-original)).
- ▶️ **Debugging.**
  - Run, step over, step into, undo a step, run to the cursor.
  - Adjustable speed; ROM routines run at full speed.
- 📝 **Editor.**
  - Syntax highlighting; every translation error is marked at once.
  - The line being executed is highlighted in the source and in the debugger.
- 💡 **Lamp panel.**
  - Click a lamp to toggle its bit.
  - <kbd>F10</kbd> opens a full-screen panel for a classroom projector.
- 🔎 **Registers and memory.**
  - Registers in binary, hex, unsigned and signed form; click a value or a flag to edit it.
  - The memory view highlights changed bytes, the PC and the stack top.
- 📦 **ROM viewer.**
  - Browse the system routines with their machine codes.
  - Load any `.rom` file, including the original `lampanel.rom`.
  - Save your own routine in ROM format.
- 💾 **Files.**
  - Opens the original's `.asm` files (Windows-1251) and UTF-8 files.
  - Saves in Windows-1251, so the old program can still read them.
  - Your work is autosaved.
- 🌗 **Themes and layout.** Light and dark themes; the layout adapts to phones and tablets.
- 📚 **Built in.** 14 examples and a reference (<kbd>F1</kbd>), all in Russian.

## Getting started

### Download

Installers come from the [Releases](https://github.com/RGB-Outl4w/lampanel/releases) page.

| System | File | How to start |
|--------|------|--------------|
| **Windows 10/11** | `Lampanel_x.y.z_x64-setup.exe` or `.msi` | Run the installer, then start **Lampanel** from the Start menu. |
| **macOS 11+** | `Lampanel_x.y.z_universal.dmg` | Drag **Lampanel** into Applications. On first launch see the note below. |
| **Linux, any distro** | `Lampanel_x.y.z_amd64.AppImage` | `chmod +x Lampanel_*.AppImage && ./Lampanel_*.AppImage` |
| **Debian / Ubuntu** | `Lampanel_x.y.z_amd64.deb` | `sudo apt install ./Lampanel_*.deb` |
| **Fedora** | `Lampanel-x.y.z-1.x86_64.rpm` | `sudo dnf install ./Lampanel-*.rpm` |
| **Any browser** | `lampanel.html` | Double-click it. Nothing to install, works offline, fits on a USB stick. |

> [!NOTE]
> The macOS build is not signed, so macOS blocks it the first time. Open
> **System Settings → Privacy & Security** and click **Open Anyway**, or run
> `xattr -dr com.apple.quarantine /Applications/Lampanel.app` once.

> [!TIP]
> On Windows the app uses WebView2. Windows 10 and 11 already include it, and the
> installer adds it if it is missing.

### Make a release

Push a version tag. [`release.yml`](.github/workflows/release.yml) builds installers for
all three systems on GitHub Actions. It creates a **draft** release with the installers
and `lampanel.html`; review the draft and publish it.

```bash
git tag v2.0.0
```

```bash
git push origin v2.0.0
```

## Keyboard shortcuts

The keys are the same as in the original program.

| Key | Action |
|-----|--------|
| <kbd>F9</kbd> | Run (or continue) |
| <kbd>Ctrl</kbd>+<kbd>F9</kbd> | Translate only |
| <kbd>F8</kbd> | Step; a subroutine call runs as one step |
| <kbd>F7</kbd> | Step into a subroutine |
| <kbd>Ctrl</kbd>+<kbd>F8</kbd> | Undo the last step |
| <kbd>F4</kbd> | Run to the line with the cursor |
| <kbd>Esc</kbd> | Stop |
| <kbd>F10</kbd> | Big panel for a projector |
| <kbd>F1</kbd> | Reference |
| <kbd>Ctrl</kbd>+<kbd>0</kbd> … <kbd>6</kbd> | Edit R0–R3, PC, SP, PS |
| <kbd>Ctrl</kbd>+<kbd>O</kbd> / <kbd>Ctrl</kbd>+<kbd>S</kbd> | Open / save (<kbd>Shift</kbd> for "save as") |
| <kbd>Ctrl</kbd>+<kbd>N</kbd> | New program; in a browser use <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>N</kbd> |

## A first program

All numbers are hexadecimal. Each port controls one row of lamps; a `1` bit lights a lamp.

```asm
; print a number, then underline it
  mov 2A, R0
  system 12         ; ROM routine 12: show R0 in decimal (42)
  mov FFFF, R0
  out R0, P7        ; bottom row: all lamps on
  stop
```

Press <kbd>F9</kbd> to run it, or <kbd>F8</kbd> repeatedly to step through.

<details>
<summary><b>Instruction set at a glance</b></summary>

| Group | Instructions |
|-------|--------------|
| Data | `MOV`, `MOVB`, `SWAPB`, `PUSH`, `POP`, `MOV SP,Rx`, `MOV Rx,SP` |
| Arithmetic | `ADD`, `SUB`, `MUL`, `DIV`, `CMP`, `CMPB` |
| Logic | `AND`, `OR`, `XOR`, `NOT` |
| Shifts | `SHL`, `SHR`, `SAR`, `ROL`, `ROR`, `RCL`, `RCR`, plus the byte forms (`SHLB` …) |
| Jumps | `JMP`, `JZ`, `JNZ`, `JL`, `JGE`, `JG`, `JLE` |
| Subroutines | `CALL`, `RET`, `RET n`, `SYSTEM n` |
| Ports | `IN Pn, x`, `OUT x, Pn`, or the port number taken from a register: `OUT R0, (R2)` |
| Other | `NOP`, `STOP`, `DATA 1234`, `DATA "text"` |

Operands can be `R1`, `12` (a number), `(R1)`, `(R1)+`, `label` (the memory cell at that
label) or `@label` (the label's address). The full reference is inside the app
(<kbd>F1</kbd>).

</details>

## Development

**Requirements:**
- Node.js ≥ 22.18
- For the desktop app: Rust (from [rustup.rs](https://rustup.rs)) and your OS's build tools:
  - **Windows:** Visual Studio Build Tools with *Desktop development with C++*
  - **macOS:** `xcode-select --install`
  - **Debian/Ubuntu:** the command below

```bash
sudo apt install build-essential curl wget file libssl-dev libxdo-dev libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev
```

| Task | Command |
|------|---------|
| Install dependencies | `npm install` |
| Web app with live reload | `npm run dev` |
| Desktop app with live reload | `npm run tauri dev` |
| Tests | `npm test` |
| Build `dist/lampanel.html` | `npm run build` |
| Build installers for this OS | `npm run tauri build` |

Installers land in `src-tauri/target/release/bundle/`.

The stack is TypeScript with no UI framework, built by Vite into one HTML file
(`vite-plugin-singlefile`). Tauri 2 provides the desktop shell. In the desktop app, file
open/save and the "save changes?" questions use native dialogs (`src-tauri/src/lib.rs`).
Tests use Node's built-in test runner.

## Project layout

```text
src/
  cpu.ts          processor, memory, ports, step undo
  asm.ts          assembler, disassembler, .rom format, Windows-1251 helpers
  rom.ts          built-in ROM, written from scratch in the app's own assembly
  examples.ts     example programs
  main.ts         user interface
  style.css
index.html        page layout and the built-in reference
src-tauri/        desktop wrapper: window config, icons, native dialogs
test/             compatibility tests and recorded data from the original
.github/workflows ci.yml (tests + build), release.yml (installers for all OSes)
```

## Compatibility with the original

The instruction encoding and behaviour were reverse-engineered from the original's ROM
file and by driving `lampanel.exe` (2024 build) from a script. The tests in `test/` check
this implementation against that recorded data.

- **Machine codes are byte-identical.** All 23 example programs that ship with the
  original translate to the same memory image. Like the original, normal translation uses
  absolute addresses (`xC0D` jumps, `9D0D` calls, operand mode E). "Save as ROM" produces
  relocatable code (`xD0D`, `9D1D`, modes C/F).
- **Execution matches.** 573 runs were recorded from the original: registers, flags, SP,
  ports and RAM after each run. 546 replay identically in full. Runtime errors happen in
  the same places. The rest are the fixes listed below.
- **ROM files load.** The original `lampanel.rom` runs and draws exactly the same panel
  images.

<details>
<summary><b>Behaviour kept from the original</b> (the old manual doesn't fully describe it)</summary>

- `CMP a,b` and `CMPB` set the flags from `a − b`.
- `MUL` and `DIV` are unsigned. After `MUL`, C = O = "the result did not fit in 16 bits".
- Shifts change only C. N, Z and O keep their old values.
- Jumps look only at N and Z (`JL` means "result < 0").
- `MOVB` into a register sign-extends the byte.
- `MOV`, `IN`, `OUT`, `POP` and the logic instructions clear C and O.
- R0–R3 and the ports keep their values between runs. PC, SP and PS are reset.
- Reading a missing memory cell gives 0. Only ROM code may write into the ROM.
- Undefined machine codes act as `NOP`.
- ROM routines run at full speed whatever the speed slider says.
- These are rejected, as in the original: a number as the `OUT` source, label-to-label
  operations, and `@label` anywhere except `MOV`.

</details>

<details>
<summary><b>Bugs of the original that are fixed</b></summary>

| Original | Here |
|----------|------|
| `NOT` never sets N | N is set from the result |
| `MUL` with large operands (`FFFF*FFFF`) stops with an integer-overflow error | Computed normally |
| `IN`/`OUT` with port `(Rx)+` add 3 to Rx | Add 1 |
| `data ""` crashes the program | Translation error |
| `call <number>` is encoded with a wrong offset | Absolute call to that address |
| `;` inside a string starts a comment | Allowed in strings |
| A program without `STOP` runs through empty memory into the ROM table | Stops with an error at the end of RAM |

</details>

**Built-in ROM.** This app ships its own ROM, written from scratch. It has the same 20
routines (`SYSTEM 0`…`13`), the same register conventions and the same panel layout; only
the digit font differs slightly. To use the original routines, open **ПЗУ → Загрузить ПЗУ
из файла…** and pick `lampanel.rom`; the app remembers it.

## Credits and license

«ЛамПанель» was created by **Konstantin Yu. Polyakov**
([kpolyakov.spb.ru](https://kpolyakov.spb.ru/prog/lamp.htm)), building on E. A. Eremin's
"E97" model. The name, the concept and the instruction set are his work.

This repository is a clean reimplementation: it contains none of the original program's
code, ROM, examples or documentation. The original is free for non-commercial use, but
redistributing it or modified copies requires the author's written permission. **Contact
the author (kpolyakov@mail.ru) before you distribute this remake publicly.**

The original program is not part of the repository. The tests compare against it
only if you place a copy in `original/`, which is git-ignored.

No license has been chosen for this code yet.
