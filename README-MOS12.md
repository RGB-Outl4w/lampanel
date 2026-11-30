# Building Lampanel RPMs for MOS12

Build on x86-64 ROSA 2021.1 with glibc 2.33. Use Node.js 22.18 or later, Rust 1.90 or later on PATH, Git, RPM build tools, and the development packages in `packaging/lampanel.spec`.

Run from a clean Git checkout with the packaging files committed:

```sh
bash packaging/build-mos12-rpm.sh
```

The script builds and tests the frontend at the checked-out revision, then includes the generated HTML in the RPM source archive. Cargo embeds the page using Tauri's custom protocol. RPM generates the ELF dependencies and rejects a build that requires a glibc symbol version above 2.33.

The packages are written to `dist/rpmbuild-mos12/RPMS` and `dist/rpmbuild-mos12/SRPMS`. Install the binary RPM using `sudo dnf install ./<filename>.rpm`. Start the application with `lampanel` or select «ЛамПанель» in the application menu.
