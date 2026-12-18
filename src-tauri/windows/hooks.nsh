!include "WordFunc.nsh"
!insertmacro VersionCompare
!define CRYPTOTOP_HOOK_DIR "${__FILEDIR__}"
!define CRYPTOTOP_STARTUP_DIR "$PROGRAMFILES64\Crypto Top Startup"
!define CRYPTOTOP_RUNTIME_LIST "${CRYPTOTOP_HOOK_DIR}\..\..\native\temperature-helper\obj\startup-files.nsh"

Var CryptoTopLegacyDir
Var CryptoTopLegacyBinary
Var CryptoTopStartupOwner

; The build emits one list for installation and exact, non-recursive removal.
!macro CryptoTopRuntimeFile filename
  !ifdef CRYPTOTOP_REMOVING_RUNTIME
    Delete "${CRYPTOTOP_STARTUP_DIR}\temperature-helper\${filename}"
  !else
    File "${CRYPTOTOP_HOOK_DIR}\..\resources\temperature-helper\${filename}"
  !endif
!macroend

!macro NSIS_HOOK_PREINSTALL
  ; Keep current-user preview data/binaries intact. Never execute HKCU commands
  ; from this elevated installer; only inspect them for shortcut migration.
  ReadRegStr $CryptoTopLegacyDir HKCU "${MANUPRODUCTKEY}" ""
  ReadRegStr $CryptoTopLegacyBinary HKCU "${UNINSTKEY}" "MainBinaryName"
  ${If} $CryptoTopLegacyBinary == ""
    StrCpy $CryptoTopLegacyBinary "${MAINBINARYNAME}.exe"
  ${EndIf}

  SetRegView 64
  ReadRegStr $R0 HKLM "SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\PawnIO" "DisplayVersion"
  StrCpy $R1 2
  ${If} $R0 != ""
    ${VersionCompare} "$R0" "2.2.0" $R1
  ${EndIf}
  ${If} $R1 == 2
    DetailPrint "Installing bundled PawnIO temperature driver..."
    InitPluginsDir
    SetOutPath "$PLUGINSDIR"
    File /oname=PawnIO_setup.exe "${CRYPTOTOP_HOOK_DIR}\..\resources\pawnio\PawnIO_setup.exe"
    ClearErrors
    ExecWait '"$PLUGINSDIR\PawnIO_setup.exe" -install -silent' $R2
    ${If} ${Errors}
      StrCpy $R2 -1
    ${EndIf}
    ${If} $R2 == 3010
      SetRebootFlag true
      DetailPrint "PawnIO installed; restart Windows to finish driver setup."
    ${ElseIf} $R2 != 0
      MessageBox MB_OK|MB_ICONSTOP "PawnIO driver installation failed (code $R2). Please restart Windows and run this installer again." /SD IDOK
      SetErrorLevel 1
      Abort
    ${EndIf}
  ${Else}
    DetailPrint "PawnIO $R0 is already installed; keeping the existing driver."
  ${EndIf}
  ; Tauri's following File instructions rely on this output directory.
  SetOutPath "$INSTDIR"
!macroend

!macro CryptoTopRetargetLegacyShortcut shortcut
  !insertmacro IsShortcutTarget "${shortcut}" "$CryptoTopLegacyDir\$CryptoTopLegacyBinary"
  Pop $0
  ${If} $0 == 1
    !insertmacro SetShortcutTarget "${shortcut}" "$INSTDIR\${MAINBINARYNAME}.exe"
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; A highest-level task must never run from a writable custom directory.
  ; Extract the same binaries from this bundle, never copy from $INSTDIR.
  SetRegView 64
  ; An in-place reinstall can change directories without running the old
  ; uninstaller. Keep any existing login copy current and owned by this install.
  ReadRegStr $CryptoTopStartupOwner HKLM "${UNINSTKEY}" "StartupOwner"
  StrLen $R0 "$PROGRAMFILES64\"
  StrCpy $R1 "$INSTDIR\" $R0
  StrLen $R0 "$PROGRAMFILES32\"
  StrCpy $R2 "$INSTDIR\" $R0
  ${If} $R1 != "$PROGRAMFILES64\"
  ${AndIf} $R2 != "$PROGRAMFILES32\"
    StrCpy $CryptoTopStartupOwner "$INSTDIR\${MAINBINARYNAME}.exe"
  ${EndIf}
  ${If} $CryptoTopStartupOwner != ""
  ${AndIf} $INSTDIR != "${CRYPTOTOP_STARTUP_DIR}"
    ClearErrors
    SetOutPath "${CRYPTOTOP_STARTUP_DIR}"
    File "${MAINBINARYSRCPATH}"
    SetOutPath "${CRYPTOTOP_STARTUP_DIR}\temperature-helper"
    !include "${CRYPTOTOP_RUNTIME_LIST}"
    SetOutPath "$INSTDIR"
    WriteRegStr HKLM "${UNINSTKEY}" "StartupOwner" "$INSTDIR\${MAINBINARYNAME}.exe"
    ${If} ${Errors}
      DeleteRegValue HKLM "${UNINSTKEY}" "StartupOwner"
      MessageBox MB_OK|MB_ICONSTOP "Could not install the protected Crypto Top startup files." /SD IDOK
      SetErrorLevel 1
      Abort
    ${EndIf}
  ${Else}
    DeleteRegValue HKLM "${UNINSTKEY}" "StartupOwner"
  ${EndIf}
  ClearErrors
  ${If} $CryptoTopLegacyDir != ""
  ${AndIf} $CryptoTopLegacyDir != $INSTDIR
    SetShellVarContext current
    !insertmacro CryptoTopRetargetLegacyShortcut "$DESKTOP\${PRODUCTNAME}.lnk"
    !insertmacro CryptoTopRetargetLegacyShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    !if "${STARTMENUFOLDER}" != ""
      !insertmacro CryptoTopRetargetLegacyShortcut "$SMPROGRAMS\${STARTMENUFOLDER}\${PRODUCTNAME}.lnk"
    !endif
    SetShellVarContext all
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  SetRegView 64
  ReadRegStr $CryptoTopStartupOwner HKLM "${UNINSTKEY}" "StartupOwner"
  ; Preserve opt-in through updater replacement; explicit uninstall removes
  ; only our marked tasks whose sole action points to this installation.
  ${If} $UpdateMode != 1
    ; Tauri's own check is later. A cancellation must precede task removal.
    !insertmacro CheckIfAppIsRunning "${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
    InitPluginsDir
    SetOutPath "$PLUGINSDIR"
    File /oname=cleanup-cryptotop-tasks.ps1 "${CRYPTOTOP_HOOK_DIR}\..\..\native\pawnio\cleanup-tasks.ps1"
    StrCpy $R0 "$INSTDIR"
    ${If} $CryptoTopStartupOwner == "$INSTDIR\${MAINBINARYNAME}.exe"
      StrCpy $R0 "${CRYPTOTOP_STARTUP_DIR}"
    ${EndIf}
    ClearErrors
    ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\cleanup-cryptotop-tasks.ps1" -InstallPath "$R0"' $R2
    ${If} ${Errors}
      StrCpy $R2 -1
    ${EndIf}
    ${If} $R2 != 0
      MessageBox MB_OK|MB_ICONSTOP "Unable to remove Crypto Top startup tasks (code $R2). Uninstall stopped; please retry." /SD IDOK
      SetErrorLevel 1
      Abort
    ${EndIf}
  ${EndIf}
  ; PawnIO is shared with other software and is intentionally not uninstalled.
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Tauri has now closed the app and removed the uninstall registry entry.
  ${If} $CryptoTopStartupOwner == "$INSTDIR\${MAINBINARYNAME}.exe"
    Delete "${CRYPTOTOP_STARTUP_DIR}\crypto-top-gh\gh.exe"
    RMDir "${CRYPTOTOP_STARTUP_DIR}\crypto-top-gh"
    Delete "${CRYPTOTOP_STARTUP_DIR}\${MAINBINARYNAME}.exe"
    !define CRYPTOTOP_REMOVING_RUNTIME
    !include "${CRYPTOTOP_RUNTIME_LIST}"
    !undef CRYPTOTOP_REMOVING_RUNTIME
    RMDir "${CRYPTOTOP_STARTUP_DIR}\temperature-helper"
    RMDir "${CRYPTOTOP_STARTUP_DIR}"
  ${Else}
    Delete "$INSTDIR\crypto-top-gh\gh.exe"
    RMDir "$INSTDIR\crypto-top-gh"
    RMDir "$INSTDIR"
  ${EndIf}
!macroend
