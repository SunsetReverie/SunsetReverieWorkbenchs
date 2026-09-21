; 自定义安装脚本（electron-builder 约定：buildResources 目录下的 installer.nsh 会被自动 include）。
;
; 需求：无论用户在目录页选了哪个文件夹，实际安装路径都要落在
; 「所选文件夹 \Workbench」里 —— 否则选 D:\Soft 就把一堆文件散在 D:\Soft 根下。
;
; electron-builder 模板自带一次兜底（instFilesPre，开始安装前检查 INSTDIR
; 是否已包含应用名），但它发生在目录页之后，用户在目录页看不到结果。
; 这里用 .onVerifyInstDir 在目录每次变化时就把 Workbench 追加进去，
; 目录页立即反映最终路径；两处逻辑互相兼容（已含应用名时都不会再追加）。

Function .onVerifyInstDir
  Push $0
  ; 取 INSTDIR 末尾 8 个字符（"orkbench" 的长度），用去掉首字母的方式
  ; 同时兼容 Workbench / workbench 两种写法 —— 否则手动输入小写路径
  ; 会被追加成两层（workbench\Workbench）
  StrCpy $0 $INSTDIR "" -8
  StrCmp $0 "orkbench" done
  StrCmp $0 "Orkbench" done
    StrCpy $INSTDIR "$INSTDIR\Workbench"
done:
  Pop $0
FunctionEnd
