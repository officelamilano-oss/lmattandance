!include "nsDialogs.nsh"
!include "LogicLib.nsh"

!ifndef BUILD_UNINSTALLER
  Var DesktopShortcutCheckbox
  Var CreateDesktopShortcut

  !macro customPageAfterChangeDir
    Page custom DesktopShortcutPageCreate DesktopShortcutPageLeave
  !macroend

  Function DesktopShortcutPageCreate
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}

    ${NSD_CreateLabel} 0 0 100% 20u "Would you like to add a shortcut to your desktop?"
    Pop $0
    ${NSD_CreateCheckbox} 0 24u 100% 12u "Create a desktop shortcut"
    Pop $DesktopShortcutCheckbox
    ${NSD_Check} $DesktopShortcutCheckbox
    nsDialogs::Show
  FunctionEnd

  Function DesktopShortcutPageLeave
    ${NSD_GetState} $DesktopShortcutCheckbox $0
    ${If} $0 == ${BST_CHECKED}
      StrCpy $CreateDesktopShortcut "true"
    ${Else}
      StrCpy $CreateDesktopShortcut "false"
    ${EndIf}
  FunctionEnd

  !macro customInstall
    ${If} $CreateDesktopShortcut == "true"
      CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
      ClearErrors
      WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
    ${Else}
      ${IfNot} ${Silent}
        Delete "$newDesktopLink"
      ${EndIf}
    ${EndIf}
    CreateShortCut "$SMPROGRAMS\La Milano Attendance\Repair La Milano Attendance.lnk" "$appExe" "--repair" "$appExe" 0 "" "" "Repair La Milano Attendance"
    ClearErrors
    WinShell::SetLnkAUMI "$SMPROGRAMS\La Milano Attendance\Repair La Milano Attendance.lnk" "${APP_ID}"
    System::Call 'shell32::SHChangeNotify(i, i, i, i) v (0x08000000, 0, 0, 0)'
  !macroend
!endif

!macro customUnInstall
  Delete "$SMPROGRAMS\La Milano Attendance\Repair La Milano Attendance.lnk"
  RMDir "$SMPROGRAMS\La Milano Attendance"
  ${ifNot} ${isUpdated}
    WinShell::UninstShortcut "$oldDesktopLink"
    Delete "$oldDesktopLink"
  ${endIf}
!macroend
