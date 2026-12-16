# La Milano Attendance Windows Desktop App

The Electron app is a small desktop shell around the hosted site. It does not
bundle the Next.js website, so website deployments are visible without
rebuilding or reinstalling the desktop app.

## Requirements

- Windows 10 or later (64-bit)
- Node.js 22 or later and npm
- Access to the `officelamilano-oss/lmattandance` GitHub repository to publish
  auto-updates

## Folder structure

```text
electron/
  package.json      Minimal packaged app manifest (no website dependencies)
  config.json       Hosted website URL
  main.cjs          Window, permissions, tray, updates, and startup behavior
  preload.cjs       Restricted bridge for the offline-page retry button
  offline.html      Offline fallback screen
  offline.js        Offline retry button
  icon.ico          Windows app and installer icon made from public/logo.png
```

## Install and test

From the repository root, install the dependencies and start the desktop app:

```powershell
npm install
npm start
```

`npm start` opens the hosted site in the Electron window. For normal website
development, use `npm run dev`; for the Next.js production build and server,
use `npm run build:web` and `npm run start:web`.

The app asks for camera and microphone permission on the hosted site. Screen
sharing displays a native chooser so the user selects a screen or window.
Close the window to keep the app in the system tray; choose **Quit** to exit.
The tray menu's **Launch at startup** checkbox controls Windows auto-launch.

## Build the Windows installer

Run the build on Windows:

```powershell
npm run build:desktop
```

The x64 NSIS installer is written to `dist-electron/`. It supports choosing an
installation folder, creates a Start menu shortcut, and asks whether to add a
desktop shortcut.

Use `npm run build` (or `npm run build:web`) for the hosted Next.js website.
Use `npm run build:desktop` only for the Windows installer.

To change the hosted website, edit `siteUrl` in `electron/config.json`, then
build a new installer. Keep it on HTTPS and on a domain you control. The GitHub
update repository is configured in the root `package.json`'s `build.publish`
section.

## Automatic GitHub Releases and updates

The `.github/workflows/desktop-release.yml` workflow builds a Windows installer
and publishes a versioned GitHub Release for every push to `main` or the
current `roshan-work` branch. It also supports manual runs from the GitHub
Actions tab. Each workflow run gets a unique patch version in the `0.1.x`
series; this version change exists only in the CI build and is not committed
back to the source branch.

Allow the repository's `GITHUB_TOKEN` to write repository contents under
**Settings → Actions → General → Workflow permissions**. The workflow uses
that token to publish the installer, `latest.yml`, and update package files.
No personal token needs to be stored in the repository.

Installed apps check for updates at startup and every 15 minutes, then download
new versions in the background. To install a downloaded update, choose **Quit**
from the tray menu; the installer applies it and reopens the app. Closing the
window only hides the app in the tray, so it does not install the update yet.
Updates are disabled for `npm start` development runs. Publish the first GitHub
Release before expecting installed copies to update.

Website-only changes deploy through the hosted website and show up in the
desktop app without an app release or reinstall. For application source changes
that are deployed by Vercel, no new `.exe` is required. The GitHub workflow
creates a new `.exe` release for every push to `main`, including wrapper,
configuration, dependency, and website-source changes.

## Security notes

Only the configured HTTPS site origin is allowed to use camera, microphone,
notifications, and screen capture or navigate inside the app. Other web links
open in the default browser. Electron context isolation and sandboxing are
enabled, Node integration is disabled, and the preload exposes only the
offline retry, custom window controls, and app-sync actions. Do not put
credentials or secrets in `config.json`.
