"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { createPortal, flushSync } from "react-dom";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type DragEvent,
} from "react";
import {
  ArrowLeft,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileSpreadsheet,
  Printer,
  Send,
  Settings,
  Trash2,
  Upload,
} from "lucide-react";
import {
  VoucherPaper,
  VOUCHER_FONT_VARS,
  makeTransparentSignature,
  type TextStyle,
  type VoucherData,
} from "@/components/add-voucher-page";
import {
  formatIndianAmountInWords,
  isVoucherDateAfterToday,
  parseAmountToPaise,
} from "@/lib/voucher-format";
import { getVoucherCompanyName } from "@/lib/voucher-company";

type VoucherStatus = "DRAFT" | "SUBMITTED" | "APPROVED" | "REJECTED";
type VoucherRow = { id: string; lineNo: number; details: string; amountPaise: number };
export type VoucherView = {
  _id: string;
  outletId: string;
  createdById: string;
  voucherNo: string;
  voucherDate: string;
  receivedFrom: string;
  onAccountOf: string;
  name: string;
  wordsAuto: boolean;
  wordsManual: string | null;
  rows: VoucherRow[];
  totalPaise: number;
  receivedBy: string;
  approvedByLabel: string;
  showSignature: boolean;
  signatureVisibilitySetByAdmin?: boolean;
  status: VoucherStatus;
  submittedAt?: string | Date;
  approvedAt?: string | Date;
  rejectReason?: string;
  source: "MANUAL" | "EXCEL_IMPORT";
  createdAt: string;
  updatedAt: string;
  createdByName?: string;
  outlet?: { code: string; name: string } | null;
};
type VoucherOutlet = { _id: string; code: string; name: string; active?: boolean };
type FormRow = { id: string; details: string; amount: string };
type VoucherForm = Omit<VoucherData, "rows"> & { rows: FormRow[] };

export function VoucherPageLoading({
  kind,
}: {
  kind: "editor" | "approvals";
}) {
  const isEditor = kind === "editor";
  const title = isEditor ? "Create voucher" : "Voucher approvals";
  return (
    <div
      className="content-area voucher-loading"
      role="status"
      aria-label={`Loading ${title.toLowerCase()}`}
      aria-busy="true"
    >
      <header className="page-head">
        <div>
          <div className="eyebrow">Finance / Vouchers</div>
          <h1>{title}</h1>
          <p>
            {isEditor
              ? "Preparing your voucher form..."
              : "Loading approval requests..."}
          </p>
        </div>
        <span className="voucher-loading-indicator" aria-hidden="true">
          <i />
          Loading
        </span>
      </header>
      {isEditor ? (
        <div className="voucher-editor-grid voucher-loading-editor">
          <section className="panel voucher-loading-form" aria-hidden="true">
            <div className="voucher-loading-fields">
              {Array.from({ length: 7 }, (_, index) => (
                <div
                  className={`voucher-loading-field${index === 3 ? " is-wide" : ""}`}
                  key={index}
                >
                  <i className="workspace-skeleton-block" />
                  <i className="workspace-skeleton-block" />
                </div>
              ))}
            </div>
          </section>
          <section className="panel voucher-loading-preview" aria-hidden="true">
            <i className="workspace-skeleton-block" />
          </section>
        </div>
      ) : (
        <section className="panel voucher-loading-list" aria-hidden="true">
          <div className="voucher-loading-filters">
            {Array.from({ length: 5 }, (_, index) => (
              <i className="workspace-skeleton-block" key={index} />
            ))}
          </div>
          <div className="voucher-loading-rows">
            {Array.from({ length: 6 }, (_, index) => (
              <div className="voucher-loading-row" key={index}>
                {Array.from({ length: 6 }, (_, cell) => (
                  <i className="workspace-skeleton-block" key={cell} />
                ))}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function subscribeToPortalTarget(onStoreChange: () => void) {
  if (typeof document === "undefined") return () => {};
  document.addEventListener("DOMContentLoaded", onStoreChange);
  return () => document.removeEventListener("DOMContentLoaded", onStoreChange);
}

function getPortalTarget() {
  return typeof document === "undefined" ? null : document.body;
}

function getServerPortalTarget() {
  return null;
}

const emptyVoucher = (today: string): VoucherForm => ({
  receivedFrom: "",
  voucherNumber: "",
  date: today,
  wordsAuto: true,
  words: "",
  onAccount: "",
  name: "",
  rows: [{ id: "row-1", details: "", amount: "" }],
  receivedBy: "",
  approvedBy: "",
  showSignature: true,
});

function parseVoucherDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.getFullYear() === Number(match[1]) &&
    date.getMonth() === Number(match[2]) - 1 &&
    date.getDate() === Number(match[3])
    ? date
    : null;
}

function toVoucherDateOnly(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatVoucherDate(value: string): string {
  const [year, month, day] = value.split("-");
  return year && month && day ? `${day}/${month}/${year}` : "";
}

function VoucherDatePicker({
  value,
  today,
  onChange,
  onFocus,
  onBlur,
}: {
  value: string;
  today: string;
  onChange: (value: string) => void;
  onFocus: () => void;
  onBlur: () => void;
}) {
  const todayDate = parseVoucherDate(today) ?? new Date();
  const [open, setOpen] = useState(false);
  const [visibleMonth, setVisibleMonth] = useState(
    () => parseVoucherDate(value) ?? todayDate,
  );
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const year = visibleMonth.getFullYear();
  const month = visibleMonth.getMonth();
  const firstDay = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cellCount = Math.ceil((firstDay.getDay() + daysInMonth) / 7) * 7;
  const monthKey = `${year}-${String(month + 1).padStart(2, "0")}`;
  const canGoNext = monthKey < today.slice(0, 7);
  const days = Array.from({ length: cellCount }, (_, index) =>
    new Date(year, month, index - firstDay.getDay() + 1),
  );

  useEffect(() => {
    if (!open) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !containerRef.current?.contains(event.target)
      )
        setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  function setDate(date: string) {
    onChange(date);
    setOpen(false);
    triggerRef.current?.focus();
  }

  return (
    <div className="vc-date-picker" ref={containerRef}>
      <button
        type="button"
        className="vc-date-trigger"
        ref={triggerRef}
        aria-label="Voucher date"
        aria-haspopup="dialog"
        aria-expanded={open}
        onFocus={onFocus}
        onBlur={onBlur}
        onClick={() => {
          if (!open) {
            setVisibleMonth(parseVoucherDate(value) ?? todayDate);
          }
          setOpen((current) => !current);
        }}
      >
        <span className={value ? "" : "vc-date-placeholder"}>
          {formatVoucherDate(value) || "DD/MM/YYYY"}
        </span>
        <CalendarDays size={16} aria-hidden="true" />
      </button>
      {open && (
        <div className="vc-date-popover" role="dialog" aria-label="Choose date">
          <div className="vc-date-popover-header">
            <button
              type="button"
              className="vc-date-nav"
              aria-label="Previous month"
              onClick={() =>
                setVisibleMonth(new Date(year, month - 1, 1))
              }
            >
              <ChevronLeft size={17} />
            </button>
            <strong>
              {visibleMonth.toLocaleDateString("en-IN", {
                month: "long",
                year: "numeric",
              })}
            </strong>
            <button
              type="button"
              className="vc-date-nav"
              aria-label="Next month"
              disabled={!canGoNext}
              onClick={() =>
                setVisibleMonth(new Date(year, month + 1, 1))
              }
            >
              <ChevronRight size={17} />
            </button>
          </div>
          <div className="vc-date-weekdays" aria-hidden="true">
            {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((day) => (
              <span key={day}>{day}</span>
            ))}
          </div>
          <div className="vc-date-days" aria-label="Calendar dates">
            {days.map((date) => {
              const dateOnly = toVoucherDateOnly(date);
              const isOutsideMonth = date.getMonth() !== month;
              const isToday = dateOnly === today;
              const isSelected = dateOnly === value;
              return (
                <button
                  type="button"
                  key={dateOnly}
                  className={[
                    "vc-date-day",
                    isOutsideMonth ? "is-outside-month" : "",
                    isToday ? "is-today" : "",
                    isSelected ? "is-selected" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  aria-label={date.toLocaleDateString("en-IN", {
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                  })}
                  aria-pressed={isSelected}
                  disabled={dateOnly > today}
                  onClick={() => setDate(dateOnly)}
                >
                  {date.getDate()}
                </button>
              );
            })}
          </div>
          <div className="vc-date-popover-footer">
            <button type="button" onClick={() => setDate("")}>
              Clear
            </button>
            <button type="button" onClick={() => setDate(today)}>
              Today
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...init?.headers,
    },
  });
  if (response.status === 204) return undefined as T;
  const result = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(
      typeof result.error === "string" ? result.error : "The request failed.",
    );
  return result as T;
}

function voucherToPaper(voucher: VoucherView): VoucherData {
  return {
    voucherNumber: voucher.voucherNo,
    date: voucher.voucherDate,
    receivedFrom: voucher.receivedFrom,
    wordsAuto: voucher.wordsAuto,
    words: voucher.wordsManual ?? "",
    onAccount: voucher.onAccountOf,
    name: voucher.name,
    rows: voucher.rows.map((row) => ({
      text: row.details,
      amount: `${Math.floor(row.amountPaise / 100)}.${String(row.amountPaise % 100).padStart(2, "0")}`,
    })),
    receivedBy: voucher.receivedBy,
    approvedBy: voucher.approvedByLabel,
    showSignature:
      voucher.signatureVisibilitySetByAdmin === true
        ? voucher.showSignature
        : true,
  };
}

function normalizeVoucherSignatureVisibility(voucher: VoucherView): VoucherView {
  return {
    ...voucher,
    showSignature:
      voucher.signatureVisibilitySetByAdmin === true
        ? voucher.showSignature
        : true,
  };
}

function formatAmount(paise: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
  }).format(paise / 100);
}

function useVoucherSignature(enabled = true) {
  const [signature, setSignature] = useState("");
  const [loaded, setLoaded] = useState(!enabled);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let objectUrl = "";
    void fetch("/api/vouchers/signature", {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (response.status === 204) return;
        if (!response.ok) throw new Error("Unable to load the approver signature.");
        objectUrl = URL.createObjectURL(await response.blob());
        const image = new Image();
        image.src = objectUrl;
        await image.decode();
        setSignature(objectUrl);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const message =
          error instanceof Error ? error.message : "Unable to load signature.";
        console.error(message);
        setError(message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoaded(true);
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [enabled]);
  return { signature, loaded, error };
}

function PaperPreview({
  voucher,
  signature,
  textStyle = "normal",
  highlightField,
}: {
  voucher: VoucherView;
  signature: string;
  textStyle?: TextStyle;
  highlightField?: string | null;
}) {
  const fitRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const fit = fitRef.current;
    if (!fit) return;

    const voucherHeightMm = 148.5;
    const updateScale = () => {
      const sheetWidth = (210 / 25.4) * 96;
      const scale = Math.min(1, fit.clientWidth / sheetWidth);
      const left = Math.max(0, (fit.clientWidth - sheetWidth * scale) / 2);
      fit.style.height = `${((voucherHeightMm / 25.4) * 96) * scale}px`;
      fit.style.setProperty("--vc-paper-preview-scale", String(scale));
      fit.style.setProperty("--vc-paper-preview-left", `${left}px`);
    };

    updateScale();
    const observer = new ResizeObserver(updateScale);
    observer.observe(fit);
    return () => observer.disconnect();
  }, []);

  return (
    <div className={`vc-page voucher-paper-scope ${VOUCHER_FONT_VARS}`}>
      <div className="vc-paper-preview-fit" ref={fitRef}>
        <div className="vc-paper-preview-scale">
          <div className="vc-sheet is-single-voucher">
            <div className="vc-slot">
              <VoucherPaper
                data={voucherToPaper(voucher)}
                textStyle={textStyle}
                signature={signature}
                companyName={getVoucherCompanyName(voucher.outlet?.name)}
                highlightField={highlightField}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function VoucherListPage({
  admin = false,
  canCreate = false,
  canSeeSignature = admin,
}: {
  admin?: boolean;
  canCreate?: boolean;
  canSeeSignature?: boolean;
}) {
  const router = useRouter();
  const {
    signature,
    loaded: signatureLoaded,
    error: signatureError,
  } = useVoucherSignature(canSeeSignature);
  const [vouchers, setVouchers] = useState<VoucherView[]>([]);
  const [outlets, setOutlets] = useState<VoucherOutlet[]>([]);
  const [initialLoading, setInitialLoading] = useState(true);
  const [selected, setSelected] = useState<string[]>([]);
  const [printingVouchers, setPrintingVouchers] = useState<VoucherView[] | null>(
    null,
  );
  const [preview, setPreview] = useState<VoucherView | null>(null);
  const [textStyle, setTextStyle] = useState<TextStyle>("normal");
  const [status, setStatus] = useState("");
  const [outletId, setOutletId] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [query, setQuery] = useState("");
  const [rejecting, setRejecting] = useState<VoucherView | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const loadVouchers = useCallback(async () => {
    const params = new URLSearchParams();
    if (status) params.set("status", status);
    if (outletId) params.set("outletId", outletId);
    if (fromDate) params.set("fromDate", fromDate);
    if (toDate) params.set("toDate", toDate);
    if (query.trim()) params.set("q", query.trim());
    const result = await requestJson<{ vouchers: VoucherView[] }>(
      `/api/vouchers?${params.toString()}`,
    );
    setVouchers(
      result.vouchers
        .map(normalizeVoucherSignatureVisibility)
        .sort((first, second) =>
          first.voucherNo.localeCompare(second.voucherNo, "en-IN", {
            numeric: true,
            sensitivity: "base",
          }),
        ),
    );
  }, [fromDate, outletId, query, status, toDate]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        await loadVouchers();
      } catch (caught) {
        if (active)
          setError(
            caught instanceof Error
              ? caught.message
              : "Unable to load vouchers.",
          );
      } finally {
        if (active) setInitialLoading(false);
      }
    })();
    if (admin) {
      void (async () => {
        try {
          const result = await requestJson<VoucherOutlet[]>(
            "/api/vouchers/outlets",
          );
          if (active) setOutlets(result);
        } catch (caught) {
          if (active)
            setError(
              caught instanceof Error
                ? caught.message
                : "Unable to load voucher outlets.",
            );
        }
      })();
    }
    return () => {
      active = false;
    };
  }, [admin, loadVouchers]);

  async function runAction(voucher: VoucherView, action: "APPROVE" | "REJECT") {
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      await requestJson(`/api/vouchers/${voucher._id}/actions`, {
        method: "POST",
        body: JSON.stringify({
          action,
          ...(action === "REJECT" ? { rejectReason: rejectReason.trim() } : {}),
        }),
      });
      setSuccess(action === "APPROVE" ? "Voucher approved." : "Voucher rejected.");
      setRejecting(null);
      setRejectReason("");
      await loadVouchers();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to update voucher.");
    } finally {
      setBusy(false);
    }
  }

  async function approveSelected() {
    const ids = selected.filter((id) =>
      vouchers.some((voucher) => voucher._id === id && voucher.status === "SUBMITTED"),
    );
    if (!ids.length) return;
    setBusy(true);
    setError("");
    try {
      const result = await requestJson<{ approvedCount: number; failedCount: number }>(
        "/api/vouchers/bulk-approve",
        { method: "POST", body: JSON.stringify({ ids }) },
      );
      setSuccess(`${result.approvedCount} approved; ${result.failedCount} failed.`);
      setSelected([]);
      await loadVouchers();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to approve vouchers.");
    } finally {
      setBusy(false);
    }
  }

  async function outputVoucher(action: "DOWNLOAD" | "PRINT", ids: string[]) {
    setBusy(true);
    setError("");
    try {
      if (action === "PRINT") {
        if (signatureError)
          throw new Error(`Cannot print without the saved signature: ${signatureError}`);
        if (!signatureLoaded)
          throw new Error("The saved signature is still loading. Try again shortly.");
        const selectedVouchers = ids.map((id) =>
          vouchers.find((voucher) => voucher._id === id),
        );
        if (selectedVouchers.some((voucher) => !voucher))
          throw new Error("A selected voucher is no longer available. Reload the list.");

        const auditResult = requestJson("/api/vouchers/output", {
          method: "POST",
          body: JSON.stringify({ action, ids }),
        }).then(
          () => null,
          (caught: unknown) => caught,
        );
        flushSync(() =>
          setPrintingVouchers(
            selectedVouchers.filter(
              (voucher): voucher is VoucherView => Boolean(voucher),
            ),
          ),
        );
        let printError: unknown;
        try {
          window.print();
        } catch (caught) {
          printError = caught;
        } finally {
          flushSync(() => setPrintingVouchers(null));
        }
        const auditError = await auditResult;
        if (printError)
          throw new Error(
            printError instanceof Error
              ? printError.message
              : "Unable to open the print dialog.",
          );
        if (auditError)
          throw new Error(
            `Voucher was printed, but print logging failed: ${
              auditError instanceof Error
                ? auditError.message
                : "Unknown audit error."
            }`,
          );
        return;
      }

      await requestJson("/api/vouchers/output", {
        method: "POST",
        body: JSON.stringify({ action, ids }),
      });
      router.push(
        `/admin/vouchers/print?ids=${encodeURIComponent(ids.join(","))}&mode=${action.toLowerCase()}&style=${textStyle}`,
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to open voucher output.");
    } finally {
      setBusy(false);
    }
  }

  const approvedSelected = useMemo(
    () =>
      selected.filter((id) =>
        vouchers.some((voucher) => voucher._id === id && voucher.status === "APPROVED"),
      ),
    [selected, vouchers],
  );

  if (initialLoading) return <VoucherPageLoading kind="approvals" />;

  return (
    <div className="content-area">
      <header className="page-head">
        <div>
          <div className="eyebrow">{admin ? "Finance / Admin" : "Finance"}</div>
          <h1>{admin ? "Vouchers" : "My vouchers"}</h1>
          <p>
            {admin
              ? "Review submissions and manage approved voucher output."
              : "Your outlet vouchers and their approval status."}
          </p>
        </div>
        <div className="toolbar">
          {admin ? (
            <>
              <Link className="button button-primary" href="/vouchers/new">
                New voucher
              </Link>
              <Link className="button button-secondary" href="/admin/vouchers/import">
                <FileSpreadsheet size={16} /> Import Excel
              </Link>
              <Link className="button button-secondary" href="/admin/voucher-settings">
                <Settings size={16} /> Signature settings
              </Link>
            </>
          ) : (
            canCreate && (
              <Link className="button button-primary" href="/vouchers/new">
                New voucher
              </Link>
            )
          )}
        </div>
      </header>
      {(error || success) && (
        <div className={`notice ${error ? "notice-error" : "notice-success"}`}>
          {error || success}
        </div>
      )}
      {signatureError && (
        <div className="notice notice-error" role="alert">
          {signatureError}
        </div>
      )}
      <section className="panel">
        <div className="toolbar voucher-filters">
          <label>
            Status
            <select value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="">All statuses</option>
              {(["DRAFT", "SUBMITTED", "APPROVED", "REJECTED"] as const).map((value) => (
                <option key={value} value={value}>{value}</option>
              ))}
            </select>
          </label>
          {admin && (
            <label>
              Outlet
              <select value={outletId} onChange={(event) => setOutletId(event.target.value)}>
                <option value="">All outlets</option>
                {outlets.map((outlet) => (
                  <option key={outlet._id} value={outlet._id}>
                    {outlet.code} · {outlet.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            From
            <input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} />
          </label>
          <label>
            To
            <input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} />
          </label>
          <label>
            Search voucher / name
            <input value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
        </div>
        {admin && (
          <div className="toolbar voucher-bulk-actions">
            <label>
              Print style
              <select
                value={textStyle}
                onChange={(event) =>
                  setTextStyle(event.target.value as TextStyle)
                }
              >
                {["normal", "hand1", "hand2", "hand3", "hand4", "hand5", "hand6", "hand7"].map((item) => (
                  <option key={item} value={item}>
                    {item === "normal" ? "Normal" : `Hand ${item.slice(4)}`}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className="button button-secondary" disabled={busy || !selected.length} onClick={() => void approveSelected()}>
              <Check size={16} /> Approve selected
            </button>
            <button type="button" className="button button-secondary" disabled={busy || !signatureLoaded || Boolean(signatureError) || !approvedSelected.length || approvedSelected.length > 2} onClick={() => void outputVoucher("PRINT", approvedSelected)}>
              <Printer size={16} /> Print selected
            </button>
            <button type="button" className="button button-secondary" disabled={busy || !approvedSelected.length || approvedSelected.length > 200} onClick={() => void outputVoucher("DOWNLOAD", approvedSelected)}>
              <Download size={16} /> Download PDF
            </button>
          </div>
        )}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {admin && <th>Select</th>}
                <th>Voucher no.</th>
                {admin && <th>Outlet</th>}
                <th>Date</th>
                <th>Received from</th>
                <th>Total</th>
                <th>Status</th>
                {admin && <th>Created by</th>}
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {vouchers.map((voucher) => (
                <tr key={voucher._id}>
                  {admin && (
                    <td>
                      <input
                        type="checkbox"
                        checked={selected.includes(voucher._id)}
                        onChange={(event) =>
                          setSelected((current) =>
                            event.target.checked
                              ? [...current, voucher._id]
                              : current.filter((id) => id !== voucher._id),
                          )
                        }
                        aria-label={`Select voucher ${voucher.voucherNo}`}
                      />
                    </td>
                  )}
                  <td>{voucher.voucherNo}</td>
                  {admin && <td>{voucher.outlet?.name ?? ""}</td>}
                  <td>{formatVoucherDate(voucher.voucherDate)}</td>
                  <td>{voucher.receivedFrom}</td>
                  <td>{formatAmount(voucher.totalPaise)}</td>
                  <td>
                    <span className={`badge ${voucher.status === "APPROVED" ? "badge-green" : "badge-muted"}`}>
                      {voucher.status}
                    </span>
                    {voucher.status === "REJECTED" && voucher.rejectReason && (
                      <small className="voucher-reject-reason">{voucher.rejectReason}</small>
                    )}
                  </td>
                  {admin && <td>{voucher.createdByName}</td>}
                  <td>
                    <div className="toolbar">
                      <button type="button" className="icon-button" title="Preview" aria-label="Preview" onClick={() => setPreview(voucher)}>
                        <Eye size={16} />
                      </button>
                      {admin && voucher.status === "SUBMITTED" && (
                        <>
                          <Link className="button button-secondary" href={`/admin/vouchers/${voucher._id}/edit`}>Edit</Link>
                          <button type="button" className="button button-secondary" disabled={busy} onClick={() => void runAction(voucher, "APPROVE")}>Approve</button>
                          <button type="button" className="button button-secondary" disabled={busy} onClick={() => { setRejecting(voucher); setRejectReason(""); }}>Reject</button>
                        </>
                      )}
                      {admin && voucher.status === "DRAFT" && (
                        <Link className="button button-secondary" href={`/admin/vouchers/${voucher._id}/edit`}>Edit</Link>
                      )}
                      {admin && voucher.status === "APPROVED" && (
                        <button type="button" className="button button-secondary" disabled={busy} onClick={() => void outputVoucher("DOWNLOAD", [voucher._id])}>
                          <Download size={15} /> PDF
                        </button>
                      )}
                      {!admin && (voucher.status === "DRAFT" || voucher.status === "REJECTED") && (
                        <>
                          <Link className="button button-secondary" href={`/vouchers/${voucher._id}`}>Edit</Link>
                          <button
                            type="button"
                            className="icon-button"
                            title="Delete voucher"
                            aria-label="Delete voucher"
                            disabled={busy}
                            onClick={async () => {
                              if (!window.confirm(`Delete voucher ${voucher.voucherNo}?`)) return;
                              setBusy(true);
                              try {
                                await requestJson(`/api/vouchers/${voucher._id}`, { method: "DELETE" });
                                await loadVouchers();
                              } catch (caught) {
                                setError(caught instanceof Error ? caught.message : "Unable to delete voucher.");
                              } finally {
                                setBusy(false);
                              }
                            }}
                          >
                            <Trash2 size={15} />
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {!vouchers.length && (
                <tr><td colSpan={admin ? 9 : 7}>No vouchers match these filters.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
      {preview && (
        <div className="advance-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setPreview(null); }}>
          <section className="advance-modal voucher-preview-dialog" role="dialog" aria-modal="true" aria-label={`Voucher ${preview.voucherNo} preview`}>
            <header className="advance-modal-heading">
              <div>
                <h2>Voucher {preview.voucherNo}</h2>
                {admin && (
                  <label>
                    Print style
                    <select value={textStyle} onChange={(event) => setTextStyle(event.target.value as TextStyle)}>
                      {["normal", "hand1", "hand2", "hand3", "hand4", "hand5", "hand6", "hand7"].map((item) => (
                        <option key={item} value={item}>{item === "normal" ? "Normal" : `Hand ${item.slice(4)}`}</option>
                      ))}
                    </select>
                  </label>
                )}
                {admin && preview.status !== "APPROVED" && (
                  <label className="vc-check">
                    <input
                      type="checkbox"
                      checked={preview.showSignature}
                      onChange={async (event) => {
                        const showSignature = event.target.checked;
                        try {
                          await requestJson(`/api/vouchers/${preview._id}/signature`, {
                            method: "PATCH",
                            body: JSON.stringify({ showSignature }),
                          });
                          setPreview((current) =>
                            current
                              ? {
                                  ...current,
                                  showSignature,
                                  signatureVisibilitySetByAdmin: true,
                                }
                              : current,
                          );
                          setVouchers((current) =>
                            current.map((item) =>
                              item._id === preview._id
                                ? {
                                    ...item,
                                    showSignature,
                                    signatureVisibilitySetByAdmin: true,
                                  }
                                : item,
                            ),
                          );
                        } catch (caught) {
                          setError(caught instanceof Error ? caught.message : "Unable to update signature setting.");
                        }
                      }}
                    />
                    Show approver signature
                  </label>
                )}
              </div>
              <button type="button" className="icon-button" onClick={() => setPreview(null)} aria-label="Close preview">×</button>
            </header>
            <div className="voucher-preview-scroll">
              <PaperPreview voucher={preview} signature={signature} textStyle={textStyle} />
            </div>
          </section>
        </div>
      )}
      {rejecting && (
        <div className="advance-modal-backdrop">
          <section className="advance-modal" role="dialog" aria-modal="true" aria-labelledby="voucher-reject-title">
            <header className="advance-modal-heading"><h2 id="voucher-reject-title">Reject voucher {rejecting.voucherNo}</h2></header>
            <label>
              Reason
              <textarea value={rejectReason} maxLength={500} onChange={(event) => setRejectReason(event.target.value)} />
            </label>
            <div className="toolbar">
              <button type="button" className="button button-secondary" disabled={busy} onClick={() => setRejecting(null)}>Cancel</button>
              <button type="button" className="button button-primary" disabled={busy || rejectReason.trim().length < 2} onClick={() => void runAction(rejecting, "REJECT")}>Reject</button>
            </div>
          </section>
        </div>
      )}
      {printingVouchers &&
        createPortal(
          <div className={`vc-print-portal ${VOUCHER_FONT_VARS}`}>
            <div className="vc-sheet">
              {printingVouchers.map((voucher, index) => (
                <Fragment key={voucher._id}>
                  {index === 1 && (
                    <div className="vc-cut" aria-hidden="true" />
                  )}
                  <div className="vc-slot">
                    <VoucherPaper
                      data={voucherToPaper(voucher)}
                      textStyle={textStyle}
                      signature={signature}
                      companyName={getVoucherCompanyName(voucher.outlet?.name)}
                    />
                  </div>
                </Fragment>
              ))}
              {printingVouchers.length === 1 && (
                <>
                  <div className="vc-cut" aria-hidden="true" />
                  <div className="vc-slot" />
                </>
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

export function VoucherEditorPage({
  today,
  voucherId,
  admin = false,
  canReadVouchers = true,
}: {
  today: string;
  voucherId?: string;
  admin?: boolean;
  canReadVouchers?: boolean;
}) {
  const router = useRouter();
  const { signature } = useVoucherSignature(admin);
  const [form, setForm] = useState<VoucherForm>(() => ({
    ...emptyVoucher(today),
  }));
  const [outlets, setOutlets] = useState<VoucherOutlet[]>([]);
  const [selectedOutletId, setSelectedOutletId] = useState("");
  const [numberRefresh, setNumberRefresh] = useState(0);
  const [outletsLoading, setOutletsLoading] = useState(admin && !voucherId);
  const [existing, setExisting] = useState<VoucherView | null>(null);
  const [loading, setLoading] = useState(Boolean(voucherId));
  const [numberLoading, setNumberLoading] = useState(!voucherId && !admin);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [highlightedField, setHighlightedField] = useState<string | null>(null);

  useEffect(() => {
    if (voucherId) return;
    let active = true;
    void requestJson<VoucherOutlet[]>("/api/vouchers/outlets?activeOnly=1")
      .then((result) => {
        if (!active) return;
        const activeOutlets = result.filter((outlet) => outlet.active !== false);
        setOutlets(activeOutlets);
        if (!admin) {
          if (activeOutlets.length === 1)
            setSelectedOutletId(activeOutlets[0]._id);
          return;
        }
        const headOffice = activeOutlets.find(
          (outlet) => outlet.name.trim().toLowerCase() === "head office",
        );
        if (headOffice) {
          setNumberLoading(true);
          setSelectedOutletId(headOffice._id);
        } else {
          setError(
            activeOutlets.length
              ? "Head Office outlet was not found. Please select an outlet."
              : "No active outlets are available for vouchers.",
          );
        }
      })
      .catch((caught: unknown) => {
        if (active)
          setError(
            caught instanceof Error
              ? caught.message
              : "Unable to load outlets.",
          );
      })
      .finally(() => active && setOutletsLoading(false));
    return () => {
      active = false;
    };
  }, [admin, voucherId]);

  useEffect(() => {
    if (!voucherId) return;
    let active = true;
    void requestJson<{ voucher: VoucherView }>(`/api/vouchers/${voucherId}`)
      .then(({ voucher }) => {
        if (!active) return;
        setExisting(voucher);
        setForm({
          voucherNumber: voucher.voucherNo,
          date: voucher.voucherDate,
          receivedFrom: voucher.receivedFrom,
          wordsAuto: voucher.wordsAuto,
          words: voucher.wordsManual ?? "",
          onAccount: voucher.onAccountOf,
          name: voucher.name,
          rows: voucher.rows.map((row) => ({
            id: row.id,
            details: row.details,
            amount: `${Math.floor(row.amountPaise / 100)}.${String(row.amountPaise % 100).padStart(2, "0")}`,
          })),
          receivedBy: voucher.receivedBy,
          approvedBy: voucher.approvedByLabel,
          showSignature:
            voucher.signatureVisibilitySetByAdmin === true
              ? voucher.showSignature
              : true,
        });
      })
      .catch((caught: unknown) =>
        active && setError(caught instanceof Error ? caught.message : "Unable to load voucher."),
      )
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [voucherId]);

  useEffect(() => {
    if (voucherId) return;
    if (admin && !selectedOutletId) return;
    let active = true;
    const params = new URLSearchParams();
    if (admin) params.set("outletId", selectedOutletId);
    const nextNumberUrl = admin
      ? `/api/vouchers/next-number?${params.toString()}`
      : "/api/vouchers/next-number";
    void requestJson<{ voucherNo: string }>(
      nextNumberUrl,
    )
      .then(({ voucherNo }) => {
        if (active)
          setForm((current) => ({ ...current, voucherNumber: voucherNo }));
      })
      .catch((caught: unknown) => {
        if (active)
          setError(
            caught instanceof Error
              ? caught.message
              : "Unable to get the next voucher number.",
          );
      })
      .finally(() => {
        if (active) setNumberLoading(false);
      });
    return () => {
      active = false;
    };
  }, [admin, numberRefresh, selectedOutletId, voucherId]);

  const totalPaise = form.rows.reduce(
    (sum, row) => sum + parseAmountToPaise(row.amount),
    0,
  );
  const selectedOutlet = outlets.find(
    (outlet) => outlet._id === selectedOutletId,
  );
  const previewData: VoucherView = {
    _id: existing?._id ?? "",
    outletId: existing?.outletId ?? "",
    outlet:
      existing?.outlet ??
      (selectedOutlet
        ? { code: selectedOutlet.code, name: selectedOutlet.name }
        : null),
    createdById: existing?.createdById ?? "",
    voucherNo: form.voucherNumber,
    voucherDate: form.date,
    receivedFrom: form.receivedFrom,
    onAccountOf: form.onAccount,
    name: form.name,
    wordsAuto: form.wordsAuto,
    wordsManual: form.words,
    rows: form.rows.map((row, index) => ({
      id: row.id,
      lineNo: index + 1,
      details: row.details,
      amountPaise: parseAmountToPaise(row.amount),
    })),
    totalPaise,
    receivedBy: form.receivedBy,
    approvedByLabel: form.approvedBy,
    showSignature: admin && form.showSignature,
    signatureVisibilitySetByAdmin: admin,
    status: existing?.status ?? "DRAFT",
    source: existing?.source ?? "MANUAL",
    createdAt: existing?.createdAt ?? "",
    updatedAt: existing?.updatedAt ?? "",
  };

  function update(patch: Partial<VoucherForm>) {
    setForm((current) => ({ ...current, ...patch }));
  }

  function updateRow(index: number, patch: Partial<FormRow>) {
    setForm((current) => ({
      ...current,
      rows: current.rows.map((row, rowIndex) =>
        rowIndex === index ? { ...row, ...patch } : row,
      ),
    }));
  }

  function toPayload() {
    if (admin && !selectedOutletId)
      throw new Error("Select an outlet for this voucher.");
    const voucherNo = form.voucherNumber.trim();
    if (!voucherNo) throw new Error("Voucher no. is required.");
    if (!form.date) throw new Error("Date is required.");
    if (isVoucherDateAfterToday(form.date, today))
      throw new Error("Voucher date cannot be in the future.");
    const rows = form.rows
      .filter((row) => row.details.trim() || row.amount.trim())
      .map((row, index) => {
        const amountPaise = parseAmountToPaise(row.amount);
        if (row.amount.trim() && amountPaise <= 0)
          throw new Error("Enter a valid amount using up to 2 decimal places.");
        if (amountPaise > 0 && !row.details.trim())
          throw new Error("Details are required when an amount is entered.");
        return {
          id: row.id,
          lineNo: index + 1,
          details: row.details.trim(),
          amountPaise,
        };
      });
    if (!rows.some((row) => row.amountPaise > 0))
      throw new Error("Add at least one amount greater than zero.");
    return {
      voucherNo,
      voucherDate: form.date,
      receivedFrom: form.receivedFrom,
      onAccountOf: form.onAccount,
      name: form.name,
      wordsAuto: form.wordsAuto,
      wordsManual: form.wordsAuto ? null : form.words,
      rows,
      receivedBy: form.receivedBy,
      approvedByLabel: admin ? form.approvedBy : "",
      showSignature: form.showSignature,
    };
  }

  async function save(action: "SAVE_DRAFT" | "SUBMIT" | "APPROVE") {
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const voucher = toPayload();
      let id = existing?._id;
      if (id) {
        await requestJson(`/api/vouchers/${id}`, {
          method: "PATCH",
          body: JSON.stringify(voucher),
        });
        if (action === "SUBMIT")
          await requestJson(`/api/vouchers/${id}/actions`, {
            method: "POST",
            body: JSON.stringify({ action: "SUBMIT" }),
          });
      } else {
        const result = await requestJson<{ voucher: VoucherView }>("/api/vouchers", {
          method: "POST",
          body: JSON.stringify({
            action,
            ...(admin ? { outletId: selectedOutletId } : {}),
            voucher,
          }),
        });
        id = result.voucher._id;
      }
      if (action === "APPROVE") {
        router.push("/admin/vouchers");
      } else if (action === "SUBMIT") {
        setSuccess("Voucher submitted for approval.");
        if (canReadVouchers) router.push("/vouchers");
        else {
          setForm(emptyVoucher(today));
          setNumberLoading(true);
          setNumberRefresh((current) => current + 1);
        }
      } else if (id) {
        setSuccess("Draft saved.");
        if (!existing && (admin || canReadVouchers))
          router.push(
            admin ? `/admin/vouchers/${id}/edit` : `/vouchers/${id}`,
          );
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to save voucher.");
    } finally {
      setBusy(false);
    }
  }

  function addRow() {
    if (form.rows.length >= 8) return;
    setForm((current) => ({
      ...current,
      rows: [
        ...current.rows,
        { id: `row-${Date.now()}-${current.rows.length}`, details: "", amount: "" },
      ],
    }));
  }

  const outletField = (
    <label className="vc-field" key="outlet">
      Outlet
      <select
        required
        value={selectedOutletId}
        onChange={(event) => {
          setError("");
          setNumberLoading(Boolean(event.target.value));
          setForm((current) => ({ ...current, voucherNumber: "" }));
          setSelectedOutletId(event.target.value);
        }}
      >
        <option value="">Select outlet</option>
        {outlets.map((outlet) => (
          <option key={outlet._id} value={outlet._id}>
            {outlet.code} · {outlet.name}
          </option>
        ))}
      </select>
    </label>
  );
  const voucherNumberField = (
    <label className="vc-field" key="voucher-number">
      Voucher no. (auto)
      <input
        required
        readOnly
        value={form.voucherNumber}
        onFocus={() => setHighlightedField("voucherNumber")}
        onBlur={() => setHighlightedField(null)}
      />
    </label>
  );
  const dateField = (
    <div className="vc-field" key="voucher-date">
      <span>Date</span>
      <VoucherDatePicker
        value={form.date}
        today={today}
        onChange={(date) => update({ date })}
        onFocus={() => setHighlightedField("date")}
        onBlur={() => setHighlightedField(null)}
      />
    </div>
  );
  const receivedFromField = (
    <label className="vc-field" key="received-from">
      Received from (Outlet Name)
      <input
        value={form.receivedFrom}
        onFocus={() => setHighlightedField("receivedFrom")}
        onBlur={() => setHighlightedField(null)}
        onChange={(event) => update({ receivedFrom: event.target.value })}
      />
    </label>
  );
  const wordsField = (
    <label className="vc-field" key="words">
      Sum of Rupees (in words)
      <input
        disabled={form.wordsAuto}
        value={
          form.wordsAuto
            ? totalPaise
              ? formatIndianAmountInWords(totalPaise)
              : ""
            : form.words
        }
        onFocus={() => setHighlightedField("words")}
        onBlur={() => setHighlightedField(null)}
        onChange={(event) => update({ words: event.target.value })}
      />
    </label>
  );

  if (loading || numberLoading || outletsLoading)
    return <VoucherPageLoading kind="editor" />;

  return (
    <div className="content-area">
      <header className="page-head">
        <div>
          <div className="eyebrow">Finance / Vouchers</div>
          <h1>{existing ? `Edit voucher ${existing.voucherNo}` : "New voucher"}</h1>
          {existing?.status === "REJECTED" && (
            <p className="notice notice-error">Rejected: {existing.rejectReason}</p>
          )}
        </div>
        {(admin || canReadVouchers) && (
          <Link
            className="button button-secondary"
            href={admin ? "/admin/vouchers" : "/vouchers"}
          >
            <ArrowLeft size={16} />
            {admin ? "Vouchers" : "My vouchers"}
          </Link>
        )}
      </header>
      {(error || success) && <div className={`notice ${error ? "notice-error" : "notice-success"}`}>{error || success}</div>}
      <div className={`vc-page voucher-editor-grid ${VOUCHER_FONT_VARS}`}>
        <section className="panel voucher-editor">
          <div className="voucher-number-date-row">
            {admin && !voucherId && outletField}
            {voucherNumberField}
            {!(admin && !voucherId) && dateField}
          </div>
          {admin && !voucherId ? (
            <>
              <div className="voucher-number-date-row voucher-editor-pair">
                {dateField}
                {receivedFromField}
              </div>
              <div className="voucher-number-date-row voucher-editor-pair is-single">
                {wordsField}
              </div>
            </>
          ) : (
            <div className="voucher-number-date-row voucher-editor-pair">
              {receivedFromField}
              {wordsField}
            </div>
          )}
          <label className="vc-check">
            <input type="checkbox" checked={form.wordsAuto} onFocus={() => setHighlightedField("words")} onBlur={() => setHighlightedField(null)} onChange={(event) => update({ wordsAuto: event.target.checked })} />
            Total amount ko words mein automatically likhein
          </label>
          <div className="voucher-number-date-row voucher-editor-pair">
            <label className="vc-field">
              On account of
              <input
                value={form.onAccount}
                onFocus={() => setHighlightedField("onAccount")}
                onBlur={() => setHighlightedField(null)}
                onChange={(event) => update({ onAccount: event.target.value })}
              />
            </label>
            <label className="vc-field">
              NAME
              <input
                value={form.name}
                onFocus={() => setHighlightedField("name")}
                onBlur={() => setHighlightedField(null)}
                onChange={(event) => update({ name: event.target.value })}
              />
            </label>
          </div>
          <section className="voucher-detail-rows">
            <h2>Details &amp; amounts</h2>
            {form.rows.map((row, index) => (
              <div className="voucher-detail-row" key={row.id}>
                <label className="vc-field">
                  Details
                  <input
                    className="voucher-detail-input"
                    value={row.details}
                    onFocus={() => setHighlightedField("details")}
                    onBlur={() => setHighlightedField(null)}
                    onChange={(event) =>
                      updateRow(index, { details: event.target.value })
                    }
                  />
                </label>
                <label className="vc-field">
                  Amount (Rs.)
                  <input
                    inputMode="decimal"
                    value={row.amount}
                    onFocus={() => setHighlightedField("amount")}
                    onBlur={() => setHighlightedField(null)}
                    onChange={(event) => {
                      const amount = event.target.value;
                      if (/^\d*(?:\.\d{0,2})?$/.test(amount))
                        updateRow(index, { amount });
                    }}
                  />
                </label>
                <button type="button" className="icon-button" aria-label="Remove detail row" disabled={form.rows.length === 1} onClick={() => update({ rows: form.rows.filter((_, rowIndex) => rowIndex !== index) })}><Trash2 size={15} /></button>
              </div>
            ))}
            <button type="button" className="button button-secondary" disabled={form.rows.length >= 8} onClick={addRow}>Add detail row</button>
            <strong>Total: {formatAmount(totalPaise)}</strong>
          </section>
          <div
            className={`voucher-number-date-row voucher-editor-pair${
              admin ? "" : " is-single"
            }`}
          >
            <label className="vc-field">
              Received by
              <input
                value={form.receivedBy}
                onFocus={() => setHighlightedField("receivedBy")}
                onBlur={() => setHighlightedField(null)}
                onChange={(event) => update({ receivedBy: event.target.value })}
              />
            </label>
            {admin && (
              <label className="vc-field">
                Approved by label
                <input
                  value={form.approvedBy}
                  onFocus={() => setHighlightedField("approvedBy")}
                  onBlur={() => setHighlightedField(null)}
                  onChange={(event) => update({ approvedBy: event.target.value })}
                />
              </label>
            )}
          </div>
          {admin && (
            <label className="vc-check">
              <input
                type="checkbox"
                checked={form.showSignature}
                onFocus={() => setHighlightedField("approvedBy")}
                onBlur={() => setHighlightedField(null)}
                onChange={(event) => update({ showSignature: event.target.checked })}
              />
              Show approver signature
            </label>
          )}
          <div className="toolbar">
            {(admin || canReadVouchers) && (
              <button
                type="button"
                className={`button ${
                  admin && !existing
                    ? "button-primary voucher-create-approve-button"
                    : "button-secondary"
                }`}
                disabled={busy || (admin && !selectedOutletId)}
                onClick={() =>
                  void save(admin && !existing ? "APPROVE" : "SAVE_DRAFT")
                }
              >
                {admin && existing
                  ? "Save changes"
                  : admin
                    ? "Create & approve"
                    : "Save draft"}
              </button>
            )}
            <button type="button" className="button button-secondary" onClick={() => setPreviewOpen(true)}><Eye size={16} /> Preview</button>
            {!admin && <button type="button" className="button button-primary" disabled={busy} onClick={() => void save("SUBMIT")}><Send size={16} /> Submit for approval</button>}
          </div>
        </section>
        <section className="panel voucher-preview-card">
          <header className="voucher-preview-heading">
            <Eye size={17} aria-hidden="true" />
            <h2>Preview</h2>
          </header>
          <div className="voucher-preview-scroll"><PaperPreview voucher={previewData} signature={signature} highlightField={highlightedField} /></div>
        </section>
      </div>
      {previewOpen && (
        <div className="advance-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setPreviewOpen(false); }}>
          <section className="advance-modal voucher-preview-dialog" role="dialog" aria-modal="true" aria-label="Voucher preview">
            <header className="advance-modal-heading"><h2>A4 preview</h2><button className="icon-button" type="button" onClick={() => setPreviewOpen(false)} aria-label="Close preview">×</button></header>
            <div className="voucher-preview-scroll"><PaperPreview voucher={previewData} signature={signature} highlightField={highlightedField} /></div>
          </section>
        </div>
      )}
    </div>
  );
}

export function VoucherImportPage() {
  const { signature } = useVoucherSignature();
  const [file, setFile] = useState<File | null>(null);
  const [previewRows, setPreviewRows] = useState<Array<{
    row: number;
    sheet: string;
    outletCode: string;
    voucherNo: string;
    voucherDate: string;
    totalPaise: number;
    errors: string[];
  }>>([]);
  const [importAsApproved, setImportAsApproved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [createdVoucherIds, setCreatedVoucherIds] = useState<string[]>([]);
  const [importedPreviewIndex, setImportedPreviewIndex] = useState<number | null>(null);
  const [importedPreview, setImportedPreview] = useState<VoucherView | null>(null);
  const previewLoading =
    importedPreviewIndex !== null &&
    importedPreview?._id !== createdVoucherIds[importedPreviewIndex];

  useEffect(() => {
    if (importedPreviewIndex === null) return;
    const id = createdVoucherIds[importedPreviewIndex];
    if (!id) return;
    const controller = new AbortController();
    void requestJson<{ voucher: VoucherView }>(`/api/vouchers/${id}`, {
      signal: controller.signal,
    })
      .then((result) => setImportedPreview(result.voucher))
      .catch((caught: unknown) => {
        if (!controller.signal.aborted)
          setError(caught instanceof Error ? caught.message : "Unable to load imported voucher.");
      });
    return () => controller.abort();
  }, [createdVoucherIds, importedPreviewIndex]);

  async function upload(mode: "preview" | "commit") {
    if (!file) return;
    const body = new FormData();
    body.set("file", file);
    body.set("mode", mode);
    body.set("importValidOnly", "true");
    body.set("importAsApproved", String(importAsApproved));
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await requestJson<{
        validCount?: number;
        invalidCount?: number;
        rows?: typeof previewRows;
        createdCount?: number;
        failedCount?: number;
        createdVoucherIds?: string[];
      }>("/api/vouchers/import", { method: "POST", body });
      if (mode === "preview") {
        setPreviewRows(result.rows ?? []);
        setMessage(`${result.validCount ?? 0} valid row(s); ${result.invalidCount ?? 0} invalid row(s).`);
      } else {
        setMessage(`${result.createdCount ?? 0} created; ${result.failedCount ?? 0} failed.`);
        const ids = result.createdVoucherIds ?? [];
        setCreatedVoucherIds(ids);
        setImportedPreview(null);
        setImportedPreviewIndex(ids.length ? 0 : null);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Excel import failed.");
    } finally {
      setBusy(false);
    }
  }

  async function downloadErrorReport() {
    const rows = previewRows.filter((row) => row.errors.length > 0);
    if (!rows.length) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/vouchers/import/error-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(result?.error ?? "Unable to download the import error report.");
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = "MFW_Voucher_Import_Errors.xlsx";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to download the error report.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="content-area">
      <header className="page-head"><div><div className="eyebrow">Finance / Admin</div><h1>Import vouchers</h1><p>Preview validation before creating submitted vouchers.</p></div><Link className="button button-secondary" href="/admin/vouchers"><ArrowLeft size={16} /> Vouchers</Link></header>
      {error && <div className="notice notice-error">{error}</div>}
      {message && <div className="notice notice-success">{message}</div>}
      <section className="panel voucher-import-panel">
        <button type="button" className="button button-secondary" onClick={async () => {
          try {
            const response = await fetch("/api/vouchers/import/template");
            if (!response.ok) throw new Error("Unable to download template.");
            const url = URL.createObjectURL(await response.blob());
            const link = document.createElement("a");
            link.href = url;
            link.download = "MFW_Voucher_Import_Template.xlsx";
            link.click();
            URL.revokeObjectURL(url);
          } catch (caught) {
            setError(caught instanceof Error ? caught.message : "Unable to download template.");
          }
        }}><Download size={16} /> Download template</button>
        <label className="vc-field">Excel .xlsx (max 2 MB)<input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(event: ChangeEvent<HTMLInputElement>) => { setFile(event.target.files?.[0] ?? null); setPreviewRows([]); setCreatedVoucherIds([]); setImportedPreviewIndex(null); setImportedPreview(null); }} /></label>
        <label className="vc-check"><input type="checkbox" checked={importAsApproved} onChange={(event) => setImportAsApproved(event.target.checked)} /> Import as APPROVED (trusted imports only)</label>
        <button type="button" className="button button-primary" disabled={busy || !file} onClick={() => void upload("preview")}>Validate and preview</button>
        {previewRows.length > 0 && (
          <>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Sheet / row</th><th>Outlet</th><th>Voucher no.</th><th>Date</th><th>Total</th><th>Result</th></tr></thead>
                <tbody>{previewRows.map((row, index) => <tr key={`${row.sheet}-${row.row}-${index}`} className={row.errors.length ? "voucher-import-invalid" : "voucher-import-valid"}><td>{row.sheet} / {row.row}</td><td>{row.outletCode}</td><td>{row.voucherNo}</td><td>{row.voucherDate}</td><td>{formatAmount(row.totalPaise)}</td><td>{row.errors.length ? row.errors.join(" ") : "Valid"}</td></tr>)}</tbody>
              </table>
            </div>
            <button type="button" className="button button-primary" disabled={busy} onClick={() => void upload("commit")}>Import valid rows only</button>
            {createdVoucherIds.length > 0 && (
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setImportedPreviewIndex(0)}
              >
                Preview imported vouchers ({createdVoucherIds.length})
              </button>
            )}
            {previewRows.some((row) => row.errors.length > 0) && (
              <button type="button" className="button button-secondary" disabled={busy} onClick={() => void downloadErrorReport()}>
                <Download size={16} /> Download error report
              </button>
            )}
          </>
        )}
      </section>
      {importedPreviewIndex !== null && (
        <div className="advance-modal-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setImportedPreviewIndex(null);
        }}>
          <section className="advance-modal voucher-preview-dialog" role="dialog" aria-modal="true" aria-label="Imported voucher preview">
            <header className="advance-modal-heading">
              <h2>Imported voucher {importedPreviewIndex + 1} of {createdVoucherIds.length}</h2>
              <button className="icon-button" type="button" onClick={() => setImportedPreviewIndex(null)} aria-label="Close preview">×</button>
            </header>
            {previewLoading ? <p>Loading voucher...</p> : importedPreview ? (
              <>
                <div className="voucher-preview-scroll">
                  <PaperPreview voucher={importedPreview} signature={signature} />
                </div>
                <div className="toolbar">
                  <button type="button" className="button button-secondary" disabled={importedPreviewIndex <= 0} onClick={() => setImportedPreviewIndex((index) => (index === null ? null : index - 1))}>Previous</button>
                  <button type="button" className="button button-secondary" disabled={importedPreviewIndex >= createdVoucherIds.length - 1} onClick={() => setImportedPreviewIndex((index) => (index === null ? null : index + 1))}>Next</button>
                </div>
              </>
            ) : <p>No voucher preview is available.</p>}
          </section>
        </div>
      )}
    </div>
  );
}

export function VoucherSignatureSettingsPage() {
  const [savedSignatures, setSavedSignatures] = useState<
    Array<{ id: string; name: string; isDefault: boolean; imageUrl: string }>
  >([]);
  const [busy, setBusy] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [previewSignature, setPreviewSignature] = useState<{
    name: string;
    imageUrl: string;
  } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/vouchers/signature?list=1", {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Unable to load saved signatures.");
        const result = (await response.json()) as {
          signatures: Array<{
            id: string;
            name: string;
            isDefault: boolean;
            imageUrl: string;
          }>;
        };
        setSavedSignatures(result.signatures);
      })
      .catch((caught: unknown) => {
        if (!controller.signal.aborted)
          setError(
            caught instanceof Error
              ? caught.message
              : "Unable to load saved signatures.",
          );
      });
    return () => controller.abort();
  }, []);

  async function uploadSignature(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    await saveSignature(file);
  }

  async function saveSignature(file: File) {
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      if (!file.type.startsWith("image/")) throw new Error("Choose a PNG or JPG image.");
      const dataUrl = await makeTransparentSignature(file);
      await requestJson("/api/vouchers/signature", {
        method: "POST",
        body: JSON.stringify({
          dataUrl,
          name: file.name.replace(/\.[^.]+$/, "").trim().slice(0, 100) || undefined,
        }),
      });
      setSuccess("Signature saved.");
      window.location.reload();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to save signature.");
    } finally {
      setBusy(false);
    }
  }

  function handleSignatureDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragActive(false);
    const file = event.dataTransfer.files[0];
    if (file && !busy) void saveSignature(file);
  }

  async function setDefaultSignature(id: string) {
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      await requestJson("/api/vouchers/signature", {
        method: "PATCH",
        body: JSON.stringify({ id }),
      });
      setSuccess("Default signature updated.");
      window.location.reload();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to set default signature.");
    } finally {
      setBusy(false);
    }
  }

  async function removeSignature(id: string) {
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      await requestJson(`/api/vouchers/signature?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      setSuccess("Signature removed.");
      window.location.reload();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to remove signature.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="content-area">
      <header className="page-head"><div><div className="eyebrow">Finance / Admin</div><h1>Voucher signature settings</h1><p>This signature is applied to all vouchers automatically.</p></div><Link className="button button-secondary" href="/admin/vouchers"><ArrowLeft size={16} /> Vouchers</Link></header>
      {error && <div className="notice notice-error">{error}</div>}
      {success && <div className="notice notice-success">{success}</div>}
      <section className="panel voucher-signature-settings">
        <div>
          <h2>Approver signature</h2>
          <p>Saved signatures stay here. The default one is applied to vouchers automatically.</p>
        </div>
        <div
          className={`voucher-signature-dropzone${dragActive ? " is-active" : ""}`}
          onDragEnter={(event) => {
            event.preventDefault();
            setDragActive(true);
          }}
          onDragOver={(event) => {
            event.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={(event) => {
            const nextTarget = event.relatedTarget;
            if (
              !(nextTarget instanceof Node) ||
              !event.currentTarget.contains(nextTarget)
            ) {
              setDragActive(false);
            }
          }}
          onDrop={handleSignatureDrop}
        >
          <div className="voucher-signature-preview">
            <Upload size={24} aria-hidden="true" />
            <strong>Add a signature</strong>
          </div>
          <p className="voucher-signature-drop-hint">
            Drag and drop a PNG or JPG here, or choose a file.
          </p>
          <div className="voucher-signature-actions">
            <button
              type="button"
              className="button button-primary"
              disabled={busy}
              onClick={() => fileRef.current?.click()}
            >
              <Upload size={16} />
              {busy ? "Processing..." : "Upload signature"}
            </button>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg"
            hidden
            disabled={busy}
            onChange={(event) => void uploadSignature(event)}
          />
        </div>
        <div className="voucher-signature-list" aria-live="polite">
          {savedSignatures.length ? (
            savedSignatures.map((item) => (
              <article className="voucher-signature-item" key={item.id}>
                <div className="voucher-signature-item-preview">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={item.imageUrl} alt={`${item.name} preview`} />
                </div>
                <div className="voucher-signature-item-info">
                  <strong>{item.name}</strong>
                  {item.isDefault && (
                    <span className="voucher-signature-default-badge">Default</span>
                  )}
                </div>
                <div className="voucher-signature-item-actions">
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() =>
                      setPreviewSignature({
                        name: item.name,
                        imageUrl: item.imageUrl,
                      })
                    }
                  >
                    <Eye size={15} />
                    Preview
                  </button>
                  {!item.isDefault && (
                    <button
                      type="button"
                      className="button button-secondary"
                      disabled={busy}
                      onClick={() => void setDefaultSignature(item.id)}
                    >
                      Set as default
                    </button>
                  )}
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={busy}
                    onClick={() => void removeSignature(item.id)}
                  >
                    Delete
                  </button>
                </div>
              </article>
            ))
          ) : (
            <p className="voucher-signature-empty">No saved signatures yet.</p>
          )}
        </div>
      </section>
      {previewSignature && (
        <div
          className="advance-modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setPreviewSignature(null);
          }}
        >
          <section
            className="advance-modal voucher-signature-preview-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="voucher-signature-preview-title"
          >
            <header className="advance-modal-heading">
              <h2 id="voucher-signature-preview-title">
                {previewSignature.name}
              </h2>
              <button
                className="icon-button"
                type="button"
                onClick={() => setPreviewSignature(null)}
                aria-label="Close signature preview"
              >
                ×
              </button>
            </header>
            <div className="voucher-signature-preview-modal-body">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={previewSignature.imageUrl}
                alt={`${previewSignature.name} full preview`}
              />
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

export function VoucherReportExportCard({
  outlets,
}: {
  outlets: VoucherOutlet[];
}) {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
  }).format(new Date());
  const [fromDate, setFromDate] = useState(`${today.slice(0, 7)}-01`);
  const [toDate, setToDate] = useState(today);
  const [scope, setScope] = useState<"ALL" | "SELECTED" | "SINGLE">("ALL");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [singleOutletId, setSingleOutletId] = useState("");
  const [outletSearch, setOutletSearch] = useState("");
  const [statuses, setStatuses] = useState<string[]>(["APPROVED"]);
  const [source, setSource] = useState("ALL");
  const [voucherNos, setVoucherNos] = useState("");
  const [layout, setLayout] = useState("ALL_IN_ONE");
  const [summary, setSummary] = useState<{ count: number; totalPaise: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const makeParams = useCallback(() => {
    const params = new URLSearchParams({
      outletScope: scope,
      fromDate,
      toDate,
      source,
      layout,
    });
    if (scope === "SINGLE" && singleOutletId) params.set("outletId", singleOutletId);
    if (scope === "SELECTED")
      selectedIds.forEach((id) => params.append("outletIdSelected", id));
    statuses.forEach((status) => params.append("status", status));
    if (voucherNos.trim()) params.set("voucherNos", voucherNos.trim());
    return params;
  }, [fromDate, layout, scope, selectedIds, singleOutletId, source, statuses, toDate, voucherNos]);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      void requestJson<{ count: number; totalPaise: number }>(
        `/api/vouchers/export/summary?${makeParams()}`,
      )
        .then((result) => active && setSummary(result))
        .catch((caught: unknown) =>
          active &&
          setError(caught instanceof Error ? caught.message : "Unable to calculate export total."),
        );
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [makeParams]);

  function applyDatePreset(preset: string) {
    const end = new Date(`${today}T00:00:00.000Z`);
    const start = new Date(end);
    if (preset === "Today") {
      // Start and end are the same business date.
    } else if (preset === "This week") {
      start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
    } else if (preset === "This month") {
      start.setUTCDate(1);
    } else if (preset === "Last month") {
      start.setUTCDate(1);
      start.setUTCMonth(start.getUTCMonth() - 1);
      end.setUTCDate(0);
    } else if (preset === "Financial year") {
      const startYear =
        end.getUTCMonth() >= 3 ? end.getUTCFullYear() : end.getUTCFullYear() - 1;
      start.setUTCFullYear(startYear, 3, 1);
      end.setUTCFullYear(startYear + 1, 2, 31);
    } else {
      return;
    }
    setFromDate(start.toISOString().slice(0, 10));
    setToDate(end.toISOString().slice(0, 10));
  }

  async function exportFile() {
    if (fromDate > toDate) {
      setError("From date must be on or before To date.");
      return;
    }
    if (!statuses.length) {
      setError("Select at least one voucher status.");
      return;
    }
    if (
      (scope === "SINGLE" && !singleOutletId) ||
      (scope === "SELECTED" && !selectedIds.length)
    ) {
      setError("Choose at least one outlet.");
      return;
    }
    if (layout === "SEPARATE_VOUCHER_ZIP" && (summary?.count ?? 0) > 200) {
      setError("Per-voucher ZIP is limited to 200 vouchers. Choose another layout.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/vouchers/export?${makeParams()}`, {
        cache: "no-store",
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error ?? "Voucher export failed.");
      }
      const blob = await response.blob();
      const disposition = response.headers.get("content-disposition") ?? "";
      const fileName =
        /filename="([^"]+)"/.exec(disposition)?.[1] ?? "MFW_Vouchers.xlsx";
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setMessage(`Exported ${summary?.count ?? 0} voucher(s).`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Voucher export failed.");
    } finally {
      setBusy(false);
    }
  }

  const visibleOutlets = outlets.filter((outlet) =>
    `${outlet.code} ${outlet.name}`.toLowerCase().includes(outletSearch.toLowerCase()),
  );
  return (
    <section className="panel voucher-report-export">
      <header className="panel-heading">
        <div><h2>Vouchers Excel</h2><p>Export vouchers with outlet, date, status, and source filters.</p></div>
      </header>
      {error && <div className="notice notice-error">{error}</div>}
      {message && <div className="notice notice-success">{message}</div>}
      <div className="form-grid">
        <label className="field">
          <span>Outlet scope</span>
          <select value={scope} onChange={(event) => setScope(event.target.value as typeof scope)}>
            <option value="ALL">All outlets</option>
            <option value="SELECTED">Selected outlets</option>
            <option value="SINGLE">Single outlet</option>
          </select>
        </label>
        {scope === "SINGLE" && (
          <label className="field">
            <span>Outlet</span>
            <select value={singleOutletId} onChange={(event) => setSingleOutletId(event.target.value)}>
              <option value="">Select outlet</option>
              {outlets.map((outlet) => <option key={outlet._id} value={outlet._id}>{outlet.code} · {outlet.name}</option>)}
            </select>
          </label>
        )}
        {scope === "SELECTED" && (
          <div className="field voucher-outlet-multiselect">
            <label><span>Search outlets</span><input value={outletSearch} onChange={(event) => setOutletSearch(event.target.value)} /></label>
            <div className="toolbar">
              <button type="button" className="button button-secondary" onClick={() => setSelectedIds(outlets.map((outlet) => outlet._id))}>Select all</button>
              <button type="button" className="button button-secondary" onClick={() => setSelectedIds([])}>Clear</button>
            </div>
            {visibleOutlets.map((outlet) => (
              <label className="report-outlet-option" key={outlet._id}>
                <input type="checkbox" checked={selectedIds.includes(outlet._id)} onChange={(event) => setSelectedIds((current) => event.target.checked ? [...current, outlet._id] : current.filter((id) => id !== outlet._id))} />
                <span>{outlet.code} · {outlet.name}</span>
              </label>
            ))}
          </div>
        )}
        <label className="field">
          <span>Date preset</span>
          <select defaultValue="This month" onChange={(event) => applyDatePreset(event.target.value)}>
            {["Today", "This week", "This month", "Last month", "Financial year", "Custom"].map((item) => <option key={item}>{item}</option>)}
          </select>
        </label>
        <label className="field"><span>From</span><input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} /></label>
        <label className="field"><span>To</span><input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} /></label>
        <label className="field"><span>Voucher no. search (comma-separated)</span><input value={voucherNos} onChange={(event) => setVoucherNos(event.target.value)} /></label>
        <label className="field">
          <span>Source</span>
          <select value={source} onChange={(event) => setSource(event.target.value)}>
            <option value="ALL">All</option><option value="MANUAL">Manual</option><option value="EXCEL_IMPORT">Excel import</option>
          </select>
        </label>
        <label className="field">
          <span>Export layout</span>
          <select value={layout} onChange={(event) => setLayout(event.target.value)}>
            <option value="ALL_IN_ONE">Single workbook · Vouchers + Details</option>
            <option value="OUTLET_WISE">Outlet-wise sheets + Summary</option>
            <option value="SEPARATE_OUTLET_ZIP">Separate workbook per outlet (.zip)</option>
            <option value="SEPARATE_VOUCHER_ZIP">Separate workbook per voucher (.zip)</option>
          </select>
        </label>
      </div>
      <fieldset className="voucher-status-filter">
        <legend>Status (default: APPROVED)</legend>
        {(["APPROVED", "SUBMITTED", "REJECTED", "DRAFT"] as const).map((value) => (
          <label className="vc-check" key={value}>
            <input type="checkbox" checked={statuses.includes(value)} onChange={(event) => setStatuses((current) => event.target.checked ? [...current, value] : current.filter((item) => item !== value))} />
            {value}
          </label>
        ))}
      </fieldset>
      <div className="toolbar">
        <strong>{summary ? `${summary.count} vouchers match · ${formatAmount(summary.totalPaise)}` : "Calculating matching vouchers..."}</strong>
        <button type="button" className="button button-primary" disabled={busy || !summary || !summary.count} onClick={() => void exportFile()}>
          <FileSpreadsheet size={16} /> {busy ? "Preparing file..." : "Export Excel"}
        </button>
      </div>
      {layout === "SEPARATE_VOUCHER_ZIP" && (summary?.count ?? 0) > 200 && (
        <p className="sub-cell">Per-voucher ZIP exports are limited to 200 files.</p>
      )}
    </section>
  );
}

export function VoucherPrintPage({
  vouchers,
  mode,
  initialTextStyle = "normal",
}: {
  vouchers: VoucherView[];
  mode: "download" | "print";
  initialTextStyle?: TextStyle;
}) {
  const {
    signature,
    loaded: signatureLoaded,
    error: signatureError,
  } = useVoucherSignature();
  const [textStyle, setTextStyle] = useState<TextStyle>(initialTextStyle);
  const portalTarget = useSyncExternalStore(
    subscribeToPortalTarget,
    getPortalTarget,
    getServerPortalTarget,
  );
  useEffect(() => {
    if (!portalTarget || !signatureLoaded || signatureError) return;
    const timer = window.setTimeout(() => window.print(), 400);
    return () => window.clearTimeout(timer);
  }, [portalTarget, signatureError, signatureLoaded]);
  if (!portalTarget) return null;
  return createPortal(
    <div className={`vc-print-portal vc-print-standalone ${VOUCHER_FONT_VARS}`}>
      {signatureError && (
        <div className="notice notice-error" role="alert">
          {signatureError}
        </div>
      )}
      <div className="voucher-print-toolbar">
        <label>Text style<select value={textStyle} onChange={(event) => setTextStyle(event.target.value as TextStyle)}>{["normal", "hand1", "hand2", "hand3", "hand4", "hand5", "hand6", "hand7"].map((item) => <option key={item} value={item}>{item === "normal" ? "Normal" : `Hand ${item.slice(4)}`}</option>)}</select></label>
        <button
          type="button"
          className="button button-primary"
          disabled={!signatureLoaded || Boolean(signatureError)}
          onClick={() => window.print()}
        >
          {mode === "download" ? <Download size={16} /> : <Printer size={16} />}
          {signatureLoaded
            ? mode === "download"
              ? "Save as PDF"
              : "Print"
            : "Loading signature..."}
        </button>
      </div>
      {Array.from({ length: Math.ceil(vouchers.length / 2) }, (_, index) => {
        const pair = vouchers.slice(index * 2, index * 2 + 2);
        return (
          <div className="vc-sheet" key={pair[0]?._id ?? index}>
            {pair.map((voucher, pairIndex) => (
              <Fragment key={voucher._id}>
                {pairIndex === 1 && <div className="vc-cut" aria-hidden="true" />}
                <div className="vc-slot"><VoucherPaper data={voucherToPaper(voucher)} textStyle={textStyle} signature={signature} companyName={getVoucherCompanyName(voucher.outlet?.name)} /></div>
              </Fragment>
            ))}
            {pair.length === 1 && <><div className="vc-cut" aria-hidden="true" /><div className="vc-slot" /></>}
          </div>
        );
      })}
    </div>,
    portalTarget,
  );
}
