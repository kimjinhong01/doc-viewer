; 파일 연결. 기본 프로그램을 빼앗지 않고 오른쪽 단추 > "연결 프로그램" 목록에만 올린다.
; 이름은 반드시 DocViewer. 으로 시작할 것 — Word.Document 처럼 오피스가 쓰는 이름을 쓰면
; 우리 앱을 지울 때 오피스의 연결 정보까지 지워진다.

!macro DvAdd CLASS EXT
  WriteRegNone SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "${CLASS}"
!macroend

!macro DvRemove CLASS EXT
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "${CLASS}"
!macroend

!macro DvClass CLASS LABEL
  WriteRegStr SHELL_CONTEXT "Software\Classes\${CLASS}" "" "${LABEL}"
  WriteRegStr SHELL_CONTEXT "Software\Classes\${CLASS}" "FriendlyTypeName" "${LABEL}"
  WriteRegStr SHELL_CONTEXT "Software\Classes\${CLASS}\Application" "ApplicationName" "문서 뷰어"
  WriteRegStr SHELL_CONTEXT "Software\Classes\${CLASS}\DefaultIcon" "" "$appExe,0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\${CLASS}\shell\open\command" "" '"$appExe" "%1"'
!macroend

!macro DvEach DO
  !insertmacro ${DO} "DocViewer.Hwp" "hwp"
  !insertmacro ${DO} "DocViewer.Hwp" "hwpx"
  !insertmacro ${DO} "DocViewer.Hwp" "hwt"
  !insertmacro ${DO} "DocViewer.Hwp" "hwtx"
  !insertmacro ${DO} "DocViewer.Hwp" "hml"
  !insertmacro ${DO} "DocViewer.Pdf" "pdf"
  !insertmacro ${DO} "DocViewer.Word" "docx"
  !insertmacro ${DO} "DocViewer.Word" "docm"
  !insertmacro ${DO} "DocViewer.Word" "doc"
  !insertmacro ${DO} "DocViewer.Word" "rtf"
  !insertmacro ${DO} "DocViewer.Word" "odt"
  !insertmacro ${DO} "DocViewer.Word" "dotx"
  !insertmacro ${DO} "DocViewer.Word" "dot"
  !insertmacro ${DO} "DocViewer.Excel" "xlsx"
  !insertmacro ${DO} "DocViewer.Excel" "xlsm"
  !insertmacro ${DO} "DocViewer.Excel" "xlsb"
  !insertmacro ${DO} "DocViewer.Excel" "xls"
  !insertmacro ${DO} "DocViewer.Excel" "ods"
  !insertmacro ${DO} "DocViewer.Excel" "csv"
  !insertmacro ${DO} "DocViewer.Excel" "xltx"
  !insertmacro ${DO} "DocViewer.Excel" "tsv"
  !insertmacro ${DO} "DocViewer.PowerPoint" "pptx"
  !insertmacro ${DO} "DocViewer.PowerPoint" "pptm"
  !insertmacro ${DO} "DocViewer.PowerPoint" "ppsx"
  !insertmacro ${DO} "DocViewer.PowerPoint" "ppt"
  !insertmacro ${DO} "DocViewer.PowerPoint" "pps"
  !insertmacro ${DO} "DocViewer.PowerPoint" "odp"
  !insertmacro ${DO} "DocViewer.PowerPoint" "potx"
  !insertmacro ${DO} "DocViewer.PowerPoint" "ppsm"
  !insertmacro ${DO} "DocViewer.File" "epub"
  !insertmacro ${DO} "DocViewer.File" "eml"
  !insertmacro ${DO} "DocViewer.File" "msg"
  !insertmacro ${DO} "DocViewer.File" "zip"
  !insertmacro ${DO} "DocViewer.File" "7z"
  !insertmacro ${DO} "DocViewer.File" "rar"
  !insertmacro ${DO} "DocViewer.File" "tar"
  !insertmacro ${DO} "DocViewer.File" "gz"
  !insertmacro ${DO} "DocViewer.File" "tgz"
  !insertmacro ${DO} "DocViewer.File" "xz"
  !insertmacro ${DO} "DocViewer.File" "bz2"
  !insertmacro ${DO} "DocViewer.File" "cbz"
  !insertmacro ${DO} "DocViewer.File" "cbr"
  !insertmacro ${DO} "DocViewer.File" "dxf"
  !insertmacro ${DO} "DocViewer.File" "stl"
  !insertmacro ${DO} "DocViewer.File" "obj"
  !insertmacro ${DO} "DocViewer.File" "ply"
  !insertmacro ${DO} "DocViewer.File" "glb"
  !insertmacro ${DO} "DocViewer.File" "gltf"
  !insertmacro ${DO} "DocViewer.File" "3mf"
  !insertmacro ${DO} "DocViewer.File" "fbx"
  !insertmacro ${DO} "DocViewer.File" "mht"
  !insertmacro ${DO} "DocViewer.File" "mhtml"
  !insertmacro ${DO} "DocViewer.File" "md"
  !insertmacro ${DO} "DocViewer.File" "ipynb"
  !insertmacro ${DO} "DocViewer.File" "txt"
  !insertmacro ${DO} "DocViewer.File" "log"
  !insertmacro ${DO} "DocViewer.File" "json"
  !insertmacro ${DO} "DocViewer.File" "xml"
  !insertmacro ${DO} "DocViewer.File" "yaml"
  !insertmacro ${DO} "DocViewer.File" "yml"
  !insertmacro ${DO} "DocViewer.File" "jpg"
  !insertmacro ${DO} "DocViewer.File" "jpeg"
  !insertmacro ${DO} "DocViewer.File" "png"
  !insertmacro ${DO} "DocViewer.File" "gif"
  !insertmacro ${DO} "DocViewer.File" "webp"
  !insertmacro ${DO} "DocViewer.File" "bmp"
  !insertmacro ${DO} "DocViewer.File" "heic"
  !insertmacro ${DO} "DocViewer.File" "heif"
  !insertmacro ${DO} "DocViewer.File" "avif"
  !insertmacro ${DO} "DocViewer.File" "tif"
  !insertmacro ${DO} "DocViewer.File" "tiff"
  !insertmacro ${DO} "DocViewer.File" "psd"
  !insertmacro ${DO} "DocViewer.File" "svg"
  !insertmacro ${DO} "DocViewer.File" "wmf"
  !insertmacro ${DO} "DocViewer.File" "emf"
  !insertmacro ${DO} "DocViewer.File" "cr2"
  !insertmacro ${DO} "DocViewer.File" "cr3"
  !insertmacro ${DO} "DocViewer.File" "nef"
  !insertmacro ${DO} "DocViewer.File" "arw"
  !insertmacro ${DO} "DocViewer.File" "dng"
  !insertmacro ${DO} "DocViewer.File" "raf"
  !insertmacro ${DO} "DocViewer.File" "orf"
  !insertmacro ${DO} "DocViewer.File" "rw2"
  !insertmacro ${DO} "DocViewer.File" "pages"
  !insertmacro ${DO} "DocViewer.File" "numbers"
  !insertmacro ${DO} "DocViewer.File" "key"
!macroend

!macro customInstall
  !insertmacro DvClass "DocViewer.Hwp" "한글 문서"
  !insertmacro DvClass "DocViewer.Pdf" "PDF 문서"
  !insertmacro DvClass "DocViewer.Word" "워드 문서"
  !insertmacro DvClass "DocViewer.Excel" "엑셀 문서"
  !insertmacro DvClass "DocViewer.PowerPoint" "파워포인트 문서"
  !insertmacro DvClass "DocViewer.File" "문서 뷰어로 보는 파일"
  !insertmacro DvEach DvAdd
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend

!macro customUnInstall
  !insertmacro DvEach DvRemove
  DeleteRegKey SHELL_CONTEXT "Software\Classes\DocViewer.Hwp"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\DocViewer.Pdf"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\DocViewer.Word"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\DocViewer.Excel"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\DocViewer.PowerPoint"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\DocViewer.File"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend
