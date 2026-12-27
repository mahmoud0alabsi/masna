---
title: Uninstall
description: "Remove Masna, and what it added to your repos."
---

Do these in order. The first step matters most.

## 1. Release your repositories

- **Remove the `masna/gate` required check** from the branch rules on GitHub, if you used `enforce`
  mode. Nothing else posts it, so pull requests would wait for ever.
- Finish or close the pull requests Masna opened.
- Uninstall the GitHub App under **Settings > Applications** on GitHub, then delete it under
  **Settings > Developer settings > GitHub Apps**.
- Revoke the Linear key or board token, if you made one.

The `.masna/` folder and `MASNA.md` in your repo do no harm. Delete them in a pull request if you like.
The `masna/proof` branch holds the screenshots shown in old pull requests: deleting it breaks those
pictures.

## 2. Remove the program

| How you installed it | Remove it with |
|---|---|
| Mac app | In the app, turn **Start at Login** off and quit from the menu bar icon. Then drag Masna from Applications to the Trash. |
| Linux app | Turn **Start at Login** off, quit, then `sudo apt remove masna-desktop` |
| Windows app | Turn **Start at Login** off, quit, then **Settings > Apps**, Masna, Uninstall |
| npm | `npm uninstall -g @masna-dev/cli` |
| Docker | `docker compose down`, then `docker image rm ghcr.io/mahmoud0alabsi/masna` |
| Clone | `npm unlink -g @masna-dev/cli`, then delete the folder |

## 3. Delete your data

This removes your settings, keys, history and working copies for good.

```bash
rm -rf ~/.masna
```

On Windows, delete the `.masna` folder in your user folder. If you set `MASNA_HOME`, delete that folder
instead.

The desktop app also keeps its own window settings and log:

| System | Folders |
|---|---|
| Mac | `~/Library/Application Support/Masna` and `~/Library/Logs/Masna` |
| Linux | `~/.config/Masna` |
| Windows | `%APPDATA%\Masna` |

## 4. Free the Docker space

```bash
docker image rm $(docker image ls -q masna-agent)   # the agents' images
docker image rm $(docker image ls -q masna/act)     # local CI, if you used it
docker volume rm masna-act-cache                    # local CI's cache
```

Masna also pulls public images, such as the language base images and Playwright for screenshots. Other
projects may use them, so remove them only if you know they are not needed.
