"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Copy, Minus, Square, X } from "lucide-react";

function subscribeToDesktopApp() {
  return () => {};
}

function getDesktopAppSnapshot() {
  const desktopApp = window.desktopApp;
  return Boolean(
    desktopApp &&
    typeof desktopApp.minimize === "function" &&
    typeof desktopApp.toggleMaximize === "function" &&
    typeof desktopApp.close === "function" &&
    typeof desktopApp.isMaximized === "function" &&
    typeof desktopApp.onMaximizedChange === "function",
  );
}

function getServerDesktopAppSnapshot() {
  return false;
}

export function DesktopTitleBar() {
  const isDesktopApp = useSyncExternalStore(
    subscribeToDesktopApp,
    getDesktopAppSnapshot,
    getServerDesktopAppSnapshot,
  );
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    const desktopApp = window.desktopApp;
    if (
      !desktopApp ||
      typeof desktopApp.onMaximizedChange !== "function" ||
      typeof desktopApp.isMaximized !== "function"
    ) return;

    document.body.classList.add("electron-window");
    const unsubscribe = desktopApp.onMaximizedChange(setIsMaximized);
    desktopApp.isMaximized().then(setIsMaximized).catch((error: unknown) => {
      console.error("Unable to read desktop window state:", error);
    });

    return () => {
      unsubscribe();
      document.body.classList.remove("electron-window");
    };
  }, []);

  if (!isDesktopApp) return null;

  async function runWindowAction(action: () => Promise<unknown>) {
    try {
      await action();
    } catch (error) {
      console.error("Unable to control the desktop window:", error);
    }
  }

  function toggleMaximize() {
    const desktopApp = window.desktopApp;
    if (desktopApp) void runWindowAction(desktopApp.toggleMaximize);
  }

  return (
    <header
      className="desktop-titlebar"
      aria-label="La Milano Attendance window controls"
      onDoubleClick={(event) => {
        if (event.target instanceof Element && event.target.closest("button")) return;
        toggleMaximize();
      }}
    >
      <div className="desktop-titlebar-brand">
        <span className="desktop-titlebar-mark" aria-hidden="true">LM</span>
        <span className="desktop-titlebar-name">LA MILANO</span>
        <span className="desktop-titlebar-divider" aria-hidden="true" />
        <span className="desktop-titlebar-subtitle">ATTENDANCE MANAGEMENT SYSTEM</span>
      </div>
      <div className="desktop-titlebar-controls">
        <button
          className="desktop-titlebar-button"
          type="button"
          aria-label="Minimize window"
          title="Minimize"
          onClick={() => {
            const desktopApp = window.desktopApp;
            if (desktopApp) void runWindowAction(desktopApp.minimize);
          }}
        >
          <Minus size={15} strokeWidth={1.7} />
        </button>
        <button
          className="desktop-titlebar-button"
          type="button"
          aria-label={isMaximized ? "Restore window" : "Maximize window"}
          title={isMaximized ? "Restore" : "Maximize"}
          onClick={toggleMaximize}
        >
          {isMaximized ? (
            <Copy size={13} strokeWidth={1.6} />
          ) : (
            <Square size={13} strokeWidth={1.6} />
          )}
        </button>
        <button
          className="desktop-titlebar-button desktop-titlebar-close"
          type="button"
          aria-label="Hide window to tray"
          title="Hide to tray"
          onClick={() => {
            const desktopApp = window.desktopApp;
            if (desktopApp) void runWindowAction(desktopApp.close);
          }}
        >
          <X size={16} strokeWidth={1.8} />
        </button>
      </div>
    </header>
  );
}
