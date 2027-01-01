"use client";

import {
  Fragment,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type DragEvent,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  Caveat,
  Covered_By_Your_Grace,
  Indie_Flower,
  Kalam,
  Patrick_Hand,
  Reenie_Beanie,
  Shadows_Into_Light,
} from "next/font/google";
import {
  ArrowLeft,
  ArrowRight,
  CirclePlus,
  Copy,
  Eraser,
  Printer,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  formatIndianAmountInWords,
  formatRupees,
  parseAmountToPaise,
} from "@/lib/voucher-format";
import { DEFAULT_VOUCHER_COMPANY_NAME } from "@/lib/voucher-company";

/* ---------- Handwriting fonts (3 options) ---------- */
const hand1 = Caveat({ subsets: ["latin"], variable: "--vc-font-1", display: "swap" });
const hand2 = Kalam({
  subsets: ["latin", "devanagari"],
  weight: ["400"],
  variable: "--vc-font-2",
  display: "swap",
});
const hand3 = Patrick_Hand({
  subsets: ["latin"],
  weight: "400",
  variable: "--vc-font-3",
  display: "swap",
});
const hand4 = Shadows_Into_Light({
  subsets: ["latin"],
  weight: "400",
  variable: "--vc-font-4",
  display: "swap",
});
const hand5 = Indie_Flower({
  subsets: ["latin"],
  weight: "400",
  variable: "--vc-font-5",
  display: "swap",
});
const hand6 = Reenie_Beanie({
  subsets: ["latin"],
  weight: "400",
  variable: "--vc-font-6",
  display: "swap",
});
const hand7 = Covered_By_Your_Grace({
  subsets: ["latin"],
  weight: "400",
  variable: "--vc-font-7",
  display: "swap",
});
export const VOUCHER_FONT_VARS = [
  hand1.variable,
  hand2.variable,
  hand3.variable,
  hand4.variable,
  hand5.variable,
  hand6.variable,
  hand7.variable,
].join(" ");
const FONT_VARS = VOUCHER_FONT_VARS;

/* ---------- Types ---------- */
export type VoucherRow = {
  text: string;
  amount: string;
};

export type VoucherData = {
  receivedFrom: string;
  voucherNumber: string;
  date: string;
  wordsAuto: boolean;
  words: string;
  onAccount: string;
  name: string;
  rows: VoucherRow[];
  receivedBy: string;
  approvedBy: string;
  showSignature: boolean;
};

export type TextStyle =
  | "normal"
  | "hand1"
  | "hand2"
  | "hand3"
  | "hand4"
  | "hand5"
  | "hand6"
  | "hand7";

const TEXT_STYLES: { id: TextStyle; label: string }[] = [
  { id: "normal", label: "Normal" },
  { id: "hand1", label: "Hand 1" },
  { id: "hand2", label: "Hand 2" },
  { id: "hand3", label: "Hand 3" },
  { id: "hand4", label: "Hand 4" },
  { id: "hand5", label: "Hand 5" },
  { id: "hand6", label: "Hand 6" },
  { id: "hand7", label: "Hand 7" },
];

const MAX_ROWS = 8;
const SHEET_WIDTH_MM = 210;

/* ---------- Signature storage (browser me save, refresh pe nahi jayega) ---------- */
const SIGN_KEY = "lm-voucher-approver-signature";
const SIGN_EVENT = "lm-voucher-signature-change";

function subscribeSignature(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(SIGN_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(SIGN_EVENT, callback);
  };
}
function getSignatureSnapshot(): string {
  try {
    return window.localStorage.getItem(SIGN_KEY) ?? "";
  } catch {
    return "";
  }
}
const getSignatureServerSnapshot = () => "";

function writeSignature(value: string | null): boolean {
  try {
    if (value) window.localStorage.setItem(SIGN_KEY, value);
    else window.localStorage.removeItem(SIGN_KEY);
    window.dispatchEvent(new Event(SIGN_EVENT));
    return true;
  } catch {
    return false;
  }
}

/**
 * Signature ki photo -> transparent PNG (digital signature jaisa).
 * 1. paper ka soft background estimate karta hai (shadow/light ka farq hat jata hai)
 * 2. jahan pen ki ink hai wahi rakhta hai, baaki transparent
 * 3. ink ko saaf dark colour deta hai, aur khaali kinare crop kar deta hai
 */
export async function makeTransparentSignature(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("load"));
      el.src = url;
    });

    const scale = Math.min(1, 1200 / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("canvas");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const src = ctx.getImageData(0, 0, w, h);

    // soft background map: chhota karke wapas bada
    const small = document.createElement("canvas");
    small.width = Math.max(1, Math.round(w / 16));
    small.height = Math.max(1, Math.round(h / 16));
    const sctx = small.getContext("2d");
    if (!sctx) throw new Error("canvas");
    sctx.imageSmoothingQuality = "high";
    sctx.drawImage(canvas, 0, 0, small.width, small.height);

    const bgCanvas = document.createElement("canvas");
    bgCanvas.width = w;
    bgCanvas.height = h;
    const bctx = bgCanvas.getContext("2d", { willReadFrequently: true });
    if (!bctx) throw new Error("canvas");
    bctx.imageSmoothingEnabled = true;
    bctx.imageSmoothingQuality = "high";
    bctx.drawImage(small, 0, 0, w, h);
    const bg = bctx.getImageData(0, 0, w, h).data;

    const px = src.data;

    // 1) ink mask: jahan pen hai wahi dark + opaque, baaki transparent
    for (let i = 0; i < px.length; i += 4) {
      const lum = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
      const bgLum = Math.max(1, 0.299 * bg[i] + 0.587 * bg[i + 1] + 0.114 * bg[i + 2]);
      const darkness = 1 - Math.min(1, lum / bgLum);

      let a = (darkness - 0.08) / 0.2;
      a = a <= 0 ? 0 : a >= 1 ? 1 : a * a * (3 - 2 * a);

      px[i] = 10;
      px[i + 1] = 10;
      px[i + 2] = 10;
      px[i + 3] = Math.round(a * 255);
    }

    // 2) chhote dhabbe / dots hatao: sirf bade connected strokes (asli signature) rakho
    const CELL = 12;
    const gw = Math.ceil(w / CELL);
    const gh = Math.ceil(h / CELL);
    const cellInk = new Uint32Array(gw * gh);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (px[(y * w + x) * 4 + 3] > 60) {
          cellInk[Math.floor(y / CELL) * gw + Math.floor(x / CELL)] += 1;
        }
      }
    }

    const label = new Int32Array(gw * gh).fill(-1);
    const weights: number[] = [];
    for (let start = 0; start < cellInk.length; start += 1) {
      if (cellInk[start] < 2 || label[start] !== -1) continue;
      const id = weights.length;
      let weight = 0;
      const stack = [start];
      label[start] = id;
      while (stack.length) {
        const cell = stack.pop() as number;
        weight += cellInk[cell];
        const cx = cell % gw;
        const cy = Math.floor(cell / gw);
        for (let dy = -2; dy <= 2; dy += 1) {
          for (let dx = -2; dx <= 2; dx += 1) {
            const nx = cx + dx;
            const ny = cy + dy;
            if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
            const n = ny * gw + nx;
            if (cellInk[n] >= 2 && label[n] === -1) {
              label[n] = id;
              stack.push(n);
            }
          }
        }
      }
      weights.push(weight);
    }

    if (!weights.length) throw new Error("empty");
    const maxWeight = Math.max(...weights);
    const keep = weights.map((weight) => weight >= maxWeight * 0.12);

    let minX = w;
    let minY = h;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const alphaIndex = (y * w + x) * 4 + 3;
        if (px[alphaIndex] === 0) continue;
        const group = label[Math.floor(y / CELL) * gw + Math.floor(x / CELL)];
        if (group === -1 || !keep[group]) {
          px[alphaIndex] = 0; // dhabba hata diya
          continue;
        }
        if (px[alphaIndex] > 60) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) throw new Error("empty");
    ctx.putImageData(src, 0, 0);
    const pad = Math.round(Math.max(w, h) * 0.02);
    const x0 = Math.max(0, minX - pad);
    const y0 = Math.max(0, minY - pad);
    const cw = Math.min(w, maxX + pad) - x0;
    const ch = Math.min(h, maxY + pad) - y0;
    const outScale = Math.min(1, 700 / cw);
    const out = document.createElement("canvas");

    out.width = Math.max(1, Math.round(cw * outScale));
    out.height = Math.max(1, Math.round(ch * outScale));
    const octx = out.getContext("2d");
    if (!octx) throw new Error("canvas");
    octx.imageSmoothingQuality = "high";
    octx.drawImage(canvas, x0, y0, cw, ch, 0, 0, out.width, out.height);
    return out.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/* ---------- Helpers ---------- */
const subscribeToHydration = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

// Sirf date pehle se bhari hoti hai, baaki sab blank
function makeBlankVoucher(today: string): VoucherData {
  return {
    receivedFrom: "",
    voucherNumber: "",
    date: today,
    wordsAuto: true,
    words: "",
    onAccount: "",
    name: "",
    rows: [{ text: "", amount: "" }],
    receivedBy: "",
    approvedBy: "",
    showSignature: true,
  };
}

function displayDate(value: string): string {
  if (!value) return "\u00a0";
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

function hasAnyAmount(data: VoucherData): boolean {
  return data.rows.some((row) => row.amount.trim() !== "");
}

function totalPaiseOf(data: VoucherData): number {
  return data.rows.reduce((sum, row) => sum + parseAmountToPaise(row.amount), 0);
}

function splitPaise(paise: number): { rs: string; ps: string } {
  return {
    rs: formatRupees(Math.floor(paise / 100)),
    ps: String(paise % 100).padStart(2, "0"),
  };
}

function amountSummary(data: VoucherData): string {
  if (!hasAnyAmount(data)) return "Empty";
  const { rs, ps } = splitPaise(totalPaiseOf(data));
  return `Rs. ${rs}.${ps}`;
}

/* ------------------------------------------------------------------ */
/* One voucher (same component for preview and print)                  */
/* ------------------------------------------------------------------ */
export function VoucherPaper({
  data,
  textStyle,
  signature,
  companyName = DEFAULT_VOUCHER_COMPANY_NAME,
  highlightField,
}: {
  data: VoucherData;
  textStyle: TextStyle;
  signature: string;
  companyName?: string;
  highlightField?: string | null;
}) {
  const hasAmount = hasAnyAmount(data);
  const total = splitPaise(totalPaiseOf(data));
  const words = data.wordsAuto
    ? hasAmount
      ? formatIndianAmountInWords(totalPaiseOf(data))
      : ""
    : data.words;
  const highlightWords =
    highlightField === "words" ||
    (highlightField === "amount" && data.wordsAuto);

  const visibleRows = data.rows
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => row.text.trim() !== "" || row.amount.trim() !== "");
  const bodyRows = visibleRows.length
    ? `repeat(${visibleRows.length}, auto) 1fr`
    : "1fr";

  const className =
    textStyle === "normal" ? "vc-voucher" : `vc-voucher vc-hand vc-${textStyle}`;

  return (
    <article className={className}>
      {/* Row 1: title in the center, No. on the right */}
      <div className="vc-top">
        <div
          className={`vc-title${companyName === "Krishna Hospitality" ? " vc-title-krishna" : ""}`}
        >
          {companyName}
        </div>
        <div
          className="vc-no"
          data-vc-highlight={highlightField === "voucherNumber" ? "true" : undefined}
        >
          <span className="vc-lbl">No. :</span>
          <div className="vc-fill vc-val">{data.voucherNumber || "\u00a0"}</div>
        </div>
      </div>

      {/* Row 2: Received From on the left, DATE under No. */}
      <div className="vc-row2">
        <div
          className="vc-rf"
          data-vc-highlight={highlightField === "receivedFrom" ? "true" : undefined}
        >
          <span className="vc-lbl">Received From:</span>
          <span className="vc-val">{data.receivedFrom}</span>
        </div>
        <div
          className="vc-date"
          data-vc-highlight={highlightField === "date" ? "true" : undefined}
        >
          <span className="vc-lbl">DATE :</span>
          <div className="vc-fill vc-val">{displayDate(data.date)}</div>
        </div>
      </div>

      <div
        className="vc-line-row vc-words-row"
        data-vc-highlight={highlightWords ? "true" : undefined}
      >
        <span className="vc-lbl vc-lbl-2">
          Sum of Rupees
          <small>(In Words)</small>
        </span>
        <div className="vc-fill vc-val">{words || "\u00a0"}</div>
      </div>

      <div
        className="vc-line-row"
        data-vc-highlight={highlightField === "onAccount" ? "true" : undefined}
      >
        <span className="vc-lbl">On Account of</span>
        <div className="vc-fill vc-val">{data.onAccount || "\u00a0"}</div>
      </div>

      <div
        className="vc-line-row"
        data-vc-highlight={highlightField === "name" ? "true" : undefined}
      >
        <span className="vc-lbl">NAME</span>
        <div className="vc-fill vc-val">{data.name || "\u00a0"}</div>
      </div>

      <div
        className="vc-box"
        data-vc-highlight-column={
          highlightField === "details"
            ? "details"
            : highlightField === "amount"
              ? "amount"
              : undefined
        }
      >
        <div className="vc-box-head">
          <div className="vc-c-details">DETAILS</div>
          <div className="vc-c-rs">Rs.</div>
          <div className="vc-c-ps">Ps.</div>
        </div>

        <div className="vc-box-body" style={{ gridTemplateRows: bodyRows }}>
          {visibleRows.map(({ row, index }) => {
            const filled = row.amount.trim() !== "";
            const parts = splitPaise(parseAmountToPaise(row.amount));
            return (
              <Fragment key={index}>
                <div className="vc-c-details vc-drow">
                  <span className="vc-val vc-detail-val">{row.text}</span>
                </div>
                <div
                  className="vc-c-rs vc-amt vc-val"
                >
                  {filled ? parts.rs : ""}
                </div>
                <div
                  className="vc-c-ps vc-amt vc-val"
                >
                  {filled ? parts.ps : ""}
                </div>
              </Fragment>
            );
          })}
          {/* filler row: vertical lines box ke neeche tak jaati hain */}
          <div className="vc-c-details" />
          <div className="vc-c-rs" />
          <div className="vc-c-ps" />
        </div>

        <div className="vc-box-total">
          <div className="vc-c-details">TOTAL :</div>
          <div className="vc-c-rs vc-amt vc-val">{hasAmount ? total.rs : ""}</div>
          <div className="vc-c-ps vc-amt vc-val">{hasAmount ? total.ps : ""}</div>
        </div>
      </div>

      <div className="vc-foot">
        <div
          className="vc-foot-left"
          data-vc-highlight={highlightField === "receivedBy" ? "true" : undefined}
        >
          <span className="vc-lbl">Received by :</span>
          <span className="vc-val">{data.receivedBy}</span>
        </div>
        <div
          className="vc-foot-right"
          data-vc-highlight={highlightField === "approvedBy" ? "true" : undefined}
        >
          <span className="vc-lbl">Approved by :</span>
          <span className="vc-val">{data.approvedBy}</span>
          <span
            className={`vc-signature-slot${signature && data.showSignature ? " has-signature" : ""}`}
            aria-hidden="true"
          >
            {signature && data.showSignature ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img className="vc-sign" src={signature} alt="" />
            ) : null}
          </span>
        </div>
      </div>
    </article>
  );
}

/* ------------------------------------------------------------------ */
/* One A4 sheet = voucher 1 (top) + cut line + voucher 2 (bottom)      */
/* ------------------------------------------------------------------ */
function VoucherSheet({
  vouchers,
  textStyle,
  signature,
  active,
  onSelect,
}: {
  vouchers: VoucherData[];
  textStyle: TextStyle;
  signature: string;
  active?: number;
  onSelect?: (index: number) => void;
}) {
  return (
    <div className="vc-sheet">
      {vouchers.map((data, index) => {
        const interactive = Boolean(onSelect);
        const className = [
          "vc-slot",
          interactive ? "is-clickable" : "",
          interactive && active === index ? "is-active" : "",
        ]
          .filter(Boolean)
          .join(" ");

        return (
          <Fragment key={index}>
            {index === 1 && <div className="vc-cut" aria-hidden="true" />}
            <div
              className={className}
              {...(onSelect
                ? {
                    role: "button",
                    tabIndex: 0,
                    "aria-label": `Edit voucher ${index + 1}`,
                    onClick: () => onSelect(index),
                    onKeyDown: (event: KeyboardEvent) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onSelect(index);
                      }
                    },
                  }
                : {})}
            >
              {interactive && (
                <span className="vc-slot-tag">Voucher {index + 1}</span>
              )}
              <VoucherPaper data={data} textStyle={textStyle} signature={signature} />
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */
export function AddVoucherPage({
  today,
}: {
  preparedBy?: string;
  today: string;
}) {
  const [vouchers, setVouchers] = useState<VoucherData[]>(() => [
    makeBlankVoucher(today),
    makeBlankVoucher(today),
  ]);
  const [active, setActive] = useState(0);
  const [textStyle, setTextStyle] = useState<TextStyle>("normal");
  const [previewScale, setPreviewScale] = useState(1);
  const [signBusy, setSignBusy] = useState(false);
  const [signError, setSignError] = useState("");
  const [signDragActive, setSignDragActive] = useState(false);
  const previewRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const portalReady = useSyncExternalStore(
    subscribeToHydration,
    getClientSnapshot,
    getServerSnapshot,
  );
  const signature = useSyncExternalStore(
    subscribeSignature,
    getSignatureSnapshot,
    getSignatureServerSnapshot,
  );

  const current = vouchers[active];
  const autoWords = hasAnyAmount(current)
    ? formatIndianAmountInWords(totalPaiseOf(current))
    : "";

  useEffect(() => {
    const preview = previewRef.current;
    if (!preview) return;

    const updateScale = () => {
      const widthInPixels = (SHEET_WIDTH_MM * 96) / 25.4;
      setPreviewScale(Math.min(1, preview.clientWidth / widthInPixels));
    };

    const observer = new ResizeObserver(updateScale);
    observer.observe(preview);
    updateScale();
    return () => observer.disconnect();
  }, []);

  function patch(partial: Partial<VoucherData>) {
    setVouchers((list) =>
      list.map((item, index) =>
        index === active ? { ...item, ...partial } : item,
      ),
    );
  }

  function patchRow(rowIndex: number, partial: Partial<VoucherRow>) {
    patch({
      rows: current.rows.map((row, i) =>
        i === rowIndex ? { ...row, ...partial } : row,
      ),
    });
  }

  function addRow() {
    if (current.rows.length >= MAX_ROWS) return;
    patch({ rows: [...current.rows, { text: "", amount: "" }] });
  }

  function removeRow(rowIndex: number) {
    if (current.rows.length <= 1) {
      patch({ rows: [{ text: "", amount: "" }] });
      return;
    }
    patch({ rows: current.rows.filter((_, i) => i !== rowIndex) });
  }

  function clearActive() {
    patch(makeBlankVoucher(today));
  }

  function copyFirstToSecond() {
    setVouchers((list) => [
      list[0],
      { ...list[0], rows: list[0].rows.map((row) => ({ ...row })) },
    ]);
    setActive(1);
  }

  async function handleSignatureFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    await processSignatureFile(file);
  }

  async function processSignatureFile(file: File) {
    if (!file.type.startsWith("image/")) {
      setSignError("Sirf image file (PNG ya JPG) upload karo.");
      return;
    }

    setSignBusy(true);
    setSignError("");
    try {
      const png = await makeTransparentSignature(file);
      if (!writeSignature(png)) {
        setSignError("Signature browser me save nahi ho paya (storage band ya full hai).");
      }
    } catch (error) {
      setSignError(
        error instanceof Error && error.message === "empty"
          ? "Signature nahi mila. Safed kagaz par pen se kiye signature ki saaf photo upload karo."
          : "Image process nahi ho payi. Dusri photo try karo.",
      );
    } finally {
      setSignBusy(false);
    }
  }

  function handleSignatureDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setSignDragActive(false);
    const file = event.dataTransfer.files[0];
    if (file && !signBusy) void processSignatureFile(file);
  }

  function removeSignature() {
    setSignError("");
    writeSignature(null);
  }

  return (
    <div className={`content-area ${FONT_VARS}`}>
      <header className="page-head">
        <div>
          <div className="eyebrow">Finance</div>
          <h1>Add Voucher</h1>
          <p>
            Fill voucher 1, save it, then fill voucher 2. Both print on one A4
            page.
          </p>
        </div>
      </header>

      <div className="vc-page">
        {/* ------------------------- FORM ------------------------- */}
        <section className="vc-card">
          <div className="vc-tabs">
            {vouchers.map((item, index) => (
              <button
                key={index}
                type="button"
                className={`vc-tab${active === index ? " is-active" : ""}`}
                onClick={() => setActive(index)}
              >
                <strong>Voucher {index + 1}</strong>
                <span>{amountSummary(item)}</span>
              </button>
            ))}
          </div>

          <div className="vc-card-head">
            <h2>Voucher {active + 1} details</h2>
            <span className="vc-hint">Preview updates as you type</span>
          </div>

          <div className="vc-grid">
            <label className="vc-field">
              Voucher no.
              <input
                value={current.voucherNumber}
                onChange={(event) => patch({ voucherNumber: event.target.value })}
              />
            </label>
            <label className="vc-field">
              Date
              <input
                type="date"
                value={current.date}
                onChange={(event) => patch({ date: event.target.value })}
              />
            </label>
            <label className="vc-field vc-field-wide">
              Received from
              <input
                value={current.receivedFrom}
                onChange={(event) => patch({ receivedFrom: event.target.value })}
              />
            </label>

            <div className="vc-field vc-field-wide">
              <label className="vc-field">
                Sum of Rupees (in words)
                <input
                  value={current.wordsAuto ? autoWords : current.words}
                  disabled={current.wordsAuto}
                  onChange={(event) => patch({ words: event.target.value })}
                />
              </label>
              <label className="vc-check">
                <input
                  type="checkbox"
                  checked={current.wordsAuto}
                  onChange={(event) =>
                    patch({
                      wordsAuto: event.target.checked,
                      words: event.target.checked ? current.words : autoWords,
                    })
                  }
                />
                Total amount se words automatic banao
              </label>
            </div>

            <label className="vc-field vc-field-wide">
              On account of
              <input
                value={current.onAccount}
                onChange={(event) => patch({ onAccount: event.target.value })}
              />
            </label>
            <label className="vc-field vc-field-wide">
              NAME
              <input
                value={current.name}
                onChange={(event) => patch({ name: event.target.value })}
              />
            </label>
          </div>

          <div className="vc-sub-row">
            <h3 className="vc-sub">Details &amp; amounts</h3>
            <span className="vc-hint">Total apne aap judta hai</span>
          </div>
          <div className="vc-rows">
            {current.rows.map((row, index) => (
              <div className="vc-rowedit" key={index}>
                <textarea
                  aria-label={`Details line ${index + 1}`}
                  placeholder={`Details ${index + 1}`}
                  rows={2}
                  value={row.text}
                  onChange={(event) => patchRow(index, { text: event.target.value })}
                />
                <input
                  type="number"
                  min="0"
                  max="1000000000"
                  step="0.01"
                  inputMode="decimal"
                  aria-label={`Amount ${index + 1}`}
                  placeholder="Amount"
                  value={row.amount}
                  onChange={(event) => patchRow(index, { amount: event.target.value })}
                />
                <button
                  className="vc-x"
                  type="button"
                  aria-label={`Remove row ${index + 1}`}
                  onClick={() => removeRow(index)}
                >
                  <X size={17} />
                </button>
              </div>
            ))}
          </div>
          <p className="vc-hint">
            Max {MAX_ROWS} rows. Reason bahut lamba na likho, warna voucher ki
            height badh jayegi.
          </p>

          <div className="vc-grid vc-grid-gap">
            <label className="vc-field">
              Received by
              <input
                value={current.receivedBy}
                onChange={(event) => patch({ receivedBy: event.target.value })}
              />
            </label>
            <label className="vc-field">
              Approved by
              <input
                value={current.approvedBy}
                onChange={(event) => patch({ approvedBy: event.target.value })}
              />
            </label>
          </div>

          {/* ---------- Approved by signature ---------- */}
          <div className="vc-sign-box">
            <div className="vc-sign-head">
              <strong>Approved by signature</strong>
              <label className="vc-check">
                <input
                  type="checkbox"
                  checked={current.showSignature}
                  onChange={(event) => patch({ showSignature: event.target.checked })}
                />
                Is voucher me lagao
              </label>
            </div>

            <div
              className={`vc-sign-drop-zone${signDragActive ? " is-dragging" : ""}`}
              onDragEnter={(event) => {
                event.preventDefault();
                setSignDragActive(true);
              }}
              onDragOver={(event) => {
                event.preventDefault();
                setSignDragActive(true);
              }}
              onDragLeave={(event) => {
                const nextTarget = event.relatedTarget;
                if (
                  !(nextTarget instanceof Node) ||
                  !event.currentTarget.contains(nextTarget)
                ) {
                  setSignDragActive(false);
                }
              }}
              onDrop={handleSignatureDrop}
            >
              {signature ? (
                <div className="vc-sign-saved">
                  <div className="vc-sign-thumb">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={signature} alt="Saved signature" />
                  </div>
                  <div className="vc-sign-btns">
                    <button
                      type="button"
                      className="vc-btn vc-btn-ghost"
                      disabled={signBusy}
                      onClick={() => fileRef.current?.click()}
                    >
                      <Upload size={15} />
                      Change
                    </button>
                    <button
                      type="button"
                      className="vc-btn vc-btn-ghost"
                      onClick={removeSignature}
                    >
                      <Trash2 size={15} />
                      Clear
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="vc-btn vc-btn-ghost vc-wide-btn"
                  disabled={signBusy}
                  onClick={() => fileRef.current?.click()}
                >
                  <Upload size={16} />
                  {signBusy ? "Processing..." : "Upload signature"}
                </button>
              )}
              <p className="vc-sign-drop-hint">
                {signature
                  ? "Naya signature yahan drop karo ya Change par click karo."
                  : "Ya signature image yahan drag and drop karo."}
              </p>
            </div>

            <input
              ref={fileRef}
              className="vc-file"
              type="file"
              accept="image/*"
              onChange={handleSignatureFile}
            />
            {signError && <p className="vc-warn">{signError}</p>}
          </div>

          {/* ---------- Text style ---------- */}
          <div className="vc-style">
            <span className="vc-style-label">Text style</span>
            <div className="vc-seg" role="group" aria-label="Text style">
              {TEXT_STYLES.map((style) => (
                <button
                  key={style.id}
                  type="button"
                  className={`vc-seg-btn vc-seg-${style.id}${
                    textStyle === style.id ? " is-active" : ""
                  }`}
                  aria-pressed={textStyle === style.id}
                  onClick={() => setTextStyle(style.id)}
                >
                  {style.label}
                </button>
              ))}
            </div>
          </div>

          <div className="vc-actions">
            {active === 0 ? (
              <button
                className="vc-btn vc-btn-primary vc-wide"
                type="button"
                onClick={() => setActive(1)}
              >
                Save &amp; fill voucher 2
                <ArrowRight size={16} />
              </button>
            ) : (
              <button
                className="vc-btn vc-btn-primary vc-wide"
                type="button"
                onClick={() => setActive(0)}
              >
                <ArrowLeft size={16} />
                Save &amp; back to voucher 1
              </button>
            )}

            <button
              className="vc-btn vc-btn-ghost"
              type="button"
              disabled={current.rows.length >= MAX_ROWS}
              onClick={addRow}
            >
              <CirclePlus size={16} />
              Add row
            </button>
            <button
              className="vc-btn vc-btn-ghost"
              type="button"
              onClick={clearActive}
            >
              <Eraser size={16} />
              Clear voucher {active + 1}
            </button>

            {active === 1 && (
              <button
                className="vc-btn vc-btn-ghost vc-wide"
                type="button"
                onClick={copyFirstToSecond}
              >
                <Copy size={16} />
                Copy voucher 1 into voucher 2
              </button>
            )}

            <button
              className="vc-btn vc-btn-primary vc-print vc-wide"
              type="button"
              onClick={() => window.print()}
            >
              <Printer size={17} />
              Print A4 (voucher 1 + 2)
            </button>
          </div>
        </section>

        {/* ------------------------ PREVIEW ----------------------- */}
        <section className="vc-card vc-preview-card">
          <div className="vc-card-head">
            <h2>A4 preview</h2>
            <span className="vc-hint">Click a voucher to edit it</span>
          </div>
          <div className="vc-preview-wrap" ref={previewRef}>
            <div
              className="vc-preview-scale"
              style={{ transform: `scale(${previewScale})` }}
            >
              <VoucherSheet
                vouchers={vouchers}
                textStyle={textStyle}
                signature={signature}
                active={active}
                onSelect={setActive}
              />
            </div>
          </div>
          <p className="vc-hint">
            Print karne par yehi A4 page nikalega: upar voucher 1, neeche
            voucher 2.
          </p>
        </section>
      </div>

      {portalReady &&
        createPortal(
          <div className={`vc-print-portal ${FONT_VARS}`}>
            <VoucherSheet
              vouchers={vouchers}
              textStyle={textStyle}
              signature={signature}
            />
          </div>,
          document.body,
        )}
    </div>
  );
}