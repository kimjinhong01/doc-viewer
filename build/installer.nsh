; 사진·압축·글 파일처럼 이미 쓰는 프로그램이 있는 형식은 기본 프로그램을 빼앗지 않고
; 오른쪽 단추 > "연결 프로그램" 목록에만 올린다. (문서 형식은 package.json 의 fileAssociations)

!define DV_CLASS "DocViewer.File"

!macro DvAdd EXT
  WriteRegNone SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "${DV_CLASS}"
!macroend

!macro DvRemove EXT
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "${DV_CLASS}"
!macroend

!macro DvEach DO
  !insertmacro ${DO} "epub"
  !insertmacro ${DO} "eml"
  !insertmacro ${DO} "msg"
  !insertmacro ${DO} "zip"
  !insertmacro ${DO} "7z"
  !insertmacro ${DO} "rar"
  !insertmacro ${DO} "tar"
  !insertmacro ${DO} "gz"
  !insertmacro ${DO} "tgz"
  !insertmacro ${DO} "xz"
  !insertmacro ${DO} "bz2"
  !insertmacro ${DO} "cbz"
  !insertmacro ${DO} "cbr"
  !insertmacro ${DO} "dxf"
  !insertmacro ${DO} "stl"
  !insertmacro ${DO} "obj"
  !insertmacro ${DO} "ply"
  !insertmacro ${DO} "glb"
  !insertmacro ${DO} "gltf"
  !insertmacro ${DO} "3mf"
  !insertmacro ${DO} "fbx"
  !insertmacro ${DO} "md"
  !insertmacro ${DO} "ipynb"
  !insertmacro ${DO} "txt"
  !insertmacro ${DO} "log"
  !insertmacro ${DO} "json"
  !insertmacro ${DO} "xml"
  !insertmacro ${DO} "yaml"
  !insertmacro ${DO} "yml"
  !insertmacro ${DO} "jpg"
  !insertmacro ${DO} "jpeg"
  !insertmacro ${DO} "png"
  !insertmacro ${DO} "gif"
  !insertmacro ${DO} "webp"
  !insertmacro ${DO} "bmp"
  !insertmacro ${DO} "heic"
  !insertmacro ${DO} "heif"
  !insertmacro ${DO} "avif"
  !insertmacro ${DO} "tif"
  !insertmacro ${DO} "tiff"
  !insertmacro ${DO} "psd"
  !insertmacro ${DO} "svg"
  !insertmacro ${DO} "wmf"
  !insertmacro ${DO} "emf"
  !insertmacro ${DO} "cr2"
  !insertmacro ${DO} "cr3"
  !insertmacro ${DO} "nef"
  !insertmacro ${DO} "arw"
  !insertmacro ${DO} "dng"
  !insertmacro ${DO} "raf"
  !insertmacro ${DO} "orf"
  !insertmacro ${DO} "rw2"
  !insertmacro ${DO} "pages"
  !insertmacro ${DO} "numbers"
  !insertmacro ${DO} "key"
!macroend

!macro customInstall
  WriteRegStr SHELL_CONTEXT "Software\Classes\${DV_CLASS}" "" "문서 뷰어로 보는 파일"
  WriteRegStr SHELL_CONTEXT "Software\Classes\${DV_CLASS}" "FriendlyTypeName" "문서 뷰어로 보는 파일"
  WriteRegStr SHELL_CONTEXT "Software\Classes\${DV_CLASS}\Application" "ApplicationName" "문서 뷰어"
  WriteRegStr SHELL_CONTEXT "Software\Classes\${DV_CLASS}\DefaultIcon" "" "$appExe,0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\${DV_CLASS}\shell\open\command" "" '"$appExe" "%1"'
  !insertmacro DvEach DvAdd
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend

!macro customUnInstall
  !insertmacro DvEach DvRemove
  DeleteRegKey SHELL_CONTEXT "Software\Classes\${DV_CLASS}"
!macroend
