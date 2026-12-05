; KakurAI for Windows: installs Node, the page, the relay and the launcher for the current user
; (no administrator rights) into %LOCALAPPDATA%\Programs\KakurAI, with Start menu and desktop
; shortcuts and an uninstaller. app/build.sh passes VERSION, STAGE (the files) and OUTFILE.
Unicode true
!include "MUI2.nsh"

Name "KakurAI"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\KakurAI"
RequestExecutionLevel user
SetCompressor /SOLID lzma
!define MUI_ICON "${STAGE}\kakurai.ico"
!define MUI_UNICON "${STAGE}\kakurai.ico"

!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "German"

!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\KakurAI"

Section "KakurAI"
  SetOutPath "$INSTDIR"
  File /r "${STAGE}\node"
  File /r "${STAGE}\app"
  File "${STAGE}\kakurai.default.env"
  File "${STAGE}\kakurai.ico"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateDirectory "$SMPROGRAMS\KakurAI"
  CreateShortcut "$SMPROGRAMS\KakurAI\KakurAI.lnk" "$INSTDIR\node\node.exe" '"$INSTDIR\app\launcher.mjs"' "$INSTDIR\kakurai.ico"
  CreateShortcut "$SMPROGRAMS\KakurAI\Uninstall KakurAI.lnk" "$INSTDIR\Uninstall.exe"
  CreateShortcut "$DESKTOP\KakurAI.lnk" "$INSTDIR\node\node.exe" '"$INSTDIR\app\launcher.mjs"' "$INSTDIR\kakurai.ico"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "KakurAI"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\kakurai.ico"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
SectionEnd

Section "Uninstall"
  RMDir /r "$INSTDIR\node"
  RMDir /r "$INSTDIR\app"
  Delete "$INSTDIR\kakurai.default.env"
  Delete "$INSTDIR\kakurai.ico"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  RMDir /r "$SMPROGRAMS\KakurAI"
  Delete "$DESKTOP\KakurAI.lnk"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
SectionEnd
