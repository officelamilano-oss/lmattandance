/* eslint-disable @typescript-eslint/no-require-imports */
const { app, BrowserWindow, desktopCapturer, dialog, ipcMain, Menu, nativeImage, session, shell, Tray } = require("electron");
const { autoUpdater } = require("electron-updater");
const path = require("node:path");
const config = require("./config.json");

const siteUrl = new URL(config.siteUrl);
if (siteUrl.protocol !== "https:" || siteUrl.username || siteUrl.password) {
  throw new Error("electron/config.json must contain a valid HTTPS site URL.");
}
const siteOrigin = siteUrl.origin;
const iconPath = path.join(__dirname, "icon-red.ico");
const offlinePagePath = path.join(__dirname, "offline.html");
const updateCheckIntervalMs = 15 * 60 * 1000;
const gotSingleInstanceLock = app.requestSingleInstanceLock();

let mainWindow;
let tray;
let isQuitting = false;
let isShowingOfflinePage = false;
let loadAttempt = 0;
let updateCheckInProgress = false;
let updateStatus = { status: "idle" };
const repairMode = process.argv.includes("--repair");

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.setAppUserModelId("com.lamilano.attendance");

  app.on("second-instance", () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    resetMainWindowToHome(true);
  });

  app.on("before-quit", () => {
    isQuitting = true;
  });

  ipcMain.handle("desktop:retry-connection", () => {
    loadSite();
  });
  ipcMain.handle("desktop:window:minimize", () => {
    getMainWindow().minimize();
  });
  ipcMain.handle("desktop:window:toggle-maximize", () => {
    const window = getMainWindow();
    if (window.isMaximized()) {
      window.unmaximize();
    } else {
      window.maximize();
    }
    return window.isMaximized();
  });
  ipcMain.handle("desktop:window:close", () => {
    getMainWindow().close();
  });
  ipcMain.handle("desktop:window:is-maximized", () => {
    return getMainWindow().isMaximized();
  });
  ipcMain.handle("desktop:get-sync-status", () => updateStatus);
  ipcMain.handle("desktop:sync-latest", async () => {
    const window = getMainWindow();
    if (!isTrustedUrl(window.webContents.getURL())) {
      throw new Error("Sync is only available from the trusted attendance site.");
    }

    window.webContents.reloadIgnoringCache();
    if (!app.isPackaged) {
      return publishUpdateStatus({ status: "website-refreshed" });
    }

    return checkForDesktopUpdates();
  });

  app.whenReady().then(() => {
    configurePermissions();
    configureScreenSharing();
    createTray();
    createMainWindow();
    checkForUpdates();
    if (repairMode) {
      void runRepairCheck();
    }
  }).catch((error) => {
    console.error("Unable to start the desktop app:", error);
    app.quit();
  });

  app.on("window-all-closed", () => {
    if (isQuitting) app.quit();
  });
}

function isTrustedUrl(candidate) {
  try {
    return new URL(candidate).origin === siteOrigin;
  } catch {
    return false;
  }
}

function openExternalUrl(candidate) {
  let url;
  try {
    url = new URL(candidate);
  } catch {
    return;
  }

  if (!["http:", "https:", "mailto:", "tel:"].includes(url.protocol)) return;
  shell.openExternal(url.href).catch((error) => {
    console.error("Unable to open external link:", error);
  });
}

function configurePermissions() {
  const defaultSession = session.defaultSession;
  defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const origin = details.securityOrigin || details.requestingUrl || webContents.getURL();
    const allowedPermissions = ["media", "notifications", "display-capture"];
    callback(isTrustedUrl(origin) && allowedPermissions.includes(permission));
  });
  defaultSession.setPermissionCheckHandler((_webContents, permission, origin) => {
    const allowedPermissions = ["media", "notifications", "display-capture"];
    return isTrustedUrl(origin) && allowedPermissions.includes(permission);
  });
}

function configureScreenSharing() {
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    if (!isTrustedUrl(request.securityOrigin)) {
      callback({});
      return;
    }

    try {
      const sources = await desktopCapturer.getSources({
        types: ["screen", "window"],
        fetchWindowIcons: false
      });
      if (sources.length === 0 || !mainWindow || mainWindow.isDestroyed()) {
        callback({});
        return;
      }

      const cancelId = sources.length;
      const { response } = await dialog.showMessageBox(mainWindow, {
        type: "question",
        title: "Share your screen",
        message: "Choose the screen or window to share:",
        buttons: [...sources.map((source) => source.name), "Cancel"],
        cancelId,
        defaultId: 0,
        noLink: true
      });

      if (response === cancelId) {
        callback({});
        return;
      }

      callback({
        video: sources[response],
        ...(request.audioRequested ? { audio: "loopback" } : {})
      });
    } catch (error) {
      console.error("Unable to start screen sharing:", error);
      callback({});
    }
  });
}

function getMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    throw new Error("The desktop window is not available.");
  }
  return mainWindow;
}

function resetMainWindowToHome(showWindow = false) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  loadSite(siteUrl.href);
  if (showWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
}

function createTray() {
  const icon = nativeImage.createFromPath(iconPath);
  tray = new Tray(icon);
  tray.setToolTip("La Milano Attendance");
  tray.on("double-click", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
    }
  });
  updateTrayMenu();
}

function updateTrayMenu() {
  const launchAtStartup = app.getLoginItemSettings().openAtLogin;
  const menu = Menu.buildFromTemplate([
    {
      label: "Open",
      click: () => {
        resetMainWindowToHome(true);
      }
    },
    {
      label: "Launch at startup",
      type: "checkbox",
      checked: launchAtStartup,
      click: (item) => {
        app.setLoginItemSettings({ openAtLogin: item.checked });
        updateTrayMenu();
      }
    },
    { type: "separator" },
    {
      label: "Quit",
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]);
  tray.setContextMenu(menu);
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1000,
    minHeight: 600,
    frame: false,
    icon: iconPath,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.setMenuBarVisibility(false);
  const notifyWindowState = () => {
    if (!mainWindow.isDestroyed()) {
      mainWindow.webContents.send("desktop:window-state", mainWindow.isMaximized());
    }
  };
  mainWindow.on("maximize", notifyWindowState);
  mainWindow.on("unmaximize", notifyWindowState);

  mainWindow.on("close", (event) => {
    if (isQuitting) return;
    event.preventDefault();
    mainWindow.hide();
    loadSite(siteUrl.href);
  });

  mainWindow.webContents.on("before-input-event", (event, input) => {
    if (!app.isPackaged) return;
    const devToolsShortcut =
      input.key === "F12" ||
      (input.control && input.shift && input.key.toLowerCase() === "i") ||
      (input.control && input.shift && input.key.toLowerCase() === "j");
    if (devToolsShortcut) event.preventDefault();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isTrustedUrl(url)) {
      loadSite(url);
    } else {
      openExternalUrl(url);
    }
    return { action: "deny" };
  });

  const handleNavigation = (event, url) => {
    if (isTrustedUrl(url)) return;
    event.preventDefault();
    openExternalUrl(url);
  };
  mainWindow.webContents.on("will-navigate", handleNavigation);
  mainWindow.webContents.on("will-redirect", handleNavigation);
  mainWindow.webContents.on("did-fail-load", (_event, errorCode, errorDescription, _url, isMainFrame) => {
    if (!isMainFrame || errorCode === -3 || isShowingOfflinePage) return;
    showOfflinePage(new Error(`${errorDescription} (${errorCode})`));
  });

  loadSite();
}

function loadSite(url = siteUrl.href) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const attempt = ++loadAttempt;
  isShowingOfflinePage = false;
  mainWindow.loadURL(url).catch((error) => {
    if (attempt === loadAttempt) showOfflinePage(error);
  });
}

function showOfflinePage(error) {
  if (!mainWindow || mainWindow.isDestroyed() || isShowingOfflinePage) return;
  isShowingOfflinePage = true;
  console.error("Unable to load the hosted website:", error);
  mainWindow.loadFile(offlinePagePath).catch((loadError) => {
    console.error("Unable to display the offline page:", loadError);
  });
}

function checkForUpdates() {
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on("error", (error) => {
    console.error("Desktop update check failed:", error);
    publishUpdateStatus({ status: "error" });
  });
  autoUpdater.on("update-available", (info) => {
    publishUpdateStatus({ status: "downloading", version: info.version });
  });
  autoUpdater.on("update-not-available", () => {
    publishUpdateStatus({ status: "up-to-date" });
  });
  autoUpdater.on("download-progress", (progress) => {
    publishUpdateStatus({
      status: "downloading",
      percent: progress.percent
    });
  });
  autoUpdater.on("update-downloaded", (info) => {
    console.info(`Version ${info.version} is ready and will install when the app quits.`);
    publishUpdateStatus({ status: "downloaded", version: info.version });
    if (repairMode) {
      setImmediate(() => autoUpdater.quitAndInstall(false, true));
    }
  });

  const check = () => {
    checkForDesktopUpdates().catch((error) => {
      console.error("Unable to check for desktop updates:", error);
    });
  };

  check();
  const updateCheckTimer = setInterval(check, updateCheckIntervalMs);
  updateCheckTimer.unref();
}

async function checkForDesktopUpdates() {
  if (!app.isPackaged) return publishUpdateStatus({ status: "website-refreshed" });
  if (updateCheckInProgress) return updateStatus;

  updateCheckInProgress = true;
  publishUpdateStatus({ status: "checking" });
  try {
    const result = await autoUpdater.checkForUpdates();
    if (result && !result.isUpdateAvailable) {
      publishUpdateStatus({ status: "up-to-date" });
    }
    return updateStatus;
  } catch (error) {
    console.error("Unable to check for desktop updates:", error);
    publishUpdateStatus({ status: "error" });
    return updateStatus;
  } finally {
    updateCheckInProgress = false;
  }
}

async function runRepairCheck() {
  try {
    const status = await checkForDesktopUpdates();
    if (status.status === "up-to-date" || status.status === "website-refreshed") {
      await dialog.showMessageBox(mainWindow, {
        type: "info",
        title: "Repair La Milano Attendance",
        message: "The app installation is ready.",
        detail: "No new desktop update was needed. The app has been reopened on the main page.",
        buttons: ["OK"],
        noLink: true
      });
    }
  } catch (error) {
    console.error("Repair check failed:", error);
  }
}

function publishUpdateStatus(status) {
  updateStatus = status;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("desktop:sync-status", status);
  }
  return status;
}
