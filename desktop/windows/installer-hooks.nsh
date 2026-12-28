; Only the MSI owns the current registration. A legacy NSIS installation
; may clean up its own pre-MSI command, never the MSI or another copy.
!macro NSIS_HOOK_POSTUNINSTALL
  ReadRegStr $0 HKCU "Software\Classes\OctaneBrowserURL\shell\open\command" ""
  StrCmp $0 '"$INSTDIR\Octane Browser.exe" "%1"' 0 +4
  DeleteRegKey HKCU "Software\Clients\StartMenuInternet\Octane Browser"
  DeleteRegKey HKCU "Software\Classes\OctaneBrowserURL"
  DeleteRegValue HKCU "Software\RegisteredApplications" "Octane Browser"
!macroend
