; Octane Browser registers itself as a browser per user when asked to become the
; default (desktop/src/default_browser/windows.rs). Only remove Octane Browser's own
; registration; a Zephium installation may coexist with this fork.
!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegKey HKCU "Software\Clients\StartMenuInternet\Octane Browser"
  DeleteRegKey HKCU "Software\Classes\OctaneBrowserURL"
  DeleteRegValue HKCU "Software\RegisteredApplications" "Octane Browser"
!macroend
