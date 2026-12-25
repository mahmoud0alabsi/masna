# The Mac app

[Back to the README](../README.md)

Masna.app is the dashboard in a window of its own, with the engine started for you. It needs an Apple
silicon Mac (M1 or newer), and Docker running, as every Masna does.

## Install it

Releases from the first one after 0.2.0 carry the app:

1. Download `Masna-mac-arm64.dmg` from the [newest release](https://github.com/mahmoud0alabsi/masna/releases/latest).
2. Open it and drag Masna onto Applications.
3. Open Masna from Applications. The app has no Apple signature yet, so macOS says it could not check
   it: click **Done**, not Move to Trash.
4. Open **System Settings > Privacy & Security**, scroll down to Security, click **Open Anyway** next
   to Masna, and confirm.

macOS asks this once for each version you download. The same steps are in a text file in the `.dmg`.

## New versions

The app asks GitHub once a day for the newest release, and shows **Get Masna X.Y.Z…** in its menu bar
menu when there is one. **Masna > Check for Updates…** asks now. An app without an Apple signature cannot
replace itself: download the new `.dmg`, quit Masna and drag it onto Applications over the old one. Your
projects and settings are in the Masna folder and stay. `MASNA_NO_UPDATE_CHECK=1` turns the daily check off.

## Build it from a clone

```bash
npm install                # once: the engine and dashboard
npm run desktop:install    # once: Electron and the packager, in desktop/
npm run desktop:build      # makes desktop/out/Masna-darwin-arm64/Masna.app
open desktop/out/Masna-darwin-arm64/Masna.app
```

`npm run desktop:start` opens it without packaging, and `-- --skip-engine` after either command keeps
the engine and dashboard of the last build. `npm run desktop:dmg` then makes the `.dmg`, and
`npm run desktop:check` opens the app from it on an empty Masna folder and quits it again. An app you
built yourself opens without the Privacy & Security steps.

## Which Masna it shows

- One that already runs, from `masna serve` or Docker: the app joins it, and quitting leaves it running.
- Otherwise the app starts its own, on this computer only. It uses port 4600, or a free port when
  another program has that one. Quitting stops it, along with the agents' containers; a task that was
  in the middle of a step does that step again next time.

Masna's data is in `~/.masna`. To use another folder, choose **Masna > Choose Masna Folder…** and pick
the folder that holds your `.masna`. One Masna folder runs one engine: a second `masna serve` on the
same folder says where the first one is and stops.

Closing the window leaves Masna working in the menu bar; its icon there, or the Dock icon, opens the
window again.

## The menu bar

macOS hides icons when the bar is full, first behind the notch. **Notifications** and **Start at Login**
are in the **Masna** menu too, at the top left of the screen.

The number beside the icon counts what waits for you: a plan to approve, a stuck task, a PR to look at.
The menu names each one and opens it, says which agents work now, and can:

- **Stop Auto-Merging** in every project at once, the same switch as `masna kill on`. Resuming asks first.
- turn **Notifications** off. Each thing that starts waiting is announced once, unless you are looking
  at Masna already. macOS may refuse notifications while the app has no Apple signature; the menu
  shows the same.
- **Start at Login**, which starts Masna in the menu bar without its window.

While an agent works, the Mac does not go to sleep by itself (closing the lid still does it), and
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
`Masna.app/Contents/Resources/engine`, and adds the small shell in `desktop/src/`. The engine runs on
Electron's Node in a process of its own. The shell's logic is tested by `test/desktop.test.ts`; only
`desktop/src/main.ts` needs Electron.
