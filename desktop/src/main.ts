// Masna.app: a window on the dashboard, and the engine behind it when none runs yet.
// The engine and the dashboard are the npm package's, unchanged, in Resources/engine.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, dialog, Menu, nativeTheme, session, shell, utilityProcess, type MenuItemConstructorOptions } from 'electron';
import { Engine, type Fork } from './engine.ts';
import { findEngine, freePort } from './find-engine.ts';
import { linkTarget } from './links.ts';
import { masnaFolderIn, readSettings, writeSettings, type AppSettings } from './settings.ts';
import { toolPath } from './tool-path.ts';

const engineDir = app.isPackaged ? path.join(process.resourcesPath, 'engine') : path.join(app.getAppPath(), '..', 'engine');
const settingsFile = path.join(app.getPath('userData'), 'settings.json');
const logFile = path.join(app.getPath('logs'), 'engine.log');

let settings: AppSettings = readSettings(settingsFile);
let win: BrowserWindow | null = null;
/** The engine this app started; null while it shows one that already ran. */
let engine: Engine | null = null;
let origin = '';
let connecting: Promise<void> | null = null;
let quitting = false;

const masnaHome = (): { home: string; chosen: boolean } => {
  const picked = process.env.MASNA_HOME || settings.home;
  return picked ? { home: path.resolve(picked), chosen: true } : { home: path.join(os.homedir(), '.masna'), chosen: false };
};

function save(change: Partial<AppSettings>): void {
  settings = { ...settings, ...change };
  try {
    writeSettings(settingsFile, settings);
  } catch (e) {
    console.error(e);
  }
}

async function startEngine(home: string): Promise<Engine> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  env.PATH = toolPath(process.env.PATH, os.homedir());
  const e = await Engine.start({
    fork: utilityProcess.fork as unknown as Fork,
    cli: path.join(engineDir, 'dist', 'cli.js'),
    home,
    port: await freePort(),
    env,
    logFile,
    onCrash: (output) => {
      engine = null;
      void problem('Masna stopped unexpectedly', output);
    },
  });
  return e;
}

/** Says what went wrong and offers to try again. */
async function problem(message: string, detail: string): Promise<void> {
  if (quitting) return;
  const { response } = await dialog.showMessageBox({
    type: 'error',
    message,
    detail: detail.slice(-900),
    buttons: ['Try Again', 'Show Log', 'Quit'],
    defaultId: 0,
    cancelId: 2,
  });
  if (response === 0) return connect();
  if (response === 1) shell.showItemInFolder(logFile);
  app.quit();
}

/** Joins the running Masna or starts one, then shows its dashboard. */
function connect(): Promise<void> {
  connecting ??= (async () => {
    const { home, chosen } = masnaHome();
    try {
      let port = engine?.port ?? (await findEngine({ home, chosen }));
      if (port === null) {
        engine = await startEngine(home);
        port = engine.port;
      }
      origin = `http://127.0.0.1:${port}`;
    } catch (e) {
      connecting = null;
      return problem('Masna could not start', (e as Error).message);
    }
    connecting = null;
    if (!quitting) showWindow(true);
  })();
  return connecting;
}

function showWindow(reload = false): void {
  if (!origin) return void connect();
  if (win) {
    if (reload) void win.loadURL(origin).catch(() => {});
    if (win.isMinimized()) win.restore();
    win.show();
    return;
  }
  const w = new BrowserWindow({
    width: 1320,
    height: 860,
    ...settings.window,
    minWidth: 420,
    minHeight: 480,
    show: false,
    title: 'Masna',
    backgroundColor: nativeTheme.shouldUseDarkColors ? DARK : LIGHT,
    // The dashboard is a web page and gets nothing more than a browser would give it.
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: process.platform === 'darwin' },
  });
  win = w;
  w.once('ready-to-show', () => w.show());
  w.on('close', () => save({ window: w.getNormalBounds() }));
  w.on('closed', () => (win = null));

  const go = (url: string): boolean => {
    const target = linkTarget(url, origin);
    if (target === 'browser') void shell.openExternal(url);
    return target === 'window';
  };
  w.webContents.on('will-navigate', (e) => {
    if (!go(e.url)) e.preventDefault();
  });
  w.webContents.on('will-redirect', (e) => {
    if (e.isMainFrame && !go(e.url)) e.preventDefault();
  });
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (go(url)) void w.loadURL(url).catch(() => {});
    return { action: 'deny' };
  });
  w.webContents.on('did-fail-load', (_e, code, _text, _url, isMainFrame) => {
    // -3: replaced by another page. Anything else: the Masna this window showed is gone, so look again.
    if (isMainFrame && code !== -3 && !quitting) void connect();
  });
  void w.loadURL(origin).catch(() => {});
}

const LIGHT = '#f2f4f3';
const DARK = '#0b0e13';

async function restart(): Promise<void> {
  if (connecting) await connecting;
  await engine?.stop();
  engine = null;
  origin = '';
  await connect();
}

async function chooseFolder(): Promise<void> {
  const now = masnaHome().home;
  const r = await dialog.showOpenDialog({
    title: 'Choose Masna Folder',
    message: 'Choose the folder that holds your .masna folder, or .masna itself.',
    defaultPath: fs.existsSync(now) ? now : os.homedir(),
    properties: ['openDirectory', 'createDirectory', 'showHiddenFiles'],
  });
  if (r.canceled || !r.filePaths[0]) return;
  const { home, isNew } = masnaFolderIn(r.filePaths[0]);
  if (isNew) {
    const { response } = await dialog.showMessageBox({
      message: 'Start with an empty Masna folder?',
      detail: `There is no Masna data here yet. Masna will keep its projects, tasks and settings in ${home}.`,
      buttons: ['Use This Folder', 'Cancel'],
      cancelId: 1,
    });
    if (response !== 0) return;
  }
  save({ home });
  await restart();
}

function about(): void {
  void dialog.showMessageBox({
    message: `Masna ${app.getVersion()}`,
    detail: [
      engine ? `Running on ${origin}, started by this app.` : `Showing the Masna that was already running on ${origin || 'this Mac'}.`,
      ...(engine ? [`Masna folder: ${masnaHome().home}`] : []),
    ].join('\n'),
    buttons: ['OK'],
  });
}

function menu(): Menu {
  const mac = process.platform === 'darwin';
  const template: MenuItemConstructorOptions[] = [
    {
      label: 'Masna',
      submenu: [
        { label: 'About Masna', click: about },
        { type: 'separator' },
        { label: 'Choose Masna Folder…', enabled: !process.env.MASNA_HOME, click: () => void chooseFolder() },
        { label: 'Restart Masna', click: () => void restart() },
        { type: 'separator' },
        ...(mac ? ([{ role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }] as MenuItemConstructorOptions[]) : []),
        { role: 'quit', label: 'Quit Masna' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { label: 'Open in Browser', click: () => void (origin && shell.openExternal(origin)) },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' },
      ],
    },
    { label: 'Window', submenu: [{ label: 'Open Masna', accelerator: 'CmdOrCtrl+0', click: () => showWindow() }, { role: 'minimize' }, { role: 'zoom' }, { role: 'close' }] },
    {
      role: 'help',
      submenu: [
        { label: 'Masna Website', click: () => void shell.openExternal('https://mahmoud0alabsi.github.io/masna') },
        { label: 'Show Log', click: () => shell.showItemInFolder(logFile) },
      ],
    },
  ];
  return Menu.buildFromTemplate(template);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => showWindow());
  app.on('activate', () => showWindow());
  // On a Mac, closing the window leaves Masna working; elsewhere there is no way back to it yet.
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('before-quit', (e) => {
    quitting = true;
    if (!engine) return;
    e.preventDefault();
    const mine = engine;
    void mine.stop().then(() => {
      engine = null;
      app.quit();
    });
  });
  void app.whenReady().then(() => {
    // Copying is all the dashboard needs; no camera, location or notifications for a web page.
    const allowed = (permission: string) => permission === 'clipboard-sanitized-write';
    session.defaultSession.setPermissionRequestHandler((_wc, permission, answer) => answer(allowed(permission)));
    session.defaultSession.setPermissionCheckHandler((_wc, permission) => allowed(permission));
    Menu.setApplicationMenu(menu());
    return connect();
  });
}
