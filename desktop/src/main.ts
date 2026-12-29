// Masna's desktop app: a window on the dashboard, and the engine behind it when none runs yet.
// The engine and the dashboard are the npm package's, unchanged, in Resources/engine.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, net, Notification, powerMonitor, powerSaveBlocker, session, shell, Tray, utilityProcess, type IpcMainEvent, type IpcMainInvokeEvent, type MenuItemConstructorOptions } from 'electron';
import { contextMenu } from './context-menu.ts';
import { Engine, type Fork } from './engine.ts';
import { DEFAULT_PORT, findEngine, freePort } from './find-engine.ts';
import { linkTarget } from './links.ts';
import { AT_LOGIN, autostartFile, setStartAtLogin, startsAtLogin } from './login.ts';
import { countLabel, menuRows, NewsDesk, type Click, type News } from './menu-bar.ts';
import { detach, download, installDeb, LINUX_WAITER, MAC_WAITER, matches, newApp, oldApp, ROLL_BACK, rollBackMac, stageMac, swapMac, updateWay, WINDOWS_ARGS } from './self-update.ts';
import { KEPT_THEME, masnaFolderIn, pageBackground, readSettings, themeChoice, writeSettings, type AppSettings } from './settings.ts';
import { readKey, signedFetch, signInAgain, signInUrl } from './sign-in.ts';
import { setAutoMerge, STARTING, StatusWatcher, type Fetch, type Status } from './status.ts';
import { engineEnv } from './tool-path.ts';
import { isDashboard, menuStrip, switchChange, SWITCHES, type Switches } from './switches.ts';
import { hasTray, trayComesUp } from './tray-host.ts';
import { downloadFor, isNewer, newestRelease, type Release } from './updates.ts';
import { goWhere, titleBar, topMode, WINDOW_TOP, type WindowTop } from './window-top.ts';

const mac = process.platform === 'darwin';
const windows = process.platform === 'win32';
/** The name Windows knows the app by: its notifications and Start at Login. The installer's shortcut has it too. */
const APP_ID = 'io.github.mahmoud0alabsi.masna';
/** What the Windows installer starts the app with, to close the one that runs before it replaces it. */
const QUIT = '--quit';
const asset = (file: string): string => path.join(app.getAppPath(), 'assets', file);
const engineDir = app.isPackaged ? path.join(process.resourcesPath, 'engine') : path.join(app.getAppPath(), '..', 'engine');
const settingsFile = path.join(app.getPath('userData'), 'settings.json');
const logFile = path.join(app.getPath('logs'), 'engine.log');
const updates = path.join(app.getPath('userData'), 'updates');
/** Written once a start got as far as the menu bar: what tells a new version's watcher that it works. */
const startedMark = path.join(updates, 'started');
/** The version being installed, and one whose install did not work. */
const installingNote = path.join(updates, 'installing');
const failedNote = path.join(updates, 'failed');

let settings: AppSettings = readSettings(settingsFile);
let win: BrowserWindow | null = null;
/** The engine this app started; null while it shows one that already ran. */
let engine: Engine | null = null;
let origin = '';
let connecting: Promise<void> | null = null;
/** The page to show once connected; null to stay in the menu bar. */
let wanted: string | null = null;
let quitting = false;
/** The computer is shutting down or logging out: nothing may ask and hold it up. */
let shuttingDown = false;
let tray: Tray | null = null;
let watcher: StatusWatcher | null = null;
let status: Status = STARTING;
/** What the tray menu shows, as text: setting the same menu again would close an open one. */
let drawn = '';
let news = new NewsDesk();
/** A newer Masna than this one, once found. */
let update: Release | null = null;
/** How this copy installs a new one itself; null where the person has to. */
const way = updateWay({ platform: process.platform, execPath: process.execPath, packaged: app.isPackaged });
/** The new version's file, downloaded and checked. */
let ready: string | null = null;
let downloading: Promise<void> | null = null;
/** Asked for while an agent was working: install once it has finished. */
let afterAgents = false;
let installing = false;
/** The new Mac app, unpacked and waiting for this one to quit. */
let staged: string | null = null;
/** Holds the computer awake while an agent works. */
let awake: number | null = null;
/** Kept until closed: a collected notification loses its click. */
const shown = new Set<Notification>();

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
  const e = await Engine.start({
    fork: utilityProcess.fork as unknown as Fork,
    cli: path.join(engineDir, 'dist', 'cli.js'),
    home,
    // The port of last time first: the dashboard's address stays the same, and with it what the page keeps
    // in the browser's storage (theme, sidebar, viewed files).
    port: await freePort(...(settings.port ? [settings.port] : []), DEFAULT_PORT),
    env: engineEnv(process.env, os.homedir()),
    logFile,
    onCrash: (output) => {
      engine = null;
      void problem('Masna stopped unexpectedly', output);
    },
  });
  if (e.port !== settings.port) save({ port: e.port });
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

/** Joins the running Masna or starts one, then shows its dashboard (or stays in the menu bar). */
function connect(at: string | null = '/'): Promise<void> {
  wanted = at ?? wanted;
  // Linux replaces the app's files now: no engine starts until that is over.
  if (installing && way?.kind === 'linux') return Promise.resolve();
  connecting ??= (async () => {
    const { home, chosen } = masnaHome();
    try {
      let port = engine?.port ?? (await findEngine({ home, chosen }));
      if (port === null) {
        engine = await startEngine(home);
        port = engine.port;
      }
      origin = `http://127.0.0.1:${port}`;
      watch();
    } catch (e) {
      connecting = null;
      return problem('Masna could not start', (e as Error).message);
    }
    connecting = null;
    if (wanted !== null && !quitting) showWindow(wanted);
    wanted = null;
  })();
  return connecting;
}

/** Brings the window up, on `at` when given, else where it was. */
function showWindow(at?: string): void {
  // Nothing answers and the app started none: the one it had joined is gone, so find or start another.
  if (!origin || (status.state === 'down' && !engine && !connecting && watcher?.looked)) {
    watcher?.stop();
    watcher = null;
    return void connect(at);
  }
  if (win) {
    if (at) void win.loadURL(origin + at).catch(() => {});
    if (win.isMinimized()) win.restore();
    win.show();
    return;
  }
  const w = new BrowserWindow({
    width: 1320,
    height: 860,
    ...settings.window,
    // The dashboard's phone layout (its sidebar becomes a drawer below 768) is made for 390 and wider.
    // The height leaves room for a task's action bar and, on Linux and Windows, the menus once Alt shows them.
    minWidth: 420,
    minHeight: 560,
    show: false,
    // Hidden or not, the menus' keyboard shortcuts work.
    ...menuStrip(),
    // On a Mac no title bar: macOS draws its buttons over the row the dashboard keeps free for them.
    ...titleBar(),
    title: 'Masna',
    backgroundColor: pageBackground(nativeTheme.shouldUseDarkColors),
    // The dashboard is a web page and gets nothing more than a browser would give it.
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: mac, preload: path.join(import.meta.dirname, 'preload.cjs') },
    ...(mac ? {} : { icon: asset(windows ? 'icon.ico' : 'icon.png') }),
  });
  win = w;
  w.once('ready-to-show', () => w.show());
  w.on('close', () => save({ window: w.getNormalBounds() }));
  w.on('closed', () => (win = null));
  // The page leaves room for the Mac's buttons and offers Back and Forward: it hears when full screen
  // hides the buttons, and after each move whether there is a page behind or ahead.
  const tellTop = (): void => {
    if (!w.isDestroyed()) w.webContents.send(WINDOW_TOP.changed, windowTop(w));
  };
  w.on('enter-full-screen', tellTop);
  w.on('leave-full-screen', tellTop);
  w.webContents.on('did-navigate', tellTop);
  // A Masna without a password sends a window that is not signed in to its sign-in page: sign it in.
  w.webContents.on('did-navigate', (_e, url) => {
    const to = signInAgain(url, origin, readKey(masnaHome().home));
    if (to) void w.loadURL(to).catch(() => {});
  });
  w.webContents.on('did-navigate-in-page', tellTop);
  w.webContents.on('context-menu', (_e, at) => {
    const items = contextMenu(at, (text) => clipboard.writeText(text));
    if (items.length) Menu.buildFromTemplate(items).popup({ window: w });
  });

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
  void w.loadURL(origin + (at ?? '')).catch(() => {});
}

const windowTop = (w: BrowserWindow): WindowTop => {
  const history = w.webContents.navigationHistory;
  return { top: topMode(w.isFullScreen()), back: history.canGoBack(), forward: history.canGoForward() };
};

// The window's own session, so a Masna that asks for a password knows the person once they signed in there.
const send: Fetch = (url, init) => session.defaultSession.fetch(url, { credentials: 'include', ...init });
const ask: Fetch = (url, init) => signedFetch(send, origin, () => readKey(masnaHome().home))(url, init);

/** The dashboard in the person's own browser, signed in. */
function openInBrowser(): void {
  const key = readKey(masnaHome().home);
  if (origin) void shell.openExternal(key ? signInUrl(origin, key) : origin);
}

function watch(): void {
  watcher?.stop();
  watcher = new StatusWatcher({ origin, fetch: ask, onStatus });
}

function onStatus(s: Status): void {
  status = s;
  if (s.working && awake === null) awake = powerSaveBlocker.start('prevent-app-suspension');
  else if (!s.working && awake !== null) {
    powerSaveBlocker.stop(awake);
    awake = null;
  }
  drawTray();
  if (afterAgents && s.state === 'up' && !s.working) {
    afterAgents = false;
    void applyUpdate();
  }
  // The window already shows it to someone who is looking at it.
  const items = news.next(s);
  if (settings.notify !== false && !win?.isFocused()) items.forEach(announce);
}

/** macOS may refuse notifications to an app without an Apple signature; the menu bar shows the same. */
function announce(n: News): void {
  if (!Notification.isSupported()) return;
  const note = new Notification({ title: n.title, body: n.body });
  const done = () => shown.delete(note);
  note.on('click', () => {
    done();
    if (n.click) void onClick(n.click);
    else showWindow(n.path);
  });
  note.on('close', done);
  note.on('failed', (_e, error) => {
    done();
    console.error(`notification: ${error}`);
  });
  shown.add(note);
  note.show();
}

const trayIcon = (needs: boolean): string => asset(mac ? 'trayTemplate.png' : `${needs ? 'tray-needs' : 'tray'}.${windows ? 'ico' : 'png'}`);

function drawTray(): void {
  if (!tray) return;
  if (mac) tray.setTitle(countLabel(status));
  else tray.setImage(trayIcon(status.needs.length > 0)); // only macOS has text beside an icon
  tray.setToolTip(status.needs.length ? `Masna: ${status.needs.length} waiting for you` : 'Masna');
  const rows = menuRows(status, { notify: settings.notify !== false, login: opensAtLogin(), update: update?.version, ready: Boolean(ready) });
  if (JSON.stringify(rows) === drawn) return;
  drawn = JSON.stringify(rows);
  tray.setContextMenu(
    Menu.buildFromTemplate(
      rows.map(({ label, click, checked }): MenuItemConstructorOptions => {
        if (label === '-') return { type: 'separator' };
        return {
          label: label.replaceAll('&', '&&'), // a single one marks a shortcut letter
          enabled: Boolean(click),
          ...(checked === undefined ? {} : { type: 'checkbox', checked }),
          ...(click ? { click: () => void onClick(click) } : {}),
        };
      }),
    ),
  );
}

/** Both menus again: a click ticks its box, whether or not the change worked. The Settings page hears it too. */
function redraw(): void {
  drawn = '';
  drawTray();
  Menu.setApplicationMenu(menu());
  if (win && !win.isDestroyed()) win.webContents.send(SWITCHES.changed, switches());
}

const switches = (): Switches => ({ notify: settings.notify !== false, login: opensAtLogin() });

async function onClick(c: Click): Promise<void> {
  if (c.do === 'open') showWindow(c.path);
  else if (c.do === 'quit') app.quit();
  else if (c.do === 'update') await offerUpdate();
  else if (c.do === 'notify') {
    save({ notify: settings.notify === false });
    redraw();
  } else if (c.do === 'login') {
    await setLogin(!opensAtLogin());
    redraw();
  } else await switchAutoMerge(c.on);
}

async function switchAutoMerge(on: boolean): Promise<void> {
  if (on) {
    const { response } = await dialog.showMessageBox({
      message: 'Resume auto-merging?',
      detail: 'Masna will again merge the PRs your rules let it merge, in every project that is not stopped on its own.',
      buttons: ['Resume', 'Cancel'],
      cancelId: 1,
    });
    if (response !== 0) return;
  }
  const error = await setAutoMerge(origin, on, ask);
  if (error) {
    await dialog.showMessageBox({ type: 'error', message: on ? 'Auto-merging is still stopped' : 'Auto-merging was not stopped', detail: error });
  }
  await watcher?.look();
}

const atLogin = (): boolean => (mac ? app.getLoginItemSettings().wasOpenedAtLogin : process.argv.includes(AT_LOGIN));
const opensAtLogin = (): boolean => {
  if (windows) return app.getLoginItemSettings({ args: [AT_LOGIN] }).executableWillLaunchAtLogin; // off too when Task Manager turned it off
  return mac ? app.getLoginItemSettings().openAtLogin : startsAtLogin(autostartFile());
};

async function setLogin(on: boolean): Promise<void> {
  if (windows) return app.setLoginItemSettings({ openAtLogin: on, enabled: on, args: [AT_LOGIN] });
  if (!mac) {
    try {
      setStartAtLogin(autostartFile(), on, process.execPath);
    } catch (e) {
      await dialog.showMessageBox({ type: 'error', message: 'Start at Login was not changed', detail: (e as Error).message });
    }
    return;
  }
  app.setLoginItemSettings({ openAtLogin: on });
  if (!on || app.getLoginItemSettings().openAtLogin) return;
  await dialog.showMessageBox({
    message: 'macOS did not add Masna to your login items',
    detail: 'Move Masna to your Applications folder and try again, or add it yourself in System Settings > General > Login Items.',
  });
}

/** Asks before stopping an engine of this app that has an agent at work. */
async function okToStop(button: string): Promise<boolean> {
  if (!engine || !status.working || shuttingDown) return true;
  const { response } = await dialog.showMessageBox({
    type: 'warning',
    message: 'An agent is still working',
    detail: 'If you stop Masna now, the agent stops too. The task keeps its finished steps and does the current one again next time.',
    buttons: ['Keep Working', button],
    defaultId: 0,
    cancelId: 0,
  });
  return response === 1;
}

/**
 * Dark or Light picked in the dashboard holds for the whole window: its title bar, the menus and the
 * colour it has before the page paints. System follows the computer again. On Linux the menus keep the
 * colours of the desktop's own theme, which Electron does not change; they are hidden until Alt.
 */
function followTheme(stored: unknown): void {
  const theme = themeChoice(stored);
  if (nativeTheme.themeSource === theme) return;
  nativeTheme.themeSource = theme;
  save({ theme: theme === 'system' ? undefined : theme });
  win?.setBackgroundColor(pageBackground(nativeTheme.shouldUseDarkColors));
}

const DAY = 24 * 60 * 60 * 1000;

const note = (file: string): string => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};
const dropNote = (file: string): void => {
  try {
    fs.rmSync(file, { force: true });
  } catch (e) {
    console.error(e);
  }
};
const keepNote = (file: string, text: string): void => {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  } catch (e) {
    console.error(e);
  }
};

async function lookForUpdate(): Promise<void> {
  const r = await newestRelease((url, init) => net.fetch(url, init), downloadFor(process.platform, process.arch));
  const newer = r && isNewer(r.version, app.getVersion()) ? r : null;
  if (newer?.version !== update?.version) ready = null;
  update = newer;
  drawTray();
}

/** True when this app installs the version found itself. One that failed once is left to the person. */
const installsItself = (): boolean => Boolean(way && update?.sha256 && note(failedNote) !== update.version);

/** Fetches the new version's file while the person works, then says it is ready. */
function prepare(): Promise<void> {
  if (!installsItself() || ready) return Promise.resolve();
  const r = update!;
  downloading ??= (async () => {
    try {
      ready = await download((url, init) => net.fetch(url, init), { download: r.download, sha256: r.sha256! }, path.join(updates, 'download'));
    } catch (e) {
      console.error(`update: ${(e as Error).message}`); // the menu still offers it, and tomorrow tries again
      return;
    } finally {
      downloading = null;
    }
    // A newer one came out meanwhile: that is the one to have.
    if (update?.version !== r.version) {
      ready = null;
      return prepare();
    }
    drawTray();
    if (settings.toldVersion === r.version) return;
    save({ toldVersion: r.version });
    if (win?.isVisible()) void offerUpdate();
    else if (settings.notify !== false) announce({ title: `Masna ${r.version} is ready`, body: 'Click to restart on it.', click: { do: 'update' } });
  })();
  return downloading;
}

/** Once a day, quietly: the download where the app can install it, else a line in the menu and one notification. */
async function dailyUpdateCheck(): Promise<void> {
  if (process.env.MASNA_NO_UPDATE_CHECK === '1') return;
  await lookForUpdate().catch(() => {}); // offline: tomorrow is fine
  setTimeout(() => void dailyUpdateCheck(), DAY);
  if (installsItself()) return void prepare();
  if (!update || settings.toldVersion === update.version) return;
  save({ toldVersion: update.version });
  if (settings.notify !== false) announce({ title: `Masna ${update.version} is out`, body: `You have ${app.getVersion()}. Click to get the new one.`, click: { do: 'update' } });
}

/** "Check for Updates…": always ends in an answer. */
async function checkForUpdates(): Promise<void> {
  try {
    await lookForUpdate();
  } catch (e) {
    await dialog.showMessageBox({ type: 'error', message: 'Could not look for a new version', detail: `${(e as Error).message}\nCheck your internet connection, then try again.` });
    return;
  }
  void prepare();
  if (update) return offerUpdate();
  await dialog.showMessageBox({ message: 'You have the newest Masna', detail: `Version ${app.getVersion()}.` });
}

async function offerUpdate(): Promise<void> {
  if (!update) return;
  const { version, page } = update;
  if (ready) {
    const { response } = await dialog.showMessageBox({
      message: `Masna ${version} is ready`,
      detail: `You have ${app.getVersion()}. Masna restarts on the new one; your projects and settings stay.${way?.kind === 'linux' ? ' Linux asks for your password.' : ''}`,
      buttons: ['Restart to Update', 'What Is New', 'Later'],
      defaultId: 0,
      cancelId: 2,
    });
    if (response === 0) await installUpdate();
    else if (response === 1) await shell.openExternal(page);
    return;
  }
  if (downloading) {
    const { response } = await dialog.showMessageBox({
      message: `Masna ${version} is downloading`,
      detail: 'Masna will tell you when it is ready.',
      buttons: ['OK', 'What Is New'],
      defaultId: 0,
      cancelId: 0,
    });
    if (response === 1) await shell.openExternal(page);
    return;
  }
  await offerDownload();
}

/** Where the app cannot install the new one: the person downloads it. */
async function offerDownload(): Promise<void> {
  if (!update) return;
  const { version, download, page } = update;
  const { response } = await dialog.showMessageBox({
    message: `Masna ${version} is out`,
    detail: `You have ${app.getVersion()}. ${
      mac
        ? 'Download the new one, quit Masna, and drag it onto Applications over this one. Your projects and settings stay. macOS asks you to allow it once more, in System Settings > Privacy & Security.'
        : windows
          ? 'Download the new one and open it: it closes Masna and installs over this one. Your projects and settings stay. Windows may ask you to allow it: click More info, then Run anyway.'
          : 'Download the new one, quit Masna, and open the file to install it over this one. Your projects and settings stay.'
    }`,
    buttons: ['Download', 'What Is New', 'Later'],
    defaultId: 0,
    cancelId: 2,
  });
  if (response !== 2) await shell.openExternal(response === 0 ? download : page);
}

/** "Restart to Update": at once, or when the agent at work has finished. */
async function installUpdate(): Promise<void> {
  if (!engine || !status.working) return applyUpdate();
  const { response } = await dialog.showMessageBox({
    message: 'An agent is still working',
    detail: 'Masna can update by itself once the agent has finished.',
    buttons: ['Update When It Finishes', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
  });
  if (response !== 0) return;
  if (status.working) afterAgents = true;
  else await applyUpdate();
}

/** An agent started while the update was being prepared: it waits for that one too. */
function putOff(): void {
  installing = false;
  staged = null;
  afterAgents = true;
  dropNote(installingNote);
}
const agentAtWork = (): boolean => Boolean(engine && status.working && !shuttingDown);

async function applyUpdate(): Promise<void> {
  if (installing || !way || !ready || !update?.sha256) return;
  installing = true;
  const { version, sha256 } = update;
  try {
    // Checked again right before it runs: the file sat on disk since the download.
    if (!(await matches(ready, sha256))) {
      ready = null;
      throw new Error('The downloaded file changed. Check for updates again.');
    }
    keepNote(installingNote, version);
    if (way.kind === 'mac') {
      staged = await stageMac({ dmg: ready, app: way.app, version, mount: path.join(updates, 'disk') });
      if (agentAtWork()) return putOff();
      app.quit(); // swapped in `will-quit`, once the engine has stopped
    } else if (agentAtWork()) {
      return putOff();
    } else if (way.kind === 'windows') {
      // The installer asks this app to quit, installs, and opens the new one.
      const installer = spawn(ready, WINDOWS_ARGS, { detached: true, stdio: 'ignore' });
      await new Promise((resolve, reject) => installer.once('spawn', resolve).once('error', reject));
      installer.once('exit', () => (installing = false)); // still here: it did not replace us
      installer.unref();
    } else {
      watcher?.stop();
      await engine?.stop();
      engine = null;
      if (await installDeb(ready)) {
        detach(LINUX_WAITER, [String(process.pid), process.execPath]);
        app.quit();
      } else {
        installing = false; // the password box was closed
        dropNote(installingNote);
        await restart();
      }
    }
  } catch (e) {
    installing = false;
    dropNote(installingNote);
    // A Mac app that could not be unpacked would fail the same way again. apt may only have been busy.
    if (way.kind === 'mac' && ready) {
      keepNote(failedNote, version);
      ready = null;
      drawTray();
    }
    const { response } = await dialog.showMessageBox({
      type: 'error',
      message: 'Masna was not updated',
      detail: (e as Error).message.slice(-900),
      buttons: ['Download It Yourself', 'OK'],
      defaultId: 0,
      cancelId: 1,
    });
    if (way.kind === 'linux') await restart();
    if (response === 0) await offerDownload();
  }
}

/** The last moment of this app on a Mac: the new one takes its place, and is watched as it starts. */
function swapAsItQuits(): void {
  if (way?.kind !== 'mac' || !staged) return;
  try {
    fs.rmSync(startedMark, { force: true });
    swapMac(way.app, staged);
  } catch (e) {
    console.error(`update: ${(e as Error).message}`);
    keepNote(failedNote, note(installingNote));
  }
  staged = null;
  // Opens whatever is in place now: the new one, or this one again when the swap did not work.
  detach(MAC_WAITER, [String(process.pid), way.app, startedMark, oldApp(way.app)]);
}

/** The new version did not start and opened this old copy: put it back where it was, and open it. */
function rollBack(): void {
  const running = process.execPath.split('/Contents/')[0]!;
  const back = rollBackMac(running);
  if (!back) return;
  keepNote(failedNote, note(installingNote));
  fs.rmSync(startedMark, { force: true });
  detach(MAC_WAITER, [String(process.pid), back, startedMark, oldApp(back)]);
}

/** This start works: say so, and clear away what the update left. */
function markStarted(): void {
  keepNote(startedMark, app.getVersion());
  const tried = note(installingNote);
  if (tried) {
    // Another version than the one being installed runs: it did not work.
    if (tried !== app.getVersion()) keepNote(failedNote, tried);
    else {
      try {
        // Windows may still hold the installer that just ran.
        fs.rmSync(path.join(updates, 'download'), { recursive: true, force: true, maxRetries: 3 });
      } catch (e) {
        console.error(`update: ${(e as Error).message}`);
      }
    }
    dropNote(installingNote);
  }
  if (way?.kind !== 'mac') return;
  for (const left of [oldApp(way.app), newApp(way.app)]) {
    try {
      fs.rmSync(left, { recursive: true, force: true });
    } catch (e) {
      console.error(`update: ${(e as Error).message}`);
    }
  }
}

async function restart(): Promise<void> {
  if (connecting) await connecting;
  watcher?.stop();
  watcher = null;
  await engine?.stop();
  engine = null;
  origin = '';
  news = new NewsDesk();
  onStatus(STARTING);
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
  if (!(await okToStop('Change Folder'))) return;
  save({ home });
  await restart();
}

function about(): void {
  void dialog.showMessageBox({
    message: `Masna ${app.getVersion()}${windows ? ' (beta on Windows)' : ''}`,
    detail: [
      engine ? `Running on ${origin}, started by this app.` : `Showing the Masna that was already running on ${origin || 'this computer'}.`,
      ...(engine ? [`Masna folder: ${masnaHome().home}`] : []),
    ].join('\n'),
    buttons: ['OK'],
  });
}

function menu(): Menu {
  const template: MenuItemConstructorOptions[] = [
    {
      label: 'Masna',
      submenu: [
        { label: 'About Masna', click: about },
        { label: 'Check for Updates…', click: () => void checkForUpdates() },
        { type: 'separator' },
        { label: 'Choose Masna Folder…', enabled: !process.env.MASNA_HOME, click: () => void chooseFolder() },
        // Also in the menu bar icon's menu, which macOS hides when the bar is full.
        { label: 'Notifications', type: 'checkbox', checked: settings.notify !== false, click: () => void onClick({ do: 'notify' }) },
        { label: 'Start at Login', type: 'checkbox', checked: opensAtLogin(), click: () => void onClick({ do: 'login' }) },
        { type: 'separator' },
        { label: 'Restart Masna', click: () => void okToStop('Restart').then((ok) => (ok ? restart() : undefined)) },
        { type: 'separator' },
        ...(mac ? ([{ role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }] as MenuItemConstructorOptions[]) : []),
        { role: 'quit', label: 'Quit Masna' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { label: 'Open in Browser', click: openInBrowser },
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
    { label: 'Window', submenu: [{ label: 'Open Masna', accelerator: 'CmdOrCtrl+0', click: () => showWindow() }, { role: 'minimize' }, ...(mac ? [{ role: 'zoom' } as MenuItemConstructorOptions] : []), { role: 'close' }] },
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

if (windows) app.setAppUserModelId(APP_ID);
if (!app.requestSingleInstanceLock() || process.argv.includes(QUIT)) app.quit();
else if (mac && process.argv.includes(ROLL_BACK)) {
  rollBack();
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => (argv.includes(QUIT) ? app.quit() : showWindow()));
  app.on('activate', () => {
    // macOS also says this at launch, which must not open the window at login.
    if (!(connecting && atLogin())) showWindow();
  });
  // Closing the window leaves Masna working in the menu bar or tray. A desktop that shows no tray icons
  // would leave no way back to it, so there closing the window quits.
  app.on('window-all-closed', () => {
    if (mac || quitting) return;
    void hasTray().then((shows) => {
      if (!shows && !win) app.quit();
    });
  });
  let asking = false;
  app.on('before-quit', (e) => {
    if (!engine) {
      quitting = true;
      return;
    }
    e.preventDefault();
    // Quit by the update itself, with an agent that just started: no question, the update waits.
    if (installing && agentAtWork()) return putOff();
    if (quitting || asking) return;
    const mine = engine;
    asking = true;
    void okToStop('Quit').then(async (ok) => {
      asking = false;
      if (!ok) {
        staged = null; // an update waited for this quit: it stays ready
        installing = false;
        dropNote(installingNote);
        if (!mac && !win && !(await hasTray())) showWindow(); // it was closed, and nothing else shows Masna
        return;
      }
      quitting = true;
      watcher?.stop();
      await mine.stop();
      engine = null;
      app.quit();
    });
  });
  app.on('will-quit', swapAsItQuits);
  void app.whenReady().then(() => {
    // Copying is all the dashboard needs; no camera, location or notifications for a web page.
    const allowed = (permission: string) => permission === 'clipboard-sanitized-write';
    session.defaultSession.setPermissionRequestHandler((_wc, permission, answer) => answer(allowed(permission)));
    session.defaultSession.setPermissionCheckHandler((_wc, permission) => allowed(permission));
    nativeTheme.themeSource = themeChoice(settings.theme);
    // Only the window's own page says so, never a frame inside it.
    ipcMain.on('masna:theme', (e, stored) => {
      if (e.sender === win?.webContents && e.senderFrame === e.sender.mainFrame) followTheme(stored);
    });
    // On a new address the page remembers nothing, so it asks for the theme the app kept. The answer must
    // always come: the page waits for it.
    ipcMain.on(KEPT_THEME, (e) => {
      const own = e.sender === win?.webContents && e.senderFrame === e.sender.mainFrame && isDashboard(e.senderFrame?.url, origin);
      e.returnValue = own ? (settings.theme ?? null) : null;
    });
    // The Settings page shows Notifications and Start at Login as switches. Only the dashboard's own page
    // in this window may read or set them, and only those two, to on or off.
    const asks = (e: IpcMainEvent | IpcMainInvokeEvent): boolean => e.sender === win?.webContents && e.senderFrame === e.sender.mainFrame && isDashboard(e.senderFrame?.url, origin);
    ipcMain.handle(SWITCHES.get, (e) => (asks(e) ? switches() : null));
    ipcMain.handle(SWITCHES.set, async (e, name, on) => {
      const change = asks(e) ? switchChange(name, on) : null;
      if (!change) return null;
      if (change.name === 'notify') save({ notify: change.on });
      else if (change.on !== opensAtLogin()) await setLogin(change.on);
      redraw();
      return switches();
    });
    // Asked as a page starts, so that it paints with the room for the Mac's buttons at once. Any page of
    // this window may know it (the sign-in page too); the answer must always come: the page waits for it.
    ipcMain.on(WINDOW_TOP.now, (e) => {
      e.returnValue = win && e.sender === win.webContents && e.senderFrame === e.sender.mainFrame ? topMode(win.isFullScreen()) : null;
    });
    ipcMain.handle(WINDOW_TOP.get, (e) => (win && asks(e) ? windowTop(win) : null));
    // Back and Forward in the page: the window's own history, one step, and only for the dashboard.
    ipcMain.on(WINDOW_TOP.go, (e, where) => {
      const to = goWhere(where);
      if (!win || !to || !asks(e)) return;
      const history = win.webContents.navigationHistory;
      if (to === 'back' && history.canGoBack()) history.goBack();
      else if (to === 'forward' && history.canGoForward()) history.goForward();
    });
    nativeTheme.on('updated', () => win?.setBackgroundColor(pageBackground(nativeTheme.shouldUseDarkColors)));
    Menu.setApplicationMenu(menu());
    // Signing in happens in the window; the menu bar follows at once.
    session.defaultSession.cookies.on('changed', () => {
      if (status.state === 'signed-out' && !connecting) watch();
    });
    powerMonitor.on('shutdown', () => (shuttingDown = true));
    powerMonitor.on('resume', () => void watcher?.look());
    tray = new Tray(trayIcon(false));
    if (!mac) tray.on('click', () => showWindow()); // some desktops open the menu instead, which works too
    drawTray();
    markStarted();
    void dailyUpdateCheck();
    // Opened by the login item: stay in the menu bar until the person wants the window.
    if (!atLogin()) return connect('/');
    if (!mac) void trayComesUp().then((shows) => (shows ? undefined : showWindow()));
    return connect(null);
  });
}
