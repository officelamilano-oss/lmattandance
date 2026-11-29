"use client";

import {
  Fragment,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowRight,
  CirclePlus,
  Copy,
  Eraser,
  Printer,
  X,
} from "lucide-react";
import {
  formatIndianAmountInWords,
  formatRupees,
  parseAmountToPaise,
} from "@/lib/voucher-format";

type VoucherData = {
  receivedFrom: string;
  voucherNumber: string;
  date: string;
  amount: string;
  wordsAuto: boolean;
  words: string;
  onAccount: string;
  name: string;
  rows: string[]; // details box: sirf value, label nahi
  receivedBy: string;
  approvedBy: string;
};

const MAX_DETAIL_ROWS = 8;
const VOUCHER_TITLE = "MFW FOODS PRIVATE LIMITED"; // fixed
const SHEET_WIDTH_MM = 210;

const subscribeToHydration = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

// Sirf date pehle se bhari hoti hai, baaki sab blank
function makeBlankVoucher(today: string): VoucherData {
  return {
    receivedFrom: "",
    voucherNumber: "",
    date: today,
    amount: "",
    wordsAuto: true,
    words: "",
    onAccount: "",
    name: "",
    rows: [""],
    receivedBy: "",
    approvedBy: "",
  };
}

function displayDate(value: string): string {
  if (!value) return "\u00a0";
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

function amountSummary(data: VoucherData): string {
  if (data.amount.trim() === "") return "Empty";
  const paise = parseAmountToPaise(data.amount);
  return `Rs. ${formatRupees(Math.floor(paise / 100))}.${String(paise % 100).padStart(2, "0")}`;
}

/* ------------------------------------------------------------------ */
/* One voucher (same component for preview and print)                  */
/* ------------------------------------------------------------------ */
function VoucherPaper({
  data,
  handwriting,
}: {
  data: VoucherData;
  handwriting: boolean;
}) {
  const hasAmount = data.amount.trim() !== "";
  const paise = parseAmountToPaise(data.amount);
  const rupeesText = hasAmount ? formatRupees(Math.floor(paise / 100)) : "";
  const paiseText = hasAmount ? String(paise % 100).padStart(2, "0") : "";
  const words = data.wordsAuto
    ? hasAmount
      ? formatIndianAmountInWords(paise)
      : ""
    : data.words;

  return (
    <article className={handwriting ? "vc-voucher vc-hand" : "vc-voucher"}>
      {/* Row 1: title in the center, No. on the right */}
      <div className="vc-top">
        <div className="vc-title">{VOUCHER_TITLE}</div>
        <div className="vc-no">
          <span className="vc-lbl">No. :</span>
          <div className="vc-fill vc-val">{data.voucherNumber || "\u00a0"}</div>
        </div>
      </div>

      {/* Row 2: Received From on the left, DATE under No. */}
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
          <div className="vc-c-details">
            {data.rows.map((row, index) =>
              row.trim() ? (
                <div className="vc-drow" key={index}>
                  <span className="vc-val">{row}</span>
                </div>
              ) : null,
            )}
          </div>
          <div className="vc-c-rs vc-amt vc-val">{rupeesText}</div>
          <div className="vc-c-ps vc-amt vc-val">{paiseText}</div>
        </div>

        <div className="vc-box-total">
          <div className="vc-c-details">TOTAL :</div>
          <div className="vc-c-rs vc-amt vc-val">{rupeesText}</div>
          <div className="vc-c-ps vc-amt vc-val">{paiseText}</div>
        </div>
      </div>

      <div className="vc-foot">
        <div className="vc-foot-left">
          <span className="vc-lbl">Received by :</span>
          <span className="vc-val">{data.receivedBy}</span>
        </div>
        <div className="vc-foot-right">
          <span className="vc-lbl">Approved by :</span>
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
  active,
  onSelect,
}: {
  vouchers: VoucherData[];
  handwriting: boolean;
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
              <VoucherPaper data={data} handwriting={handwriting} />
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
  const previewRef = useRef<HTMLDivElement>(null);
  const portalReady = useSyncExternalStore(
    subscribeToHydration,
    getClientSnapshot,
    getServerSnapshot,
  );

  const current = vouchers[active];
  const autoWords =
    current.amount.trim() === ""
      ? ""
      : formatIndianAmountInWords(parseAmountToPaise(current.amount));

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

  function patchRow(rowIndex: number, value: string) {
    patch({
      rows: current.rows.map((row, i) => (i === rowIndex ? value : row)),
    });
  }

  function addRow() {
    if (current.rows.length >= MAX_DETAIL_ROWS) return;
    patch({ rows: [...current.rows, ""] });
  }

  function removeRow(rowIndex: number) {
    if (current.rows.length <= 1) {
      patch({ rows: [""] });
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
      { ...list[0], rows: [...list[0].rows] },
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
            <label className="vc-field vc-field-wide">
              Amount (Rs.)
              <input
                type="number"
                min="0"
                max="1000000000"
                step="0.01"
                inputMode="decimal"
                placeholder="1057"
                value={current.amount}
                onChange={(event) => patch({ amount: event.target.value })}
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
                Amount se words automatic banao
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
            <h3 className="vc-sub">Details box</h3>
          </div>
          <div className="vc-rows">
            {current.rows.map((row, index) => (
              <div className="vc-rowedit" key={index}>
                <textarea
                  aria-label={`Details line ${index + 1}`}
                  placeholder={`Line ${index + 1}`}
                  rows={2}
                  value={row}
                  onChange={(event) => patchRow(index, event.target.value)}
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
            Max {MAX_DETAIL_ROWS} rows. Reason bahut lamba na likho, warna
            voucher ki height badh jayegi.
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

          <label className="vc-check">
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
            <VoucherSheet vouchers={vouchers} handwriting={handwriting} />
          </div>,
          document.body,
        )}
    </div>
  );
}