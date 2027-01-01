"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { signOut } from "next-auth/react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Activity, ArrowRight, Banknote, Bell, BookOpen, Building2, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, ClipboardList, FileSpreadsheet, FileText, House, LayoutDashboard, LogOut, Menu, Moon, Receipt, RefreshCw, ScanFace, Settings2, ShieldCheck, Sun, Users, Wallet, X, HandCoins, Shirt } from "lucide-react";
import type { Permission, UserRole } from "@/lib/models";
import type { AdvanceView, WorkspaceData } from "@/lib/ui-types";
import type { DesktopSyncStatus } from "@/types/desktop-app";
import { clientRequestCache } from "@/lib/client-request-cache";
import {
  allPermissionValues,
  canViewNotes,
} from "@/lib/access-control";

type AppNotification = {
  id: string;
  title: string;
  detail: string;
  href: string;
  action: string;
  icon: "attendance" | "advance" | "employee";
  advance?: AdvanceView;
};

const navigation: Array<{ href: string; label: string; sidebarLabel?: string; icon: typeof LayoutDashboard; permission?: Permission; mainAdminOnly?: boolean; always?: boolean; hiddenByPermission?: Permission }> = [
  { href: "/", label: "Dashboard", icon: House, permission: "dashboard.read" },
  { href: "/attendance", label: "Attendance", icon: CalendarDays, permission: "attendance.read" },
  { href: "/kiosk", label: "Face Attendance Kiosk", sidebarLabel: "Face Attendance", icon: ScanFace, permission: "attendance.write" },
  { href: "/salary", label: "Monthly salary", icon: Banknote, permission: "salary.read" },
  { href: "/uniform-deductions", label: "Uniform deduction", icon: Shirt, permission: "uniforms.manage" },
  { href: "/employees", label: "Employees", icon: Users, permission: "employees.read" },
  { href: "/advances", label: "Advances", icon: Wallet, permission: "advances.read" },
  { href: "/loans", label: "Loans", icon: HandCoins, permission: "salary.read", mainAdminOnly: true },
  { href: "/outlets", label: "Outlets", icon: Building2, permission: "outlets.manage" },
  { href: "/access", label: "User management", icon: ShieldCheck, permission: "access.manage" },
  { href: "/reports", label: "Reports & exports", icon: FileSpreadsheet, permission: "reports.export" },
  { href: "/face-log", label: "Face Attendance Reports", icon: Activity, permission: "face.reports.read" },
  { href: "/vouchers", label: "My vouchers", icon: Receipt, permission: "voucher.read" },
  { href: "/vouchers/new", label: "Create voucher", icon: Receipt, permission: "voucher.create" },
  { href: "/admin/vouchers", label: "Voucher approvals", icon: Receipt, permission: "voucher.approve", mainAdminOnly: true },
  { href: "/active-logs", label: "Active logs", icon: ClipboardList, permission: "audit.read" },
  { href: "/settings", label: "Settings", icon: Settings2, permission: "settings.manage" },
  { href: "/notes", label: "Notes", icon: FileText, always: true, hiddenByPermission: "notes.hide" },
  { href: "/about", label: "About Us", icon: BookOpen, permission: "about.read" },
];

function subscribeToUiPreferences(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener("workspace-ui-preference-change", onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener("workspace-ui-preference-change", onChange);
  };
}

function getDarkModeSnapshot() {
  return window.localStorage.getItem("workspace-theme") === "dark";
}

function getSidebarCollapsedSnapshot() {
  return window.localStorage.getItem("workspace-sidebar-collapsed") === "true";
}

function getUiPreferenceServerSnapshot() {
  return false;
}

function updateUiPreference(key: string, value: string) {
  window.localStorage.setItem(key, value);
  window.dispatchEvent(new Event("workspace-ui-preference-change"));
}

export function AppShell({ children, user }: { children: React.ReactNode; user: { name: string; email: string; role: UserRole; permissions: Permission[] } }) {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [permissions, setPermissions] = useState(user.permissions);
  const darkMode = useSyncExternalStore(
    subscribeToUiPreferences,
    getDarkModeSnapshot,
    getUiPreferenceServerSnapshot,
  );
  const sidebarCollapsed = useSyncExternalStore(
    subscribeToUiPreferences,
    getSidebarCollapsedSnapshot,
    getUiPreferenceServerSnapshot,
  );
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [dismissedNotifications, setDismissedNotifications] = useState<string[]>([]);
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const [notificationError, setNotificationError] = useState("");
  const [syncStatus, setSyncStatus] = useState<DesktopSyncStatus>({ status: "idle" });
  const notificationsLoaded = useRef(false);
  const notificationRequestActive = useRef(false);
  const cacheUserEmail = useRef(user.email);
  const sidebarProfileMenuRef = useRef<HTMLDetailsElement>(null);
  const canReadDashboard = permissions.includes("dashboard.read");
  const canReadAdvances = permissions.includes("advances.read");
  useEffect(() => {
    let active = true;
    let requestActive = false;
    const allowedPermissions = new Set<string>(allPermissionValues);
    const refreshPermissions = async () => {
      if (requestActive) return;
      requestActive = true;
      try {
        const response = await fetch("/api/session/permissions", {
          cache: "no-store",
        });
        if (response.status === 401) return;
        if (!response.ok)
          throw new Error("Unable to refresh account permissions.");
        const payload = (await response.json()) as { permissions?: unknown };
        const receivedPermissions = payload.permissions;
        if (!Array.isArray(receivedPermissions))
          throw new Error("The server returned invalid account permissions.");
        const validatedPermissions = receivedPermissions.filter(
          (permission): permission is Permission =>
            typeof permission === "string" &&
            allowedPermissions.has(permission),
        );
        if (validatedPermissions.length !== receivedPermissions.length)
          throw new Error("The server returned invalid account permissions.");
        if (active)
          setPermissions((current) =>
            current.length === validatedPermissions.length &&
            current.every(
              (permission, index) =>
                permission === validatedPermissions[index],
            )
              ? current
              : validatedPermissions,
          );
      } catch (error) {
        console.error("Unable to refresh account permissions.", error);
      } finally {
        requestActive = false;
      }
    };
    const handleFocus = () => void refreshPermissions();
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") handleFocus();
    };
    void refreshPermissions();
    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    const interval = window.setInterval(handleFocus, 30_000);
    return () => {
      active = false;
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.clearInterval(interval);
    };
  }, [user.email]);
  useEffect(() => {
    if (
      pathname === "/notes" &&
      !canViewNotes(user.role, permissions)
    )
      router.replace("/unauthorized");
  }, [pathname, permissions, router, user.role]);
  useEffect(() => {
    if (cacheUserEmail.current === user.email) return;
    clientRequestCache.clear();
    cacheUserEmail.current = user.email;
    notificationsLoaded.current = false;
    notificationRequestActive.current = false;
  }, [user.email]);
  useEffect(() => {
    const theme = darkMode ? "dark" : "light";
    document.documentElement.dataset.theme = theme;
  }, [darkMode]);
  useEffect(() => {
    const desktopApp = window.desktopApp;
    if (
      !desktopApp ||
      typeof desktopApp.getSyncStatus !== "function" ||
      typeof desktopApp.onSyncStatus !== "function"
    ) return;

    const unsubscribe = desktopApp.onSyncStatus(setSyncStatus);
    desktopApp.getSyncStatus().then(setSyncStatus).catch((error: unknown) => {
      console.error("Unable to read desktop sync status:", error);
    });
    return unsubscribe;
  }, []);
  useEffect(() => {
    function closeProfileMenuOnOutsidePointer(event: PointerEvent) {
      const menu = sidebarProfileMenuRef.current;
      if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) {
        menu.open = false;
      }
    }

    document.addEventListener("pointerdown", closeProfileMenuOnOutsidePointer);
    return () =>
      document.removeEventListener(
        "pointerdown",
        closeProfileMenuOnOutsidePointer,
      );
  }, []);
  function toggleSidebarCollapsed() {
    updateUiPreference(
      "workspace-sidebar-collapsed",
      String(!sidebarCollapsed),
    );
  }
  function handleSignOut() {
    clientRequestCache.clear();
    void signOut({ callbackUrl: "/login" });
  }
  async function handleSyncLatest() {
    const desktopApp = window.desktopApp;
    if (!desktopApp || typeof desktopApp.syncLatest !== "function") {
      window.location.reload();
      return;
    }

    setSyncStatus({ status: "checking" });
    try {
      setSyncStatus(await desktopApp.syncLatest());
    } catch (error) {
      console.error("Unable to sync the desktop app:", error);
      setSyncStatus({ status: "error" });
    }
  }
  const syncInProgress = syncStatus.status === "checking" || syncStatus.status === "downloading";
  const syncStatusText = (() => {
    switch (syncStatus.status) {
      case "checking":
        return "Refreshing site and checking for updates…";
      case "downloading":
        return syncStatus.percent === undefined
          ? `Downloading app update${syncStatus.version ? ` ${syncStatus.version}` : ""}…`
          : `Downloading app update… ${Math.round(syncStatus.percent)}%`;
      case "downloaded":
        return "Update ready. Quit from the tray to install.";
      case "up-to-date":
        return "Website refreshed; app is up to date.";
      case "website-refreshed":
        return "Website refreshed.";
      case "error":
        return "Could not check the desktop update. Try again.";
      default:
        return "Load the latest website and check app updates.";
    }
  })();
  const loadNotifications = useCallback(async () => {
    if (notificationsLoaded.current || notificationRequestActive.current) return;
    notificationRequestActive.current = true;
    setNotificationsLoading(true);
    setNotificationError("");
    try {
      const [dashboardResponse, advancesResponse] = await Promise.all([
        canReadDashboard
          ? fetch("/api/dashboard?parts=notifications", { cache: "no-store" })
          : Promise.resolve(null),
        canReadAdvances
          ? fetch("/api/advances?status=PENDING&pageSize=100", {
              cache: "no-store",
            })
          : Promise.resolve(null),
      ]);
      const nextNotifications: AppNotification[] = [];
      const errors: string[] = [];

      if (dashboardResponse) {
        const dashboard = (await dashboardResponse.json()) as WorkspaceData & {
          error?: string;
        };
        if (!dashboardResponse.ok) {
          errors.push(dashboard.error || "Unable to load attendance notifications.");
        } else {
          const today = dashboard.today ?? new Date().toISOString().slice(0, 10);
          const missingSubmissions = dashboard.metrics?.missingSubmissions ?? 0;
          if (missingSubmissions > 0) {
            nextNotifications.push({
              id: `missing-attendance:${today}`,
              title: `${missingSubmissions} outlet${missingSubmissions === 1 ? " has" : "s have"} not submitted attendance today`,
              detail: "Attendance submissions are still outstanding.",
              href: "/attendance",
              action: "Open attendance",
              icon: "attendance",
            });
          }
          for (const employee of dashboard.dashboardNotifications ?? []) {
            if (employee.status !== "A") continue;
            nextNotifications.push({
              id: `absent:${today}:${employee.employeeId}`,
              title: `${employee.employeeName} was marked absent today`,
              detail: `${employee.employeeCode}${employee.outletCode ? ` · ${employee.outletCode}` : ""}`,
              href: `/employees/${employee.employeeId}`,
              action: "View employee",
              icon: "employee",
            });
          }
        }
      }

      if (advancesResponse) {
        const advances = (await advancesResponse.json()) as {
          advances?: AdvanceView[];
          error?: string;
        };
        if (!advancesResponse.ok) {
          errors.push(advances.error || "Unable to load pending advance requests.");
        } else {
          for (const advance of advances.advances ?? []) {
            nextNotifications.push({
              id: `advance:${advance._id}`,
              title: "Advance request awaiting approval",
              detail: advance.employeeName || "Unknown employee",
              href: "/advances",
              action: "Open request",
              icon: "advance",
              advance,
            });
          }
        }
      }

      const storageKey = `dismissed-notifications:v2:${user.email}`;
      const dismissed = JSON.parse(
        window.localStorage.getItem(storageKey) ?? "[]",
      ) as string[];
      setDismissedNotifications(dismissed);
      setNotifications(nextNotifications);
      setNotificationError(errors.join(" "));
      notificationsLoaded.current = errors.length === 0;
    } catch (caught) {
      setNotificationError(
        caught instanceof Error
          ? caught.message
          : "Unable to load notifications.",
      );
    } finally {
      notificationRequestActive.current = false;
      setNotificationsLoading(false);
    }
  }, [canReadAdvances, canReadDashboard, user.email]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadNotifications();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadNotifications]);

  function dismissNotification(id: string) {
    const storageKey = `dismissed-notifications:v2:${user.email}`;
    const dismissed = new Set(dismissedNotifications);
    dismissed.add(id);
    const next = [...dismissed];
    window.localStorage.setItem(storageKey, JSON.stringify(next));
    setDismissedNotifications(next);
  }
  function clearAllNotifications() {
    const outstanding = notifications
      .filter((item) => !dismissedNotifications.includes(item.id))
      .map((item) => item.id);
    if (!outstanding.length) return;
    const storageKey = `dismissed-notifications:v2:${user.email}`;
    const next = [...new Set([...dismissedNotifications, ...outstanding])];
    window.localStorage.setItem(storageKey, JSON.stringify(next));
    setDismissedNotifications(next);
  }
  const items = navigation.filter((item) => {
    if (user.role === "MAIN_ADMIN") return item.href !== "/vouchers";
    if (item.mainAdminOnly) return false;
    if (
      item.hiddenByPermission === "notes.hide" &&
      !canViewNotes(user.role, permissions)
    )
      return false;
    return (
      item.always ||
      (item.permission !== undefined &&
        permissions.includes(item.permission))
    );
  });
  return (
    <div className={`app-frame${sidebarCollapsed ? " sidebar-is-collapsed" : ""}`}>
      <aside
        className={`sidebar${open ? " sidebar-open" : ""}`}
        data-collapsed={sidebarCollapsed}
      >
        <div className="brand-lockup">
          <Image
            className="brand-logo"
            src="/logo.png"
            alt="LA MILANO Pizzeria logo"
            width={768}
            height={785}
          />
          <div>
            <strong>LA MILANO</strong>
            <span>AMS powered by Roshan</span>
          </div>
        </div>
        <div className="sidebar-label">WORKSPACE</div>
        <nav className="nav-list" aria-label="Main navigation">
          {items.map(({ href, label, sidebarLabel, icon: Icon }) => {
            const hasMoreSpecificMatch = navigation.some(
              (item) =>
                item.href !== href &&
                item.href.startsWith(`${href}/`) &&
                pathname.startsWith(item.href),
            );
            const active =
              href === "/"
                ? pathname === href
                : pathname === href ||
                  (pathname.startsWith(`${href}/`) && !hasMoreSpecificMatch);
            const navLabel = sidebarLabel ?? label;
            return (
              <Link
                key={href}
                href={href}
                title={sidebarCollapsed ? navLabel : undefined}
                aria-label={navLabel}
                onClick={() => setOpen(false)}
                className={`nav-link ${active ? "nav-active" : ""} ${href === "/about" ? "nav-link-about" : ""}`}
              >
                <Icon size={18} strokeWidth={1.8} />
                <span>{navLabel}</span>
                {active && <i />}
              </Link>
            );
          })}
        </nav>
        <div className="sidebar-bottom">
          <div className="system-status">
            <span className="status-dot" /> Workspace secured
          </div>
          <div className="sidebar-collapse-row">
            <button
              type="button"
              className="sidebar-collapse-button"
              aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-expanded={!sidebarCollapsed}
              title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              onClick={toggleSidebarCollapsed}
            >
              {sidebarCollapsed ? (
                <ChevronRight size={17} />
              ) : (
                <ChevronLeft size={17} />
              )}
              <span>Collapse</span>
            </button>
          </div>
          <details className="sidebar-profile-menu" ref={sidebarProfileMenuRef}>
            <summary className="user-block" aria-label="Open account menu">
              <span className="avatar">
                {user.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="user-info">
                <strong>{user.name}</strong>
                <span>{user.role.replaceAll("_", " ")}</span>
              </span>
              <ChevronDown className="sidebar-profile-chevron" size={15} />
            </summary>
            <div className="sidebar-profile-popover">
              <div className="sidebar-appearance">
                <div>
                  <strong>Appearance</strong>
                  <span>Toggle light / dark mode</span>
                </div>
                <button
                  type="button"
                  className="sidebar-theme-button"
                  aria-label={darkMode ? "Switch to light mode" : "Switch to dark mode"}
                  title={darkMode ? "Switch to light mode" : "Switch to dark mode"}
                  onClick={() =>
                    updateUiPreference(
                      "workspace-theme",
                      darkMode ? "light" : "dark",
                    )
                  }
                >
                  {darkMode ? <Sun size={19} /> : <Moon size={19} />}
                </button>
              </div>
              <button
                type="button"
                className="sidebar-sync-button"
                onClick={() => void handleSyncLatest()}
                disabled={syncInProgress}
              >
                <RefreshCw className={syncInProgress ? "sidebar-sync-icon is-spinning" : "sidebar-sync-icon"} size={16} />
                <span>{syncInProgress ? "Syncing…" : "Sync latest app"}</span>
              </button>
              <span className="sidebar-sync-status" role="status" aria-live="polite">
                {syncStatusText}
              </span>
              <button
                type="button"
                className="sidebar-logout-button"
                onClick={handleSignOut}
              >
                <LogOut size={15} /> Logout
              </button>
            </div>
          </details>
        </div>
      </aside>
      {open && <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setOpen(false)} />}
      <main className="main-column" data-page={pathname === "/" ? "dashboard" : pathname.split("/")[1] ?? "dashboard"}>
        <header className="topbar">
          <button
            className="icon-button mobile-menu"
            aria-label="Open navigation"
            onClick={() => setOpen(!open)}
          >
            {open ? <X size={20} /> : <Menu size={20} />}
          </button>
          <div className="breadcrumb">
            <Activity size={15} />
            <span>Operations</span>
            <b>/</b>
            <strong>
              {navigation.find((item) => item.href === pathname)?.label ??
                "Workspace"}
            </strong>
          </div>
          <div className="topbar-right">
            <span className="topbar-date">AMS powered by Roshan</span>
            {(permissions.includes("dashboard.read") ||
              permissions.includes("advances.read")) && (
              <button
                className="topbar-utility notification-trigger"
                type="button"
                aria-label="Open notifications"
                title="Notifications"
                onClick={() => {
                  setNotificationsOpen(true);
                  void loadNotifications();
                }}
              >
                <Bell size={15} />
                {notifications.filter(
                  (item) => !dismissedNotifications.includes(item.id),
                ).length > 0 && (
                  <span className="notification-count">
                    {notifications.filter(
                      (item) => !dismissedNotifications.includes(item.id),
                    ).length > 99
                      ? "99+"
                      : notifications.filter(
                          (item) => !dismissedNotifications.includes(item.id),
                        ).length}
                  </span>
                )}
              </button>
            )}
          </div>
        </header>
        {children}
      </main>
      {notificationsOpen && (
        <div className="notification-drawer-backdrop">
          <button
            className="notification-drawer-scrim"
            type="button"
            aria-label="Close notifications"
            onClick={() => setNotificationsOpen(false)}
          />
          <aside
            className="notification-drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="notification-drawer-title"
          >
            <header className="notification-drawer-header">
              <div>
                <h2 id="notification-drawer-title">Notifications</h2>
                <p>
                  {notifications.filter((item) => !dismissedNotifications.includes(item.id)).length} outstanding notification{notifications.filter((item) => !dismissedNotifications.includes(item.id)).length === 1 ? "" : "s"}
                </p>
              </div>
              <div className="notification-drawer-header-actions">
                <button
                  className="button button-secondary"
                  type="button"
                  disabled={
                    notificationsLoading ||
                    notifications.filter(
                      (item) => !dismissedNotifications.includes(item.id),
                    ).length === 0
                  }
                  onClick={clearAllNotifications}
                >
                  Clear all
                </button>
                <button
                  className="button button-secondary"
                  type="button"
                  onClick={() => {
                    setNotificationsOpen(false);
                  }}
                >
                  Close
                </button>
              </div>
            </header>
            {notificationsLoading ? (
              <p className="notification-drawer-message">Loading notifications…</p>
            ) : (
              <>
                {notificationError ? (
                  <div className="notification-drawer-error-state">
                    <p className="notification-drawer-message notification-drawer-error">
                      {notificationError}
                    </p>
                    <button
                      className="button button-secondary"
                      type="button"
                      onClick={() => void loadNotifications()}
                    >
                      Try again
                    </button>
                  </div>
                ) : notifications.filter((item) => !dismissedNotifications.includes(item.id)).length === 0 ? (
                  <p className="notification-drawer-message">
                    {notificationsLoading
                      ? "Checking for notifications…"
                      : "You’re all caught up. There are no outstanding notifications."}
                  </p>
                ) : (
                  <div className="notification-request-list">
                    {notifications
                      .filter((item) => !dismissedNotifications.includes(item.id))
                      .map((item) => {
                        const Icon = item.icon === "attendance"
                          ? CalendarDays
                          : item.icon === "advance"
                            ? HandCoins
                            : Users;
                        return (
                          <article className="notification-request" key={item.id}>
                            <div className="notification-request-heading">
                              <span className="notification-request-icon"><Icon size={19} /></span>
                              <strong>{item.title}</strong>
                              <button
                                className="notification-dismiss"
                                type="button"
                                aria-label={`Dismiss notification: ${item.title}`}
                                title="Dismiss notification"
                                onClick={() => dismissNotification(item.id)}
                              >
                                <X size={15} />
                              </button>
                            </div>
                            <div className="notification-request-content">
                              {item.advance ? (
                                <dl>
                                  <div><dt>Employee</dt><dd>{item.advance.employeeName || "Unknown employee"}</dd></div>
                                  <div><dt>Amount</dt><dd>{new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(item.advance.amount)}</dd></div>
                                  <div><dt>Given by</dt><dd>{item.advance.givenBy || "Not specified"}</dd></div>
                                  <div><dt>Status</dt><dd><span className="badge badge-gold">Pending approval</span></dd></div>
                                </dl>
                              ) : (
                                <small>{item.detail}</small>
                              )}
                              <Link
                                className="notification-open-request"
                                href={item.href}
                                onClick={() => setNotificationsOpen(false)}
                              >
                                {item.action} <ArrowRight size={15} />
                              </Link>
                            </div>
                          </article>
                        );
                      })}
                  </div>
                )}
              </>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}