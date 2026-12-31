---
title: New versions
description: "How Masna tells you, and how to update."
---

## What is new

After an update, a **New in X.Y.Z** card shows at the bottom of the dashboard's sidebar. Click it to
read what changed. **What's new**, in the menu behind your name, opens it again. Every release is in the
[changelog](https://mahmoud0alabsi.github.io/masna/changelog).

## The desktop app

The app asks GitHub once a day for the newest release. When there is one, it downloads it, checks it
against the file GitHub has (SHA-256), and says that it is ready. Click **Restart to Update**, in that
message or in the menu of its icon. **Masna > Check for Updates…** asks now. If an agent is working,
the update waits until it has finished. Your projects and settings are in the Masna folder and stay.

- **Mac**: Masna swaps itself for the new version and opens again, without the Privacy & Security
  steps. If the new version does not start, the one you had comes back. macOS may ask you again for
  permissions you gave before, because the app has no Apple signature.
- **Linux**: Linux asks for your password, to install the new `.deb`.
- **Windows**: the new installer runs without questions and opens Masna again.

A copy the app cannot replace (run from the `.dmg`, from a folder you may not write to, under another
name, or built from a clone) shows **Get Masna X.Y.Z…** instead: download the new one and install it
as you did the first time. So does a version that did not install or start when the app tried.
`MASNA_NO_UPDATE_CHECK=1` turns the daily check off.
