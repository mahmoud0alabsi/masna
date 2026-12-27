; The Windows installer (Inno Setup). Made by exe.ts, which gives Version and App (the built app's folder).
; It installs for one person, in their own folder, so it never asks for an administrator.

#define Id "io.github.mahmoud0alabsi.masna"
#define Site "https://mahmoud0alabsi.github.io/masna"

[Setup]
; How Windows knows an installed Masna. Never change it: an update would become a second program.
AppId={#Id}
AppName=Masna
AppVersion={#Version}
AppVerName=Masna {#Version}
AppPublisher=Mahmoud Alabsi
AppPublisherURL={#Site}
AppSupportURL=https://github.com/mahmoud0alabsi/masna/issues
VersionInfoVersion={#Version}
PrivilegesRequired=lowest
DefaultDirName={localappdata}\Programs\Masna
DisableProgramGroupPage=yes
DisableDirPage=auto
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
WizardStyle=modern
SetupIconFile=..\assets\icon.ico
UninstallDisplayIcon={app}\Masna.exe
UninstallDisplayName=Masna
Compression=lzma2/max
SolidCompression=yes
; The code below closes a running Masna the gentle way; Windows' own way would cut its engine off.
CloseApplications=no

[Tasks]
Name: desktopicon; Description: "Put Masna on the desktop"; Flags: unchecked

[InstallDelete]
; What an older version had and this one has not.
Type: filesandordirs; Name: "{app}\resources"
Type: filesandordirs; Name: "{app}\locales"

[Files]
Source: "{#App}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
; Windows shows notifications only for an app whose shortcut has its name.
Name: "{autoprograms}\Masna"; Filename: "{app}\Masna.exe"; AppUserModelID: "{#Id}"
Name: "{autodesktop}\Masna"; Filename: "{app}\Masna.exe"; AppUserModelID: "{#Id}"; Tasks: desktopicon

[Run]
Filename: "{app}\Masna.exe"; Description: "Open Masna"; Flags: nowait postinstall skipifsilent
; The app's own update runs this silently with /RELAUNCH=1 and wants to be opened again.
Filename: "{app}\Masna.exe"; Flags: nowait; Check: Relaunch

[Registry]
; Start at Login, which the app turns on and off itself, goes with the app.
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: none; ValueName: "{#Id}"; Flags: dontcreatekey uninsdeletevalue
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"; ValueType: none; ValueName: "{#Id}"; Flags: dontcreatekey uninsdeletevalue

[Code]
function Relaunch(): Boolean;
begin
  Result := WizardSilent and (ExpandConstant('{param:relaunch|0}') = '1');
end;

{ Windows lets nobody write to a program that runs. }
function Runs(const Exe: String): Boolean;
var
  F: TFileStream;
begin
  Result := False;
  if not FileExists(Exe) then Exit;
  try
    F := TFileStream.Create(Exe, fmOpenReadWrite);
    F.Free;
  except
    Result := True;
  end;
end;

{ Asks a running Masna to quit, as its own Quit does: it finishes what it is writing and stops its agents. }
function Closed(): Boolean;
var
  Exe: String;
  Code, I: Integer;
begin
  Exe := ExpandConstant('{app}\Masna.exe');
  Result := not Runs(Exe);
  while not Result do
  begin
    Exec(Exe, '--quit', '', SW_SHOWNORMAL, ewWaitUntilTerminated, Code);
    for I := 1 to 40 do
    begin
      Result := not Runs(Exe);
      if Result then Exit;
      Sleep(250);
    end;
    if SuppressibleMsgBox('Masna is still running. Quit it from its icon near the clock, then click Retry.', mbError, MB_RETRYCANCEL, IDCANCEL) <> IDRETRY then Exit;
  end;
end;

var
  Installed: Boolean;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssDone then Installed := True;
end;

{ The app's own update closed Masna and then could not install: open it again, or say what to do. }
procedure DeinitializeSetup();
var
  Dir: String;
  Code: Integer;
begin
  if Installed or not Relaunch() then Exit;
  try
    Dir := ExpandConstant('{app}');
  except
    Exit;
  end;
  if Runs(Dir + '\Masna.exe') then Exit;
  if FileExists(Dir + '\Masna.exe') and FileExists(Dir + '\resources\app.asar') then
    Exec(Dir + '\Masna.exe', '', '', SW_SHOWNORMAL, ewNoWait, Code)
  else
    MsgBox('Masna was not updated. Download it again from {#Site} and run it.', mbError, MB_OK);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if not Closed() then Result := 'Masna is still running, so it was not replaced. Quit it and run this again.';
end;

function InitializeUninstall(): Boolean;
begin
  Result := Closed();
end;
