# The desktop app

[Back to the README](../README.md)

Masna's desktop app is the dashboard in a window of its own, with the engine started for you. It needs
Docker running, as every Masna does, and git. There is one for Apple silicon Macs (M1 or newer) and one
for Linux.

## Install it on a Mac

1. Download `Masna-mac-arm64.dmg` from the [newest release](https://github.com/mahmoud0alabsi/masna/releases/latest).
2. Open it and drag Masna onto Applications.
3. Open Masna from Applications. The app has no Apple signature yet, so macOS says it could not check
   it: click **Done**, not Move to Trash.
4. Open **System Settings > Privacy & Security**, scroll down to Security, click **Open Anyway** next
   to Masna, and confirm.

macOS asks this once for each version you download. The same steps are in a text file in the `.dmg`.

## Install it on Linux

For Ubuntu 22.04 or newer, Debian 12 or newer, Linux Mint 21 or newer, and others that use `.deb` files:

1. Download `Masna-linux-x64.deb` (Intel and AMD), or `Masna-linux-arm64.deb` (ARM), from the
   [newest release](https://github.com/mahmoud0alabsi/masna/releases/latest).
2. Open it and click **Install**. Or in a terminal: `sudo apt install ./Masna-linux-x64.deb`
3. Open Masna from your applications.

Your user must be allowed to use Docker. If Masna says Docker is not running but it is, run
`sudo usermod -aG docker $USER`, then log out and back in. (Docker Desktop does not need this.)

The app is in `/opt/Masna`. `sudo apt remove masna-desktop` takes it away; `~/.masna` stays. On other
systems, [use npm or Docker](../README.md#quick-start).

## New versions

The app asks GitHub once a day for the newest release, and shows **Get Masna X.Y.Z…** in the menu of
its icon when there is one. **Masna > Check for Updates…** asks now. It does not replace itself: download
the new one and quit Masna. On a Mac, drag it onto Applications over the old one; on Linux, install it as
you did the first time. Your projects and settings are in the Masna folder and stay. `MASNA_NO_UPDATE_CHECK=1` turns the daily check off.

## Build it from a clone

```bash
npm install                # once: the engine and dashboard
npm run desktop:install    # once: Electron and the packager, in desktop/
npm run desktop:build      # Mac: desktop/out/Masna-darwin-arm64/Masna.app
                           # Linux: desktop/out/Masna-linux-x64/masna-desktop (or -arm64)
```

`npm run desktop:start` opens it without packaging, and `-- --skip-engine` after either command keeps
the engine and dashboard of the last build. On a Mac, `npm run desktop:dmg` then makes the `.dmg`, and
`npm run desktop:check` opens the app from it on an empty Masna folder and quits it again. An app you
built yourself opens without the Privacy & Security steps. On Linux, `npm run desktop:deb` makes the
`.deb`, and `npm run desktop:check` tries the app once you installed it.

## Which Masna it shows

- One that already runs, from `masna serve` or Docker: the app joins it, and quitting leaves it running.
- Otherwise the app starts its own, on this computer only. It uses port 4600, or a free port when
  another program has that one. Quitting stops it, along with the agents' containers; a task that was
  in the middle of a step does that step again next time.

Masna's data is in `~/.masna`. To use another folder, choose **Masna > Choose Masna Folder…** and pick
the folder that holds your `.masna`. One Masna folder runs one engine: a second `masna serve` on the
same folder says where the first one is and stops.

Closing the window leaves Masna working in the menu bar (on Linux, the tray). Its icon there opens the
window again, and so does opening Masna once more.

## The menu bar or tray

macOS hides icons when the bar is full, first behind the notch. **Notifications** and **Start at Login**
are in the **Masna** menu too, at the top left of the screen or, on Linux, of the window.

GNOME shows no tray icons on its own. Ubuntu adds them; on Debian, turn on the
[AppIndicator extension](https://extensions.gnome.org/extension/615/appindicator-support/). On a desktop
without them, closing the window quits Masna, and asks first when an agent is working.

The number beside the icon counts what waits for you: a plan to approve, a stuck task, a PR to look at. On
Linux it is an orange dot on the icon instead.
The menu names each one and opens it, says which agents work now, and can:

- **Stop Auto-Merging** in every project at once, the same switch as `masna kill on`. Resuming asks first.
- turn **Notifications** off. Each thing that starts waiting is announced once, unless you are looking
  at Masna already. macOS may refuse notifications while the app has no Apple signature; the menu
  shows the same.
- **Start at Login**, which starts Masna in the menu bar or tray without its window.

While an agent works, the computer does not go to sleep by itself (closing the lid still does it), and
quitting, restarting or changing the folder asks first.

## Setting up

The app needs no `masna` command. With an empty Masna folder, follow **Get started** on the Home page: it
signs in to Claude, connects GitHub, adds your repo, turns the task pipeline on and builds the agents'
image, each with a button ([details](setup.md#setting-up-from-the-dashboard)). The one thing done
elsewhere is the policy file in your repo, which says how to install and test it
([an example](setup.md#projects)).

## Good to know

- An engine the app started never asks for the dashboard password, even when `.env` sets one. One the
  app joined still does.
- Links to GitHub and Linear, and creating the GitHub App, open in your browser.
- **Help > Show Log** opens the engine's log. **Masna > Restart Masna** picks up changes to `.env`.

## How it is built

`desktop/` has its own `package.json` and lockfile, so Electron never reaches the npm package or the
Docker image. The build packs the npm package, puts it with its production dependencies in
the app's `resources/engine`, and adds the small shell in `desktop/src/`. The engine runs on
Electron's Node in a process of its own. The shell's logic is tested by `test/desktop.test.ts`; only
`desktop/src/main.ts` needs Electron.
