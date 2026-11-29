"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Check, CircleAlert, X } from "lucide-react";

const subscribeToMount = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

export function AutoDismissNotice({
  message,
  variant,
}: {
  message: string;
  variant: "error" | "success" | "warning";
}) {
  const [dismissedMessage, setDismissedMessage] = useState<string | null>(null);
  const mounted = useSyncExternalStore(
    subscribeToMount,
    getClientSnapshot,
    getServerSnapshot,
  );

  useEffect(() => {
    const timeout = window.setTimeout(
      () => setDismissedMessage(message),
      5000,
    );
    return () => window.clearTimeout(timeout);
  }, [message]);

  if (!mounted || !message || message === dismissedMessage) return null;

  return createPortal(
    <div
      key={`${variant}:${message}`}
      className={`notice notice-${variant} toast-notice`}
      data-type={variant}
      role={variant === "error" ? "alert" : "status"}
    >
      {variant === "success" ? <Check size={16} /> : <CircleAlert size={16} />}
      <span>{message}</span>
      <button
        type="button"
        className="toast-notice-dismiss"
        aria-label="Dismiss notification"
        onClick={() => setDismissedMessage(message)}
      >
        <X size={15} aria-hidden="true" />
      </button>
    </div>,
    document.body,
  );
}
