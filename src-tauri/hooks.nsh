; Dữ liệu nằm trong thư mục cài. Chỉ xoá khi người dùng tích "Xoá dữ liệu" lúc gỡ, không xoá khi cập nhật.
!macro NSIS_HOOK_PREUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    RMDir /r "$INSTDIR\data"
  ${EndIf}
!macroend
