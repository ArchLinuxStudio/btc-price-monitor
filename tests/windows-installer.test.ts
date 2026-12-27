import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("Windows builds select the SDK for the locked .NET Framework runtime even on newer hosts", () => {
  const { sdk } = JSON.parse(read("global.json"));
  assert.match(sdk.version, /^8\.0\./);
  assert.equal(sdk.rollForward, "latestFeature");
  assert.match(read(".github/workflows/build-desktop.yml"), /dotnet-version:\s*['"]?8\.0\.x/);
  const lock = JSON.parse(read("native/temperature-helper/packages.lock.json"));
  assert.ok(lock.dependencies[".NETFramework,Version=v4.7.2/win7-x64"]);
  assert.match(read("scripts/build-temperature-helper.ps1"), /restore \$project --locked-mode/);
});

test("Windows installers provision WebView2 for chart storage in both online and offline packages", () => {
  const standard = JSON.parse(read("src-tauri/tauri.windows.conf.json"));
  const offline = JSON.parse(read("src-tauri/windows/webview2-offline.json"));
  assert.deepEqual(standard.bundle.windows.webviewInstallMode, { type: "downloadBootstrapper", silent: true });
  assert.deepEqual(offline.bundle.windows.webviewInstallMode, { type: "offlineInstaller", silent: true });
  assert.equal(JSON.parse(read("package.json")).scripts["bundle:windows:offline"],
    "tauri bundle --bundles nsis --config src-tauri/windows/webview2-offline.json");
});

test("Windows packages request normal administrator consent and include the pinned driver", () => {
  const manifest = read("src-tauri/windows/app.manifest");
  assert.match(manifest, /level="requireAdministrator" uiAccess="false"/);
  assert.match(manifest, /Microsoft.Windows.Common-Controls/);
  const build = read("src-tauri/build.rs");
  assert.match(build, /windows_attributes/);
  assert.match(build, /PROFILE.*Ok\("release"\)/);
  const config = JSON.parse(read("src-tauri/tauri.windows.conf.json"));
  assert.equal(config.bundle.windows.nsis.installMode, "perMachine");
  assert.equal(config.bundle.windows.nsis.installerHooks, "windows/hooks.nsh");
  assert.match(config.build.beforeBuildCommand, /pawnio:prepare/);
  assert.equal(config.bundle.resources["../native/pawnio/NOTICE.txt"], "licenses/PawnIO-NOTICE.txt");
  const dependency = JSON.parse(read("native/pawnio/dependency.json"));
  assert.equal(dependency.version, "2.2.0");
  assert.equal(dependency.url, "https://github.com/namazso/PawnIO.Setup/releases/download/2.2.0/PawnIO_setup.exe");
  assert.match(dependency.sha256, /^[a-f0-9]{64}$/);
  const prepare = read("scripts/prepare-pawnio.ps1");
  assert.match(prepare, /Get-FileHash.*SHA256/);
  assert.match(prepare, /Get-AuthenticodeSignature/);
  assert.doesNotMatch(prepare, /Start-Process|ExecWait|&\s*\$installer/);
});

test("dependency hooks preserve install output, upgrade conditions and shared driver", () => {
  const hooks = read("src-tauri/windows/hooks.nsh");
  const install = hooks.split("!macro NSIS_HOOK_PREINSTALL")[1]!.split("!macroend")[0]!;
  assert.match(install, /VersionCompare.*2\.2\.0/);
  assert.match(install, /PawnIO_setup\.exe.*-install -silent/);
  assert.match(install, /== 3010[\s\S]*SetRebootFlag true/);
  assert.match(install, /!= 0[\s\S]*SetErrorLevel 1[\s\S]*Abort/);
  assert.match(install, /SetOutPath "\$INSTDIR"\s*$/);
  const uninstall = hooks.split("!macro NSIS_HOOK_PREUNINSTALL")[1]!;
  assert.doesNotMatch(uninstall, /PawnIO_setup\.exe|DeleteRegKey.*PawnIO/);
  const cleanup = read("native/pawnio/cleanup-tasks.ps1");
  assert.match(cleanup, /com\.cryptotop\.monitor\/autostart\/v1/);
  assert.match(cleanup, /OrdinalIgnoreCase\.Equals.*\$expected/);
  assert.match(cleanup, /Actions.Count -ne 1/);
  assert.doesNotMatch(cleanup, /DeleteFolder|Remove-Item|schtasks.*\/delete.*\*/i);
});

test("custom Windows installs deploy and remove the protected login runtime for the recorded owner", () => {
  const hooks = read("src-tauri/windows/hooks.nsh");
  const task = read("src-tauri/src/autostart/windows_task.rs");
  const install = hooks.split("!macro NSIS_HOOK_POSTINSTALL")[1]!.split("!macroend")[0]!;
  const uninstall = hooks.split("!macro NSIS_HOOK_PREUNINSTALL")[1]!;
  assert.ok(hooks.includes('!define CRYPTOTOP_STARTUP_DIR "$PROGRAMFILES64\\Crypto Top Startup"'));
  assert.match(install, /ReadRegStr \$CryptoTopStartupOwner HKLM .*"StartupOwner"[\s\S]*If\} \$CryptoTopStartupOwner != ""/);
  assert.match(install, /!= "\$PROGRAMFILES64\\"[\s\S]*!= "\$PROGRAMFILES32\\"/);
  assert.match(install, /SetOutPath "\$\{CRYPTOTOP_STARTUP_DIR\}"\s+File "\$\{MAINBINARYSRCPATH\}"/);
  assert.doesNotMatch(install, /CopyFiles|RegisterTaskDefinition|schtasks/i);
  assert.match(install, /WriteRegStr HKLM "\$\{UNINSTKEY\}" "StartupOwner" "\$INSTDIR\\\$\{MAINBINARYNAME\}\.exe"/);
  assert.ok(task.includes("Uninstall\\Crypto Top', 'StartupOwner'"));
  assert.ok(task.includes("Crypto Top Startup\\crypto-top-monitor.exe"));
  assert.match(task, /\$exe = Resolve-StartupExecutable \$exe \$owner/);
  assert.match(uninstall, /ReadRegStr \$CryptoTopStartupOwner HKLM .*"StartupOwner"/);
  assert.match(uninstall, /If\} \$CryptoTopStartupOwner == .*\s+StrCpy \$R0 "\$\{CRYPTOTOP_STARTUP_DIR\}"/);
  assert.match(uninstall, /-InstallPath "\$R0"/);
  assert.match(uninstall, /CheckIfAppIsRunning[\s\S]*ExecWait/);
  assert.match(uninstall, /NSIS_HOOK_POSTUNINSTALL[\s\S]*?\$\{If\} \$CryptoTopStartupOwner == .*\s+Delete /);
  assert.doesNotMatch(uninstall, /RMDir\s+\/r\b|Delete\s+.*\*/i);
  assert.equal(hooks.match(/!include "\$\{CRYPTOTOP_RUNTIME_LIST\}"/g)?.length, 2);
  assert.match(read("scripts/build-temperature-helper.ps1"), /!insertmacro CryptoTopRuntimeFile/);
});

test("uninstall removes only Crypto Top's private CLI copy from either runtime", () => {
  const hooks = read("src-tauri/windows/hooks.nsh").split("!macro NSIS_HOOK_POSTUNINSTALL")[1]!;
  const deletes = hooks.split(/\r?\n/).map(line => line.trim()).filter(line => /^Delete .*\\gh\.exe"/i.test(line));
  assert.deepEqual(deletes, [
    'Delete "${CRYPTOTOP_STARTUP_DIR}\\crypto-top-gh\\gh.exe"',
    'Delete "$INSTDIR\\crypto-top-gh\\gh.exe"',
  ]);
  assert.doesNotMatch(hooks, /\\GitHub CLI\\|\\GitHub CLI"|\\hosts\.yml|\\gh\\config/);
});
