# Read by electron-builder when it makes the installer (package.json, nsis.include).
#
# Without a folder in the registry its script asks Windows for one and then reads
# 1024 letters from an answer that is only as long as the path. On some computers
# that runs off the end of the memory and the installer dies before it shows
# anything (System.dll, 0xc0000005, seen on Windows 11). With the folder written
# down beforehand it never gets there. It is the same folder it would have used,
# and an installation that exists already is left alone.
!macro preInit
  !ifndef BUILD_UNINSTALLER
    SetRegView 64
    Push $0
    ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${If} $0 == ""
      ReadRegStr $0 HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
      ${If} $0 == ""
        WriteRegStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "$LocalAppData\Programs\${APP_FILENAME}"
      ${EndIf}
    ${EndIf}
    Pop $0
  !endif
!macroend
