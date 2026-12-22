# La Milano Attendance Windows Desktop App

This repository packages the existing La Milano Attendance website as a Windows
desktop application with Electron. The desktop app is a shell around the hosted
Next.js site, so normal web deployments do not require rebuilding or
reinstalling the Windows app.

## Desktop requirements

- Windows 10 or newer, x64
- Node.js 22 or newer and npm
- HTTPS access to the hosted La Milano Attendance website
- Access to publish GitHub Releases for the configured `officelamilano-oss/lmattandance` repository

The Electron approach was selected because the existing application is a
web-based Next.js project and Electron provides a Windows installer, native
window controls, tray behavior, and electron-builder update support without
changing the website.

## Folder structure

```text
electron/
  package.json      Electron packaged-app manifest
  config.json       Hosted HTTPS website URL
  main.cjs          Window, permissions, tray, sync, and updater behavior
  preload.cjs       Restricted preload bridge
  offline.html      Offline fallback screen
  offline.js        Offline retry behavior
  icon.ico          Application and installer icon
```

Do not place database credentials, auth secrets, passwords, or environment
values in `electron/config.json`, source control, logs, or installer packages.
Keep `.env` and `.env.local` local and server-side.

## Repository setup

Install project dependencies before starting or building the desktop app:

```powershell
npm install
```

For normal website development:

```powershell
npm run dev
```

For the hosted Next.js production build:

```powershell
npm run build:web
npm run start:web
```

The desktop build must not replace or break the existing web build. It uses
separate Electron and installer commands.

## Run the desktop app

```powershell
npm start
```

`npm start` opens the configured hosted site in the development Electron shell.
The desktop updater is disabled for local development runs.

The app uses a branded title bar with minimize, maximize/restore, and close
controls. Closing the window hides the app in the system tray. **Quit** in the
tray menu fully exits the app and allows a downloaded application update to be
installed. The tray menu also controls launch at startup.

The hosted site can be refreshed separately from application updates. Website
changes published by Vercel or another host appear in the desktop shell without
rebuilding the `.exe`.

## Build the Windows installer

Build the installer on Windows:

```powershell
npm run build:desktop
```

The generated x64 NSIS installer is written to `dist-electron/`. The installer:

- Allows choosing an installation folder
- Creates a Start menu shortcut
- Asks whether to create a desktop shortcut
- Leaves the app installed normally even when the user declines the desktop shortcut
- Preserves existing application user data and settings during update or uninstall

Use `npm run build:desktop` only for the Electron installer. Use
`npm run build` or `npm run build:web` for the Next.js website.

## Configure the hosted website

Edit only the `siteUrl` value in `electron/config.json`:

```json
{
  "siteUrl": "https://your-hosted-domain.example"
}
```

The URL must use HTTPS and belong to the organization. Changing the hosted
website URL requires rebuilding and reinstalling the desktop shell.

The application update repository is configured in the root `package.json`
under `build.publish`. It is separate from the hosted website URL.

## Automatic updates

GitHub Releases and electron-builder's secure updater provide desktop
application updates. The installed app:

- Checks for updates at startup
- Checks again every 15 minutes
- Downloads update packages in the background
- Applies a downloaded update when the app is fully quit
- Reopens the app after the installer completes

Closing the window only hides the app in the tray and does not install an
downloaded update.

The application source must not be pulled with Git at runtime, and the desktop
app must not update itself by copying source files or secrets.

## GitHub Actions release workflow

The `.github/workflows/desktop-release.yml` workflow builds and publishes:

- A Windows x64 NSIS installer
- `latest.yml`
- electron-builder update metadata and package files

The workflow supports:

- Pushes to `main`
- Pushes to `roshan-work`
- Manual workflow dispatch

Repository **Settings → Actions → General → Workflow permissions** must allow
the workflow `GITHUB_TOKEN` to write repository contents. No personal token or
secret should be committed to the repository.

Every workflow run produces a versioned patch release for the CI build. The
workflow version change is build-only and is not committed back to the source
branch.

Publish the first GitHub Release before expecting an installed copy to find
and download updates.

## Security and permissions

- Only the configured HTTPS origin may use camera, microphone, notifications,
  and screen capture inside the app.
- External web links open in the user's default browser.
- Electron context isolation and sandboxing stay enabled.
- Node integration remains disabled.
- The preload bridge exposes only the approved offline retry, window-control,
  and sync actions.
- Developer tools and Inspect remain disabled in packaged production builds.
- Existing local Electron and website user data are not deleted by update or
  uninstall operations.

## Validation

Run the relevant checks after desktop or website changes:

```powershell
npm test
npm run lint
npm run build:web
npm run build:desktop
```

Before a GitHub push or Release publication, review and test the generated
installer in `dist-electron/`. Do not push commits or publish releases unless
the user explicitly approves it.
