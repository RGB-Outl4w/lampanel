%global _binary_payload w9.gzdio
%global _source_payload w9.gzdio
%global debug_package %{nil}

Name:           lampanel
Version:        %{?lampanel_version}%{!?lampanel_version:2.0.0}
Release:        2.mos12
Summary:        Educational computer model with a lamp panel
Summary(ru):    Учебная модель компьютера «ЛамПанель»
License:        PolyForm-Noncommercial-1.0.0
Group:          Education
Packager:       Local MOS12 compatibility build
URL:            https://github.com/RGB-Outl4w/lampanel
Source0:        %{name}-%{version}-mos12.tar.gz
BuildRequires:  gcc
BuildRequires:  gcc-c++
BuildRequires:  pkgconfig(gtk+-3.0)
BuildRequires:  pkgconfig(webkit2gtk-4.1)
BuildRequires:  pkgconfig(openssl)
BuildRequires:  binutils
BuildRequires:  python3
BuildRequires:  desktop-file-utils
Requires:       lib64webkit2gtk4.1_0 >= 1:2.44.1
Requires:       hicolor-icon-theme
Requires:       xdg-utils

%description
Native Tauri/GTK/WebKit build of Lampanel %{version} for MOS12 / ROSA 2021.1.
Recompiled on glibc 2.33. Includes native file dialogs, assembly editor,
debugger, original ROM and example programs from the upstream release.
The original copyright and license notices are included without changes.

%description -l ru
Нативная сборка ЛамПанели %{version} для MOS12 / ROSA 2021.1 с glibc 2.33.
Сохранены окно приложения, диалоги файлов, ассемблер, отладчик, ПЗУ и
примеры релиза. Авторские уведомления и лицензия сохранены без изменений.

%prep
%setup -q -n lampanel-%{version}

%build
# Use Rust >= 1.90 from PATH; ROSA 2021.1's stock Rust is too old.
export CARGO_BUILD_JOBS=2
export CARGO_PROFILE_RELEASE_DEBUG=0
export CARGO_PROFILE_RELEASE_LTO=false
export CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16
export CARGO_INCREMENTAL=0
cd src-tauri
cargo build --release --locked --features tauri/custom-protocol

%install
install -d %{buildroot}%{_bindir}
install -m 0755 "${CARGO_TARGET_DIR:-$PWD/src-tauri/target}/release/lampanel" %{buildroot}%{_bindir}/lampanel
install -d %{buildroot}%{_datadir}/applications
install -m 0644 packaging/Lampanel.desktop %{buildroot}%{_datadir}/applications/
install -d %{buildroot}%{_datadir}/icons/hicolor/128x128/apps
install -m 0644 src-tauri/icons/128x128.png %{buildroot}%{_datadir}/icons/hicolor/128x128/apps/lampanel.png
install -d %{buildroot}%{_datadir}/icons/hicolor/32x32/apps
install -m 0644 src-tauri/icons/32x32.png %{buildroot}%{_datadir}/icons/hicolor/32x32/apps/lampanel.png
install -d %{buildroot}%{_datadir}/doc/%{name}
install -m 0644 LICENSE.md README.md README-MOS12.md %{buildroot}%{_datadir}/doc/%{name}/

%check
python3 -c 'import re,subprocess,sys; s=subprocess.check_output(["readelf","--version-info",sys.argv[1]],text=True); v={tuple(map(int,x.split("."))) for x in re.findall(r"GLIBC_([0-9.]+)",s)}; print("Maximum GLIBC requirement:", max(v)); assert max(v) <= (2,33)' "${CARGO_TARGET_DIR:-$PWD/src-tauri/target}/release/lampanel"
desktop-file-validate packaging/Lampanel.desktop

%files
%{_bindir}/lampanel
%{_datadir}/applications/Lampanel.desktop
%{_datadir}/icons/hicolor/128x128/apps/lampanel.png
%{_datadir}/icons/hicolor/32x32/apps/lampanel.png
%doc %{_datadir}/doc/%{name}/

%changelog
* Wed Nov 11 2026 MOS12 compatibility build <noreply@localhost> - 2.0.0-2.mos12
- Recompile upstream v2.0.0 on ROSA 2021.1 with glibc 2.33.
- Generate actual ELF dependencies using ROSA's RPM tools.
- Preserve native Tauri shell and upstream license notices.
