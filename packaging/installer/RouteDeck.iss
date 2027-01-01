; RouteDeck installer — Inno Setup 6.7+
; Build: iscc.exe /DAppVersion=0.4.0 /DSourceApp=<dist\app> /DOutputDir=<dist> RouteDeck.iss

#ifndef AppVersion
  #define AppVersion "0.4.11"
#endif
#ifndef FileVersion
  #define FileVersion "0.4.11.0"
#endif
#ifndef DisplayName
  #define DisplayName "RouteDeck"
#endif
#ifndef SourceApp
  #define SourceApp "..\..\dist\app"
#endif
#ifndef OutputDir
  #define OutputDir "..\..\dist"
#endif
#ifndef CompressionMode
  #define CompressionMode "lzma2/ultra64"
#endif

#define AppName "RouteDeck"
#define AppExe "RouteDeck.exe"
#define AppURL "https://github.com/blufuf/routedeck"
#define ReleasesURL "https://github.com/blufuf/routedeck/releases/latest"

[Setup]
AppId={{B4A80D5D-4E2F-4B2E-9C63-2E7E4A7A1C11}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#DisplayName} {#AppVersion}
AppPublisher=RouteDeck
AppPublisherURL={#AppURL}
AppSupportURL={#AppURL}/issues
AppUpdatesURL={#ReleasesURL}
DefaultDirName={localappdata}\Programs\RouteDeck
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableWelcomePage=no
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#OutputDir}
OutputBaseFilename=RouteDeck-Setup-{#AppVersion}
SetupIconFile=assets\RouteDeck.ico
WizardStyle=modern dark polar includetitlebar
WizardImageFile=assets\wizard-left.png
WizardImageBackColor=#0b1220
WizardSmallImageFile=assets\wizard-small.png
WizardSmallImageBackColor=#0b1220
WizardBackImageFile=assets\wizard-back.png
WizardBackColor=#0b1220
WizardBackImageOpacity=255
WizardImageOpacity=255
WizardSizePercent=120
Compression={#CompressionMode}
SolidCompression=yes
LZMAUseSeparateProcess=yes
CloseApplications=yes
RestartApplications=no
UninstallDisplayIcon={app}\{#AppExe}
VersionInfoVersion={#FileVersion}
VersionInfoProductVersion={#FileVersion}
VersionInfoDescription=RouteDeck — навигатор, музыка и экран в кабине для Euro Truck Simulator 2
VersionInfoCompany=RouteDeck
VersionInfoCopyright=RouteDeck

[Languages]
Name: "russian"; MessagesFile: "compiler:Languages\Russian.isl"

[Tasks]
Name: "desktopicon"; Description: "Создать ярлык на рабочем столе"; GroupDescription: "Ярлыки:"
Name: "firewall"; Description: "Доступ с телефона (подтвердите запрос Windows)"; GroupDescription: "Дополнительно:"

[Files]
Source: "{#SourceApp}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\RouteDeckBridge.ini"; DestDir: "{app}\native"; Flags: ignoreversion
Source: "..\AllowPhone.ps1"; DestDir: "{app}\packaging"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\{#DisplayName}"; Filename: "{app}\{#AppExe}"; IconFilename: "{app}\{#AppExe}"; Comment: "Навигатор, музыка и экран в кабине для Euro Truck Simulator 2"
Name: "{autodesktop}\{#DisplayName}"; Filename: "{app}\{#AppExe}"; IconFilename: "{app}\{#AppExe}"; Comment: "Навигатор, музыка и экран в кабине для Euro Truck Simulator 2"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\RouteDeck"; ValueType: string; ValueName: "InstallDir"; ValueData: "{app}"; Flags: uninsdeletevalue
Root: HKCU; Subkey: "Software\RouteDeck"; ValueType: string; ValueName: "GameDir"; ValueData: "{code:GetGameDir}"; Flags: uninsdeletevalue
Root: HKCU; Subkey: "Software\RouteDeck"; ValueType: string; ValueName: "Version"; ValueData: "{#AppVersion}"; Flags: uninsdeletevalue

[Run]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File ""{app}\packaging\AllowPhone.ps1"" -ExePath ""{app}\RouteDeck.exe"""; StatusMsg: "Настраиваю доступ с телефона…"; Flags: runhidden runasoriginaluser; Tasks: firewall
Filename: "{app}\{#AppExe}"; Description: "Запустить {#DisplayName}"; Flags: nowait postinstall skipifsilent

[Code]
var
  GamePage: TInputDirWizardPage;

function IsEts2Dir(const Dir: string): Boolean;
begin
  Result := (Dir <> '') and FileExists(AddBackslash(Dir) + 'bin\win_x64\eurotrucks2.exe');
end;

function CheckEts2(const Dir: string): string;
begin
  if IsEts2Dir(Dir) then
    Result := RemoveBackslashUnlessRoot(Dir)
  else
    Result := '';
end;

function FindInSteam(const SteamRoot: string): string;
var
  Lines: TArrayOfString;
  Line: string;
  I, P, Q: Integer;
begin
  Result := CheckEts2(AddBackslash(SteamRoot) + 'steamapps\common\Euro Truck Simulator 2');
  if Result <> '' then Exit;
  if not LoadStringsFromFile(AddBackslash(SteamRoot) + 'steamapps\libraryfolders.vdf', Lines) then Exit;
  for I := 0 to GetArrayLength(Lines) - 1 do
  begin
    P := Pos('"path"', Lines[I]);
    if P > 0 then
    begin
      Line := Copy(Lines[I], P + 6, MaxInt);
      Q := Pos('"', Line);
      if Q > 0 then Delete(Line, 1, Q);
      Q := Pos('"', Line);
      if Q > 0 then Line := Copy(Line, 1, Q - 1);
      StringChangeEx(Line, '\\', '\', True);
      Result := CheckEts2(AddBackslash(Line) + 'steamapps\common\Euro Truck Simulator 2');
      if Result <> '' then Exit;
    end;
  end;
end;

function FindEts2Dir(): string;
var
  I: Integer;
  SteamPath, Drive: string;
begin
  Result := CheckEts2('C:\Games\Euro Truck Simulator 2'); if Result <> '' then Exit;
  Result := CheckEts2('C:\Program Files (x86)\Steam\steamapps\common\Euro Truck Simulator 2'); if Result <> '' then Exit;
  Result := CheckEts2('C:\Program Files\Steam\steamapps\common\Euro Truck Simulator 2'); if Result <> '' then Exit;

  if RegQueryStringValue(HKCU, 'Software\Valve\Steam', 'SteamPath', SteamPath) then
  begin
    Result := FindInSteam(SteamPath);
    if Result <> '' then Exit;
  end;
  if RegQueryStringValue(HKLM, 'SOFTWARE\WOW6432Node\Valve\Steam', 'InstallPath', SteamPath) then
  begin
    Result := FindInSteam(SteamPath);
    if Result <> '' then Exit;
  end;
  if RegQueryStringValue(HKLM, 'SOFTWARE\Valve\Steam', 'InstallPath', SteamPath) then
  begin
    Result := FindInSteam(SteamPath);
    if Result <> '' then Exit;
  end;

  for I := Ord('D') to Ord('Z') do
  begin
    Drive := Chr(I) + ':\';
    Result := CheckEts2(Drive + 'Games\Euro Truck Simulator 2'); if Result <> '' then Exit;
    Result := CheckEts2(Drive + 'SteamLibrary\steamapps\common\Euro Truck Simulator 2'); if Result <> '' then Exit;
    Result := CheckEts2(Drive + 'Games\Steam\steamapps\common\Euro Truck Simulator 2'); if Result <> '' then Exit;
  end;
  Result := '';
end;

function GetGameDir(Param: String): string;
begin
  Result := Trim(GamePage.Values[0]);
end;

procedure InitializeWizard;
begin
  GamePage := CreateInputDirPage(
    wpSelectDir,
    'Расположение игры',
    'Где установлена Euro Truck Simulator 2?',
    'RouteDeck установит экран в кабине в папку игры. Если игры пока нет — просто оставьте поле пустым.',
    False,
    '');
  GamePage.Add('Папка игры:');
  GamePage.Values[0] := FindEts2Dir();
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  Dir: string;
begin
  Result := True;
  if CurPageID = GamePage.ID then
  begin
    Dir := Trim(GamePage.Values[0]);
    if (Dir <> '') and not IsEts2Dir(Dir) then
    begin
      MsgBox('В этой папке не найдена Euro Truck Simulator 2.' + #13#10 +
             'Проверьте путь или оставьте поле пустым, чтобы установить только навигатор.',
             mbError, MB_OK);
      Result := False;
      Exit;
    end;
    if Dir <> '' then
      GamePage.Values[0] := RemoveBackslashUnlessRoot(Dir);
  end;
end;

function UpdateReadyMemo(Space, NewLine, MemoUserInfoInfo, MemoDirInfo, MemoTypeInfo,
  MemoComponentsInfo, MemoGroupInfo, MemoTasksInfo: String): String;
var
  GameDir: string;
begin
  Result := '';
  if MemoDirInfo <> '' then
    Result := Result + MemoDirInfo + NewLine + NewLine;
  GameDir := Trim(GamePage.Values[0]);
  if GameDir <> '' then
    Result := Result + 'Экран в кабине: будет установлен' + NewLine + NewLine
  else
    Result := Result + 'Экран в кабине: устанавливать не нужно' + NewLine + NewLine;
  if MemoTasksInfo <> '' then
    Result := Result + MemoTasksInfo;
end;

procedure InstallBridge;
var
  GameDir, PluginDir, SrcDll, SrcIni, DstDll, DstIni, BackupDir, BackupFile: string;
begin
  GameDir := Trim(GamePage.Values[0]);
  if GameDir = '' then Exit;
  if not IsEts2Dir(GameDir) then
  begin
    MsgBox('Папка игры не найдена: ' + GameDir + #13#10 + 'Экран в кабине не установлен. Навигатор и музыка будут работать.', mbError, MB_OK);
    Exit;
  end;
  PluginDir := AddBackslash(GameDir) + 'bin\win_x64\plugins';
  ForceDirectories(PluginDir);

  { A legacy third-party GPS bridge uses the same hooks; keep a backup and remove it. }
  if FileExists(AddBackslash(PluginDir) + 'PrismTextureStreamerFB.dll') then
  begin
    BackupDir := ExpandConstant('{localappdata}\RouteDeck\backup\game-plugins');
    ForceDirectories(BackupDir);
    BackupFile := AddBackslash(BackupDir) + 'PrismTextureStreamerFB.' + GetDateTimeString('yyyymmdd-hhnnss', '-', ':') + '.dll.bak';
    FileCopy(AddBackslash(PluginDir) + 'PrismTextureStreamerFB.dll', BackupFile, False);
    DeleteFile(AddBackslash(PluginDir) + 'PrismTextureStreamerFB.dll');
  end;

  SrcDll := ExpandConstant('{app}\native\RouteDeckBridge.dll');
  DstDll := AddBackslash(PluginDir) + 'RouteDeckBridge.dll';
  if not FileCopy(SrcDll, DstDll, False) then
  begin
    MsgBox('Не удалось установить экран в кабине. Если Euro Truck Simulator 2 запущена — закройте её и запустите установщик ещё раз.' + #13#10 +
           'Навигатор и музыка уже установлены.', mbError, MB_OK);
    Exit;
  end;

  SrcIni := ExpandConstant('{app}\native\RouteDeckBridge.ini');
  DstIni := AddBackslash(PluginDir) + 'RouteDeckBridge.ini';
  if FileExists(SrcIni) and not FileExists(DstIni) then
    FileCopy(SrcIni, DstIni, False);
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then
    InstallBridge();
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  GameDir, PluginDir: string;
begin
  if CurUninstallStep = usUninstall then
  begin
    if RegQueryStringValue(HKCU, 'Software\RouteDeck', 'GameDir', GameDir) then
    begin
      GameDir := Trim(GameDir);
      if GameDir <> '' then
      begin
        PluginDir := AddBackslash(GameDir) + 'bin\win_x64\plugins';
        DeleteFile(AddBackslash(PluginDir) + 'RouteDeckBridge.dll');
        DeleteFile(AddBackslash(PluginDir) + 'RouteDeckBridge.ini');
      end;
    end;
  end;
end;
