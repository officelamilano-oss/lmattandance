export type DesktopSyncStatus =
  | { status: "idle" | "checking" | "up-to-date" | "website-refreshed" }
  | { status: "downloading" | "downloaded"; version?: string; percent?: number }
  | { status: "error" };

type DesktopAppApi = {
  retryConnection: () => Promise<void>;
  minimize: () => Promise<void>;
  toggleMaximize: () => Promise<boolean>;
  close: () => Promise<void>;
  isMaximized: () => Promise<boolean>;
  onMaximizedChange: (callback: (isMaximized: boolean) => void) => () => void;
  syncLatest: () => Promise<DesktopSyncStatus>;
  getSyncStatus: () => Promise<DesktopSyncStatus>;
  onSyncStatus: (callback: (status: DesktopSyncStatus) => void) => () => void;
};

declare global {
  interface Window {
    desktopApp?: DesktopAppApi;
  }
}

export {};
