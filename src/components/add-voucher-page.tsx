"use client";

import {
  Fragment,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowRight,
  CirclePlus,
  Copy,
  Eraser,
  PenLine,
  Printer,
  Star,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  formatIndianAmountInWords,
  formatRupees,
  parseAmountToPaise,
} from "@/lib/voucher-format";

type DetailRow = { text: string; amount: string };

type VoucherData = {
  receivedFrom: string;
  voucherNumber: string;
  date: string;
  wordsAuto: boolean;
  words: string;
  onAccount: string;
  name: string;
  rows: DetailRow[]; // har row: details text + apna amount
  receivedBy: string;
  approvedBy: string;
  // null = default signature, "none" = koi signature nahi, warna signature id
  signatureId: string | null;
};

type Signature = { id: string; name: string; src: string };

const MAX_DETAIL_ROWS = 8;
const VOUCHER_TITLE = "MFW FOODS PRIVATE LIMITED"; // fixed
const SHEET_WIDTH_MM = 210;
const SIGN_STORAGE_KEY = "mfw-voucher-signatures";

const subscribeToHydration = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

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
    signatureId: null,
  };
}

function displayDate(value: string): string {
  if (!value) return "\u00a0";
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

/* ---------------- amount helpers ---------------- */
function rowPaise(row: DetailRow): number {
  return row.amount.trim() === "" ? 0 : parseAmountToPaise(row.amount);
}

function hasAnyAmount(data: VoucherData): boolean {
  return data.rows.some((row) => row.amount.trim() !== "");
}

function totalPaise(data: VoucherData): number {
  return data.rows.reduce((sum, row) => sum + rowPaise(row), 0);
}

function splitPaise(paise: number) {
  return {
    rupees: formatRupees(Math.floor(paise / 100)),
    paise: String(paise % 100).padStart(2, "0"),
  };
}

function amountSummary(data: VoucherData): string {
  if (!hasAnyAmount(data)) return "Empty";
  const { rupees, paise } = splitPaise(totalPaise(data));
  return `Rs. ${rupees}.${paise}`;
}

/* ---------------- signature: background remove ---------------- */
// Photo/scan se paper ka background hata kar sirf siyahi (ink) rakhta hai,
// transparent PNG banata hai aur extra khali jagah crop kar deta hai.
async function makeDigitalSignature(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("Image load nahi hui"));
      img.src = url;
    });

    const scale = Math.min(1, 700 / img.width);
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Canvas support nahi hai");
    ctx.drawImage(img, 0, 0, w, h);

    const image = ctx.getImageData(0, 0, w, h);
    const px = image.data;
    const total = w * h;

    // paper ki brightness (background) = 85th percentile of luminance
    const hist = new Uint32Array(256);
    for (let i = 0; i < total; i++) {
      const o = i * 4;
      if (px[o + 3] < 128) continue;
      const lum = Math.round(
        0.299 * px[o] + 0.587 * px[o + 1] + 0.114 * px[o + 2],
      );
      hist[lum]++;
    }
    let seen = 0;
    const counted = hist.reduce((a, b) => a + b, 0) || 1;
    let bg = 255;
    for (let l = 0; l < 256; l++) {
      seen += hist[l];
      if (seen >= counted * 0.85) {
        bg = l;
        break;
      }
    }
    const hi = Math.max(60, bg * 0.9); // isse halka = paper -> transparent
    const lo = hi * 0.55; // isse gehra = pura ink

    let minX = w;
    let minY = h;
    let maxX = -1;
    let maxY = -1;

    for (let i = 0; i < total; i++) {
      const o = i * 4;
      const lum = 0.299 * px[o] + 0.587 * px[o + 1] + 0.114 * px[o + 2];
      let alpha =
        lum >= hi ? 0 : lum <= lo ? 255 : (255 * (hi - lum)) / (hi - lo);
      alpha = (alpha * px[o + 3]) / 255;
      // ink thoda gehra karo taaki print me saaf dikhe
      px[o] = px[o] * 0.7;
      px[o + 1] = px[o + 1] * 0.7;
      px[o + 2] = px[o + 2] * 0.7;
      px[o + 3] = alpha;
      if (alpha > 40) {
        const x = i % w;
        const y = (i - x) / w;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }

    if (maxX < 0) throw new Error("Signature nahi mili, saaf photo try karo");
    ctx.putImageData(image, 0, 0);

    const pad = 6;
    const sx = Math.max(0, minX - pad);
    const sy = Math.max(0, minY - pad);
    const sw = Math.min(w - sx, maxX - minX + 1 + pad * 2);
    const sh = Math.min(h - sy, maxY - minY + 1 + pad * 2);
    const out = document.createElement("canvas");
    out.width = sw;
    out.height = sh;
    out.getContext("2d")?.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
    return out.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}

function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Date.now().toString(36) + Math.random().toString(36).slice(2);
}

/* ------------------------------------------------------------------ */
/* One voucher (same component for preview and print)                  */
/* ------------------------------------------------------------------ */
function VoucherPaper({
  data,
  handwriting,
  signatureSrc,
}: {
  data: VoucherData;
  handwriting: boolean;
  signatureSrc: string | null;
}) {
  const hasAmount = hasAnyAmount(data);
  const sum = totalPaise(data);
  const totalParts = splitPaise(sum);
  const words = data.wordsAuto
    ? hasAmount
      ? formatIndianAmountInWords(sum)
      : ""
    : data.words;

  const visibleRows = data.rows.filter(
    (row) => row.text.trim() !== "" || row.amount.trim() !== "",
  );

  return (
    <article className={handwriting ? "vc-voucher vc-hand" : "vc-voucher"}>
      <div className="vc-top">
        <div className="vc-title">{VOUCHER_TITLE}</div>
        <div className="vc-no">
          <span className="vc-lbl">No. :</span>
          <div className="vc-fill vc-val">{data.voucherNumber || "\u00a0"}</div>
        </div>
      </div>

      <div className="vc-row2">
        <div className="vc-rf">
          <span className="vc-lbl">Received From:</span>
          <span className="vc-val">{data.receivedFrom}</span>
        </div>
        <div className="vc-date">
          <span className="vc-lbl">DATE :</span>
          <div className="vc-fill vc-val">{displayDate(data.date)}</div>
        </div>
      </div>

      <div className="vc-line-row vc-words-row">
        <span className="vc-lbl vc-lbl-2">
          Sum of Rupees
          <small>(In Words)</small>
        </span>
        <div className="vc-fill vc-val">{words || "\u00a0"}</div>
      </div>

      <div className="vc-line-row">
        <span className="vc-lbl">On Account of</span>
        <div className="vc-fill vc-val">{data.onAccount || "\u00a0"}</div>
      </div>

      <div className="vc-line-row">
        <span className="vc-lbl">NAME</span>
        <div className="vc-fill vc-val">{data.name || "\u00a0"}</div>
      </div>

      <div className="vc-box">
        <div className="vc-box-head">
          <div className="vc-c-details">DETAILS</div>
          <div className="vc-c-rs">Rs.</div>
          <div className="vc-c-ps">Ps.</div>
        </div>

        <div className="vc-box-body">
          {visibleRows.map((row, index) => {
            const has = row.amount.trim() !== "";
            const parts = has ? splitPaise(rowPaise(row)) : null;
            return (
              <div className="vc-line" key={index}>
                <div className="vc-c-details vc-drow">
                  <span className="vc-val">{row.text}</span>
                </div>
                <div className="vc-c-rs vc-amt vc-val">
                  {parts?.rupees ?? ""}
                </div>
                <div className="vc-c-ps vc-amt vc-val">
                  {parts?.paise ?? ""}
                </div>
              </div>
            );
          })}
          {/* khali jagah bharta hai taaki column lines neeche tak jaayein */}
          <div className="vc-line vc-line-fill">
            <div className="vc-c-details" />
            <div className="vc-c-rs" />
            <div className="vc-c-ps" />
          </div>
        </div>

        <div className="vc-box-total">
          <div className="vc-c-details">TOTAL :</div>
          <div className="vc-c-rs vc-amt vc-val">
            {hasAmount ? totalParts.rupees : ""}
          </div>
          <div className="vc-c-ps vc-amt vc-val">
            {hasAmount ? totalParts.paise : ""}
          </div>
        </div>
      </div>

      <div className="vc-foot">
        <div className="vc-foot-left">
          <span className="vc-lbl">Received by :</span>
          <span className="vc-val">{data.receivedBy}</span>
        </div>
        <div className="vc-foot-right">
          <span className="vc-lbl">Approved by :</span>
          {signatureSrc && (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="vc-sign-img" src={signatureSrc} alt="Signature" />
          )}
          <span className="vc-val">{data.approvedBy}</span>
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
  handwriting,
  resolveSignature,
  active,
  onSelect,
}: {
  vouchers: VoucherData[];
  handwriting: boolean;
  resolveSignature: (data: VoucherData) => string | null;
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
              <VoucherPaper
                data={data}
                handwriting={handwriting}
                signatureSrc={resolveSignature(data)}
              />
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
  const [handwriting, setHandwriting] = useState(false);
  const [previewScale, setPreviewScale] = useState(1);
  const [signatures, setSignatures] = useState<Signature[]>([]);
  const [defaultSignId, setDefaultSignId] = useState<string | null>(null);
  const [signLoaded, setSignLoaded] = useState(false);
  const [signBusy, setSignBusy] = useState(false);
  const [signError, setSignError] = useState("");
  const previewRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const portalReady = useSyncExternalStore(
    subscribeToHydration,
    getClientSnapshot,
    getServerSnapshot,
  );

  const current = vouchers[active];
  const autoWords = hasAnyAmount(current)
    ? formatIndianAmountInWords(totalPaise(current))
    : "";
  const currentTotal = splitPaise(totalPaise(current));

  /* preview scale */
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

  /* signatures: browser me save / load */
  useEffect(() => {
    try {
      const raw = localStorage.getItem(SIGN_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          items?: Signature[];
          defaultId?: string | null;
        };
        setSignatures(parsed.items ?? []);
        setDefaultSignId(parsed.defaultId ?? null);
      }
    } catch {
      /* ignore */
    }
    setSignLoaded(true);
  }, []);

  useEffect(() => {
    if (!signLoaded) return;
    try {
      localStorage.setItem(
        SIGN_STORAGE_KEY,
        JSON.stringify({ items: signatures, defaultId: defaultSignId }),
      );
    } catch {
      setSignError("Browser storage full hai, purani signature delete karo.");
    }
  }, [signatures, defaultSignId, signLoaded]);

  function resolveSignature(data: VoucherData): string | null {
    if (data.signatureId === "none") return null;
    const own = data.signatureId
      ? signatures.find((s) => s.id === data.signatureId)
      : undefined;
    const fallback = signatures.find((s) => s.id === defaultSignId);
    return (own ?? fallback)?.src ?? null;
  }

  async function handleSignatureFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setSignError("");
    setSignBusy(true);
    try {
      const src = await makeDigitalSignature(file);
      const id = newId();
      const name = file.name.replace(/\.[^.]+$/, "") || "Signature";
      setSignatures((list) => [...list, { id, name, src }]);
      setDefaultSignId((currentDefault) => currentDefault ?? id);
    } catch (error) {
      setSignError(error instanceof Error ? error.message : "Upload fail hua");
    } finally {
      setSignBusy(false);
    }
  }

  function removeSignature(id: string) {
    const rest = signatures.filter((s) => s.id !== id);
    setSignatures(rest);
    if (defaultSignId === id) setDefaultSignId(rest[0]?.id ?? null);
    setVouchers((list) =>
      list.map((v) => (v.signatureId === id ? { ...v, signatureId: null } : v)),
    );
  }

  /* voucher editing */
  function patch(partial: Partial<VoucherData>) {
    setVouchers((list) =>
      list.map((item, index) =>
        index === active ? { ...item, ...partial } : item,
      ),
    );
  }

  function patchRow(rowIndex: number, partial: Partial<DetailRow>) {
    patch({
      rows: current.rows.map((row, i) =>
        i === rowIndex ? { ...row, ...partial } : row,
      ),
    });
  }

  function addRow() {
    if (current.rows.length >= MAX_DETAIL_ROWS) return;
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

  return (
    <div className="content-area">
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
            <span className="vc-hint">
              Total: Rs. {currentTotal.rupees}.{currentTotal.paise}
            </span>
          </div>
          <div className="vc-rows">
            {current.rows.map((row, index) => (
              <div className="vc-rowedit" key={index}>
                <textarea
                  aria-label={`Details line ${index + 1}`}
                  placeholder={`Line ${index + 1}`}
                  rows={2}
                  value={row.text}
                  onChange={(event) =>
                    patchRow(index, { text: event.target.value })
                  }
                />
                <input
                  aria-label={`Amount ${index + 1}`}
                  type="number"
                  min="0"
                  max="1000000000"
                  step="0.01"
                  inputMode="decimal"
                  placeholder="Rs."
                  value={row.amount}
                  onChange={(event) =>
                    patchRow(index, { amount: event.target.value })
                  }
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
            Max {MAX_DETAIL_ROWS} rows. Har row ka apna amount, total automatic
            judega.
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

          {/* ---------------- Signatures ---------------- */}
          <div className="vc-sub-row">
            <h3 className="vc-sub">Approved by signature</h3>
            <button
              className="vc-btn vc-btn-ghost vc-btn-sm"
              type="button"
              disabled={signBusy}
              onClick={() => fileRef.current?.click()}
            >
              <Upload size={14} />
              {signBusy ? "Processing..." : "Upload"}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              hidden
              onChange={handleSignatureFile}
            />
          </div>

          {signError && <p className="vc-error">{signError}</p>}

          {signatures.length === 0 ? (
            <p className="vc-hint">
              Signature ki photo upload karo, background apne aap hat jayega.
              Pehli signature default ban jayegi aur sab vouchers me lagegi.
            </p>
          ) : (
            <>
              <div className="vc-signs">
                {signatures.map((sign) => (
                  <div
                    className={`vc-sign${
                      sign.id === defaultSignId ? " is-default" : ""
                    }`}
                    key={sign.id}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={sign.src} alt={sign.name} />
                    <div className="vc-sign-meta">
                      <span title={sign.name}>{sign.name}</span>
                      <div className="vc-sign-actions">
                        <button
                          type="button"
                          className="vc-x vc-x-sm"
                          title="Default banao"
                          aria-label="Set as default"
                          disabled={sign.id === defaultSignId}
                          onClick={() => setDefaultSignId(sign.id)}
                        >
                          <Star
                            size={15}
                            fill={sign.id === defaultSignId ? "currentColor" : "none"}
                          />
                        </button>
                        <button
                          type="button"
                          className="vc-x vc-x-sm"
                          title="Delete"
                          aria-label="Delete signature"
                          onClick={() => removeSignature(sign.id)}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <label className="vc-field vc-grid-gap">
                <span>
                  <PenLine size={12} style={{ verticalAlign: "-1px" }} /> Voucher{" "}
                  {active + 1} ke liye signature
                </span>
                <select
                  className="vc-select"
                  value={current.signatureId ?? "default"}
                  onChange={(event) =>
                    patch({
                      signatureId:
                        event.target.value === "default"
                          ? null
                          : event.target.value,
                    })
                  }
                >
                  <option value="default">Default (automatic)</option>
                  {signatures.map((sign) => (
                    <option key={sign.id} value={sign.id}>
                      {sign.name}
                    </option>
                  ))}
                  <option value="none">Koi signature nahi</option>
                </select>
              </label>
            </>
          )}

          <label className="vc-check vc-grid-gap">
            <input
              type="checkbox"
              checked={handwriting}
              onChange={(event) => setHandwriting(event.target.checked)}
            />
            Handwriting-style text
          </label>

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
              disabled={current.rows.length >= MAX_DETAIL_ROWS}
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
                handwriting={handwriting}
                resolveSignature={resolveSignature}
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
          <div className="vc-print-portal">
            <VoucherSheet
              vouchers={vouchers}
              handwriting={handwriting}
              resolveSignature={resolveSignature}
            />
          </div>,
          document.body,
        )}
    </div>
  );
}