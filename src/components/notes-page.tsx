"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import {
  Bold,
  Check,
  ChevronLeft,
  FileText,
  Folder,
  FolderPlus,
  Italic,
  List,
  ListChecks,
  ListOrdered,
  Lock,
  Pin,
  PinOff,
  Redo2,
  RotateCcw,
  ScanFace,
  Search,
  SquarePen,
  Strikethrough,
  Trash2,
  Type,
  Underline,
  Undo2,
  X,
} from "lucide-react";

/* ------------------------------------------------------------------ */
/* Types & constants                                                   */
/* ------------------------------------------------------------------ */
type FolderItem = { id: string; name: string };

type Note = {
  id: string;
  html: string; // editor ka HTML
  text: string; // plain text (title, preview, search ke liye)
  folderId: string;
  pinned: boolean;
  locked: boolean;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
};

type Store = { version: 1; folders: FolderItem[]; notes: Note[] };
type OutletOption = { id: string; code: string; name: string };
type NoteCreator = {
  id: string;
  name: string;
  email: string;
  noteCount: number;
};

type FolderView = "all" | "deleted" | string;
type SaveState = "saved" | "saving" | "error";

const STORE_KEY = "lm-notes-v1";
const MIGRATION_KEY = "lm-notes-migration-v1";
const CRED_KEY = "lm-notes-faceid-v1";
const DEFAULT_FOLDER_ID = "notes";
const DAY = 24 * 60 * 60 * 1000;
const EMPTY_HTML = "<div><br></div>";

const subscribeToHydration = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

function getStoreKey(userId: string): string {
  return `${STORE_KEY}:${userId}`;
}

function getMigrationSourceId(userId: string): string {
  const key = `${MIGRATION_KEY}:${userId}`;
  try {
    const existing = window.localStorage.getItem(key);
    if (existing) return existing;
    const sourceId = uid();
    window.localStorage.setItem(key, sourceId);
    return sourceId;
  } catch {
    return uid();
  }
}

function getCredentialKey(userId: string): string {
  return `${CRED_KEY}:${userId}`;
}

/* ------------------------------------------------------------------ */
/* Storage                                                             */
/* ------------------------------------------------------------------ */
function defaultStore(): Store {
  return {
    version: 1,
    folders: [{ id: DEFAULT_FOLDER_ID, name: "Notes" }],
    notes: [],
  };
}

function loadLegacyStore(userId: string): Store {
  const fallback = defaultStore();
  try {
    const raw = window.localStorage.getItem(getStoreKey(userId));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<Store>;

    const folders =
      Array.isArray(parsed.folders) && parsed.folders.length
        ? [...parsed.folders]
        : fallback.folders;
    if (!folders.some((folder) => folder.id === DEFAULT_FOLDER_ID)) {
      folders.unshift(fallback.folders[0]);
    }

    // Recently Deleted: 30 din ke baad permanently hat jate hain
    const cutoff = Date.now() - 30 * DAY;
    const notes = (Array.isArray(parsed.notes) ? parsed.notes : []).filter(
      (note) => !note.deletedAt || note.deletedAt > cutoff,
    );
    return { version: 1, folders, notes };
  } catch {
    return fallback;
  }
}

function clearLegacyStore(userId: string) {
  try {
    window.localStorage.removeItem(getStoreKey(userId));
  } catch (error) {
    console.error("Unable to remove migrated local notes.", error);
  }
}

/* ------------------------------------------------------------------ */
/* Face ID / Touch ID / Windows Hello (WebAuthn)                       */
/* ------------------------------------------------------------------ */
function randomBytes(length: number): BufferSource {
  const bytes = new Uint8Array(length);
  window.crypto.getRandomValues(bytes);
  return bytes;
}

function toBase64(buffer: ArrayBuffer): string {
  return window.btoa(String.fromCharCode(...new Uint8Array(buffer)));
}

function fromBase64(value: string): BufferSource {
  const binary = window.atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function verifyUser(userId: string): Promise<{ ok: boolean; message?: string }> {
  if (
    !window.isSecureContext ||
    !navigator.credentials ||
    typeof window.PublicKeyCredential === "undefined"
  ) {
    return {
      ok: false,
      message: "Is browser me Face ID support nahi hai (HTTPS wali site chahiye).",
    };
  }

  try {
    const available =
      await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    if (!available) {
      return {
        ok: false,
        message:
          "Is device par Face ID / fingerprint / screen lock set nahi hai. Phone ya laptop ki settings me lock on karo.",
      };
    }

    const credentialKey = getCredentialKey(userId);
    const stored = window.localStorage.getItem(credentialKey);

    if (!stored) {
      // pehli baar: Face ID set up (device apna Face ID prompt dikhata hai)
      const credential = (await navigator.credentials.create({
        publicKey: {
          challenge: randomBytes(32),
          rp: { name: "La Milano Notes" },
          user: {
            id: randomBytes(16),
            name: "notes-user",
            displayName: "Notes",
          },
          pubKeyCredParams: [
            { type: "public-key", alg: -7 },
            { type: "public-key", alg: -257 },
          ],
          authenticatorSelection: {
            authenticatorAttachment: "platform",
            userVerification: "required",
            residentKey: "preferred",
          },
          timeout: 60000,
          attestation: "none",
        },
      })) as PublicKeyCredential | null;

      if (!credential) return { ok: false, message: "Face ID set up nahi ho paya." };
      window.localStorage.setItem(credentialKey, toBase64(credential.rawId));
      return { ok: true };
    }

    await navigator.credentials.get({
      publicKey: {
        challenge: randomBytes(32),
        allowCredentials: [
          { type: "public-key", id: fromBase64(stored), transports: ["internal"] },
        ],
        userVerification: "required",
        timeout: 60000,
      },
    });
    return { ok: true };
  } catch (error) {
    const name = error instanceof DOMException ? error.name : "";
    if (name === "NotAllowedError") {
      return { ok: false, message: "Face ID cancel hua ya match nahi hua." };
    }
    return { ok: false, message: "Face ID / device lock use nahi ho paya." };
  }
}

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */
function uid(): string {
  if (typeof window !== "undefined" && window.crypto?.randomUUID) {
    return window.crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function textLines(note: Note): string[] {
  return note.text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function titleOf(note: Note): string {
  const first = textLines(note)[0];
  return first ? first.slice(0, 80) : "New Note";
}

function previewOf(note: Note): string {
  const second = textLines(note)[1];
  return second ? second.slice(0, 90) : "No additional text";
}

function dayStart(timestamp: number): number {
  const date = new Date(timestamp);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function dateLabel(timestamp: number, now: number): string {
  const diff = Math.round((dayStart(now) - dayStart(timestamp)) / DAY);
  if (diff <= 0) return "Today";
  if (diff === 1) return "Yesterday";
  if (diff <= 7) return "Previous 7 Days";
  if (diff <= 30) return "Previous 30 Days";
  return new Date(timestamp).toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
  });
}

function shortStamp(timestamp: number, now: number): string {
  const diff = Math.round((dayStart(now) - dayStart(timestamp)) / DAY);
  if (diff <= 0) {
    return new Date(timestamp).toLocaleTimeString("en-IN", {
      hour: "numeric",
      minute: "2-digit",
    });
  }
  if (diff === 1) return "Yesterday";
  if (diff <= 7) {
    return new Date(timestamp).toLocaleDateString("en-IN", { weekday: "long" });
  }
  return new Date(timestamp).toLocaleDateString("en-IN");
}

function longStamp(timestamp: number): string {
  return new Date(timestamp).toLocaleString("en-IN", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function groupNotes(notes: Note[], now: number, showPinned: boolean) {
  const groups: { label: string; items: Note[] }[] = [];
  const push = (label: string, note: Note) => {
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(note);
    else groups.push({ label, items: [note] });
  };
  for (const note of notes) {
    if (showPinned && note.pinned) push("Pinned", note);
  }
  for (const note of notes) {
    if (showPinned && note.pinned) continue;
    push(dateLabel(note.updatedAt, now), note);
  }
  return groups;
}

function keepNotes(notes: Note[], keepId: string | null): Note[] {
  return notes.filter(
    (note) =>
      note.id === keepId ||
      note.deletedAt ||
      note.locked ||
      note.text.trim() !== "",
  );
}

const safeNoteTags = new Set([
  "B",
  "BLOCKQUOTE",
  "BR",
  "DEL",
  "DIV",
  "EM",
  "H1",
  "H2",
  "H3",
  "I",
  "LI",
  "OL",
  "P",
  "S",
  "STRIKE",
  "STRONG",
  "U",
  "UL",
]);

function sanitizeNoteHtml(html: string): string {
  const parsed = new DOMParser().parseFromString(html, "text/html");

  function cleanChildren(parent: Element) {
    for (const child of Array.from(parent.children)) {
      cleanChildren(child);
      if (!safeNoteTags.has(child.tagName)) {
        child.replaceWith(...Array.from(child.childNodes));
        continue;
      }

      const isChecklist = child.tagName === "UL" && child.classList.contains("nt-todo");
      const isDone = child.tagName === "LI" && child.hasAttribute("data-done");
      for (const attribute of Array.from(child.attributes)) {
        child.removeAttribute(attribute.name);
      }
      if (isChecklist) child.className = "nt-todo";
      if (isDone) child.setAttribute("data-done", "true");
    }
  }

  cleanChildren(parsed.body);
  return parsed.body.innerHTML;
}

/* ------------------------------------------------------------------ */
/* Rich text editor (contentEditable)                                  */
/* ------------------------------------------------------------------ */
function NoteEditor({
  note,
  readOnly,
  onChange,
}: {
  note: Note;
  readOnly: boolean;
  onChange: (html: string, text: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [initialHtml] = useState(() => sanitizeNoteHtml(note.html));
  const [startEmpty] = useState(note.text === "");
  const [styleOpen, setStyleOpen] = useState(false);

  useEffect(() => {
    if (startEmpty && !readOnly) ref.current?.focus();
  }, [startEmpty, readOnly]);

  function emit() {
    const el = ref.current;
    if (!el) return;
    onChange(el.innerHTML, el.innerText);
  }

  function exec(command: string, value?: string) {
    const el = ref.current;
    if (!el || readOnly) return;
    el.focus();
    document.execCommand(command, false, value);
    emit();
  }

  function currentList(): HTMLUListElement | null {
    const node = window.getSelection()?.anchorNode;
    const element = node instanceof Element ? node : node?.parentElement;
    return (element?.closest("ul") as HTMLUListElement | null) ?? null;
  }

  function toggleChecklist() {
    const el = ref.current;
    if (!el || readOnly) return;
    el.focus();
    let list = currentList();
    if (!list) {
      document.execCommand("insertUnorderedList");
      list = currentList();
      list?.classList.add("nt-todo");
    } else if (list.classList.contains("nt-todo")) {
      document.execCommand("insertUnorderedList"); // list hata do
    } else {
      list.classList.add("nt-todo");
    }
    emit();
  }

  function toggleBullets() {
    const el = ref.current;
    if (!el || readOnly) return;
    el.focus();
    const list = currentList();
    if (list?.classList.contains("nt-todo")) {
      list.classList.remove("nt-todo");
      emit();
      return;
    }
    exec("insertUnorderedList");
  }

  function handleClick(event: MouseEvent<HTMLDivElement>) {
    if (readOnly) return;
    const target = event.target as HTMLElement;
    const item = target.closest("li");
    if (!item || !item.parentElement?.classList.contains("nt-todo")) return;
    const rect = item.getBoundingClientRect();
    if (event.clientX - rect.left <= 30) {
      event.preventDefault();
      if (item.hasAttribute("data-done")) item.removeAttribute("data-done");
      else item.setAttribute("data-done", "true");
      emit();
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Enter") return;
    // naya checklist item "done" ke saath na bane
    window.setTimeout(() => {
      const node = window.getSelection()?.anchorNode;
      const element = node instanceof Element ? node : node?.parentElement;
      const item = element?.closest("li");
      if (item && item.parentElement?.classList.contains("nt-todo")) {
        item.removeAttribute("data-done");
      }
    }, 0);
  }

  function handlePaste(event: ClipboardEvent<HTMLDivElement>) {
    event.preventDefault();
    const text = event.clipboardData.getData("text/plain");
    document.execCommand("insertText", false, text);
  }

  const keepSelection = (event: MouseEvent<HTMLElement>) => event.preventDefault();

  return (
    <div className="nt-editor-wrap">
      {!readOnly && (
        <div className="nt-format" role="toolbar" aria-label="Formatting">
          <div className="nt-menu-wrap">
            <button
              type="button"
              className="nt-tool nt-tool-aa"
              aria-label="Text style"
              tabIndex={-1}
              onMouseDown={keepSelection}
              onClick={() => setStyleOpen((open) => !open)}
            >
              <Type size={17} />
            </button>
            {styleOpen && (
              <div className="nt-menu">
                {[
                  { label: "Title", tag: "<h1>", cls: "nt-menu-h1" },
                  { label: "Heading", tag: "<h2>", cls: "nt-menu-h2" },
                  { label: "Subheading", tag: "<h3>", cls: "nt-menu-h3" },
                  { label: "Body", tag: "<div>", cls: "nt-menu-body" },
                ].map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    className={item.cls}
                    tabIndex={-1}
                    onMouseDown={keepSelection}
                    onClick={() => {
                      exec("formatBlock", item.tag);
                      setStyleOpen(false);
                    }}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <span className="nt-sep" />
          <button type="button" className="nt-tool" aria-label="Checklist" tabIndex={-1} onMouseDown={keepSelection} onClick={toggleChecklist}>
            <ListChecks size={18} />
          </button>
          <button type="button" className="nt-tool" aria-label="Bulleted list" tabIndex={-1} onMouseDown={keepSelection} onClick={toggleBullets}>
            <List size={18} />
          </button>
          <button type="button" className="nt-tool" aria-label="Numbered list" tabIndex={-1} onMouseDown={keepSelection} onClick={() => exec("insertOrderedList")}>
            <ListOrdered size={18} />
          </button>
          <span className="nt-sep" />
          <button type="button" className="nt-tool" aria-label="Bold" tabIndex={-1} onMouseDown={keepSelection} onClick={() => exec("bold")}>
            <Bold size={17} />
          </button>
          <button type="button" className="nt-tool" aria-label="Italic" tabIndex={-1} onMouseDown={keepSelection} onClick={() => exec("italic")}>
            <Italic size={17} />
          </button>
          <button type="button" className="nt-tool" aria-label="Underline" tabIndex={-1} onMouseDown={keepSelection} onClick={() => exec("underline")}>
            <Underline size={17} />
          </button>
          <button type="button" className="nt-tool" aria-label="Strikethrough" tabIndex={-1} onMouseDown={keepSelection} onClick={() => exec("strikeThrough")}>
            <Strikethrough size={17} />
          </button>
          <span className="nt-sep" />
          <button type="button" className="nt-tool" aria-label="Undo" tabIndex={-1} onMouseDown={keepSelection} onClick={() => exec("undo")}>
            <Undo2 size={17} />
          </button>
          <button type="button" className="nt-tool" aria-label="Redo" tabIndex={-1} onMouseDown={keepSelection} onClick={() => exec("redo")}>
            <Redo2 size={17} />
          </button>
        </div>
      )}

      <div className="nt-editor-scroll">
        <div className="nt-stamp">{longStamp(note.updatedAt)}</div>
        <div
          ref={ref}
          className="nt-editor"
          contentEditable={!readOnly}
          suppressContentEditableWarning
          spellCheck
          role="textbox"
          aria-multiline="true"
          aria-label="Note"
          onInput={emit}
          onClick={handleClick}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          dangerouslySetInnerHTML={{ __html: initialHtml }}
        />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Notes app                                                           */
/* ------------------------------------------------------------------ */
function NotesApp({
  userId,
  outlets,
}: {
  userId: string;
  outlets: OutletOption[];
}) {
  const [store, setStore] = useState<Store>(defaultStore);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [selectedOutletId, setSelectedOutletId] = useState(
    () => (outlets.length === 1 ? outlets[0].id : ""),
  );
  const [folderView, setFolderView] = useState<FolderView>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [mobileView, setMobileView] = useState<"list" | "note">("list");
  const [unlocked, setUnlocked] = useState<Set<string>>(() => new Set());
  const [authBusy, setAuthBusy] = useState(false);
  const [authMsg, setAuthMsg] = useState("");
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [now] = useState(() => Date.now());
  const storeRef = useRef(store);
  const persistedStoreRef = useRef<Store | null>(null);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    storeRef.current = store;
  }, [store]);

  useEffect(() => {
    let cancelled = false;
    async function loadSharedStore() {
      if (!selectedOutletId) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setLoadError("");
      try {
        const sourceId = getMigrationSourceId(userId);
        const outletQuery = `outletId=${encodeURIComponent(selectedOutletId)}`;
        const response = await fetch(
          `/api/notes?sourceId=${encodeURIComponent(sourceId)}&${outletQuery}`,
          { cache: "no-store" },
        );
        const payload = (await response.json()) as {
          error?: string;
          store?: Store;
          migrationNeeded?: boolean;
        };
        if (!response.ok || !payload.store)
          throw new Error(payload.error ?? "Unable to load your notes.");

        let loadedStore = payload.store;
        if (payload.migrationNeeded) {
          const legacyStore = loadLegacyStore(userId);
          const migrationResponse = await fetch(`/api/notes?${outletQuery}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              sourceId,
              outletId: selectedOutletId,
              store: legacyStore,
            }),
          });
          const migrationPayload = (await migrationResponse.json()) as {
            error?: string;
            store?: Store;
          };
          if (!migrationResponse.ok || !migrationPayload.store)
            throw new Error(
              migrationPayload.error ?? "Unable to migrate your saved notes.",
            );
          loadedStore = migrationPayload.store;
          clearLegacyStore(userId);
        }
        if (cancelled) return;
        persistedStoreRef.current = loadedStore;
        storeRef.current = loadedStore;
        setStore(loadedStore);
        setLoading(false);
      } catch (error) {
        if (cancelled) return;
        setLoadError(
          error instanceof Error ? error.message : "Unable to load your notes.",
        );
        setLoading(false);
      }
    }
    void loadSharedStore();
    return () => {
      cancelled = true;
    };
  }, [userId, selectedOutletId, loadAttempt]);

  useEffect(() => {
    if (loading || persistedStoreRef.current === store) return;
    const targetStore = store;
    const timer = window.setTimeout(() => {
      setSaveState("saving");
      const save = async () => {
        const response = await fetch(
          `/api/notes?outletId=${encodeURIComponent(selectedOutletId)}`,
          {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(targetStore),
          },
        );
        const payload = (await response.json()) as { error?: string };
        if (!response.ok)
          throw new Error(payload.error ?? "Unable to save your notes.");
        persistedStoreRef.current = targetStore;
        if (storeRef.current === targetStore) setSaveState("saved");
      };
      saveQueueRef.current = saveQueueRef.current.then(save, save).catch(() => {
        if (storeRef.current === targetStore) setSaveState("error");
      });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [loading, selectedOutletId, store]);

  useEffect(() => {
    const flush = () => {
      const pendingStore = storeRef.current;
      if (loading || persistedStoreRef.current === pendingStore) return;
      void fetch(
        `/api/notes?outletId=${encodeURIComponent(selectedOutletId)}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(pendingStore),
          keepalive: true,
        },
      ).then((response) => {
        if (!response.ok) setSaveState("error");
        else persistedStoreRef.current = pendingStore;
      }).catch(() => setSaveState("error"));
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        flush();
        setUnlocked(new Set());
      }
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      flush();
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [loading, selectedOutletId]);

  /* ---------- derived data ---------- */
  const folderName = (id: string) =>
    store.folders.find((folder) => folder.id === id)?.name ?? "Notes";

  const visibleNotes = useMemo(() => {
    const q = query.trim().toLowerCase();
    return store.notes
      .filter((note) => {
        if (folderView === "deleted") {
          if (!note.deletedAt) return false;
        } else {
          if (note.deletedAt) return false;
          if (folderView !== "all" && note.folderId !== folderView) return false;
        }
        if (!q) return true;
        return (
          titleOf(note).toLowerCase().includes(q) ||
          (!note.locked && note.text.toLowerCase().includes(q))
        );
      })
      .sort(
        (a, b) =>
          Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt,
      );
  }, [store.notes, folderView, query]);

  const groups = useMemo(
    () => groupNotes(visibleNotes, now, folderView !== "deleted"),
    [visibleNotes, now, folderView],
  );

  const counts = useMemo(() => {
    const result: Record<string, number> = { all: 0, deleted: 0 };
    for (const note of store.notes) {
      if (note.deletedAt) result.deleted += 1;
      else {
        result.all += 1;
        result[note.folderId] = (result[note.folderId] ?? 0) + 1;
      }
    }
    return result;
  }, [store.notes]);

  const note = store.notes.find((item) => item.id === selectedId) ?? null;
  const isDeleted = Boolean(note?.deletedAt);
  const isLockedView = Boolean(note && note.locked && !unlocked.has(note.id));

  const heading =
    folderView === "all"
      ? "All Notes"
      : folderView === "deleted"
        ? "Recently Deleted"
        : folderName(folderView);
  const selectedOutlet = outlets.find(
    (outlet) => outlet.id === selectedOutletId,
  );
  const outletPicker =
    outlets.length > 1 ? (
      <label className="field nt-outlet-picker">
        <span>Outlet</span>
        <select
          value={selectedOutletId}
          onChange={(event) => {
            persistedStoreRef.current = null;
            setStore(defaultStore());
            setLoadError("");
            setLoading(true);
            setSelectedOutletId(event.target.value);
          }}
        >
          <option value="">Choose outlet</option>
          {outlets.map((outlet) => (
            <option key={outlet.id} value={outlet.id}>
              {outlet.code} · {outlet.name}
            </option>
          ))}
        </select>
      </label>
    ) : null;

  if (!outlets.length || (outlets.length > 1 && !selectedOutletId)) {
    return (
      <div className="content-area">
        <header className="page-head">
          <div>
            <div className="eyebrow">Workspace</div>
            <h1>Notes</h1>
            <p>Private to you; Main Admin can review notes by outlet and user.</p>
          </div>
        </header>
        {outlets.length ? (
          outletPicker
        ) : (
          <div className="notice notice-error">
            No active outlet is assigned to your account.
          </div>
        )}
      </div>
    );
  }

  if (loading || loadError) {
    return (
      <div className="content-area">
        <header className="page-head">
          <div>
            <div className="eyebrow">Workspace</div>
            <h1>Notes</h1>
            <p>
              Private to you at {selectedOutlet?.name}; Main Admin can review
              notes by outlet and user. Face ID does not encrypt note data.
            </p>
          </div>
        </header>
        {outletPicker}
        {loadError ? (
          <div role="alert">
            <p>{loadError}</p>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setLoadAttempt((attempt) => attempt + 1)}
            >
              Retry
            </button>
          </div>
        ) : (
          <p>Loading your notes...</p>
        )}
      </div>
    );
  }

  /* ---------- actions ---------- */
  function updateNote(id: string, patch: Partial<Note>) {
    setStore((current) => ({
      ...current,
      notes: current.notes.map((item) =>
        item.id === id ? { ...item, ...patch } : item,
      ),
    }));
  }

  function handleEditorChange(id: string, html: string, text: string) {
    setSaveState("saving");
    updateNote(id, { html, text, updatedAt: Date.now() });
  }

  function newNote() {
    const stamp = Date.now();
    const created: Note = {
      id: uid(),
      html: EMPTY_HTML,
      text: "",
      folderId:
        folderView === "all" || folderView === "deleted"
          ? DEFAULT_FOLDER_ID
          : folderView,
      pinned: false,
      locked: false,
      createdAt: stamp,
      updatedAt: stamp,
      deletedAt: null,
    };
    setStore((current) => ({
      ...current,
      notes: [created, ...keepNotes(current.notes, created.id)],
    }));
    if (folderView === "deleted") setFolderView("all");
    setQuery("");
    setSelectedId(created.id);
    setMobileView("note");
  }

  function selectNote(id: string) {
    setStore((current) => ({ ...current, notes: keepNotes(current.notes, id) }));
    setSelectedId(id);
    setMobileView("note");
  }

  function backToList() {
    setStore((current) => ({ ...current, notes: keepNotes(current.notes, null) }));
    setSelectedId(null);
    setMobileView("list");
  }

  function changeFolder(view: FolderView) {
    setStore((current) => ({ ...current, notes: keepNotes(current.notes, null) }));
    setFolderView(view);
    setSelectedId(null);
    setMobileView("list");
  }

  function createFolder() {
    const name = window.prompt("New folder name")?.trim();
    if (!name) return;
    const id = uid();
    setStore((current) => ({
      ...current,
      folders: [...current.folders, { id, name }],
    }));
    setFolderView(id);
    setSelectedId(null);
  }

  function deleteFolder(id: string) {
    if (id === DEFAULT_FOLDER_ID) return;
    if (!window.confirm("Is folder ko hatana hai? Notes 'Notes' folder me chale jayenge.")) {
      return;
    }
    setStore((current) => ({
      ...current,
      folders: current.folders.filter((folder) => folder.id !== id),
      notes: current.notes.map((item) =>
        item.folderId === id ? { ...item, folderId: DEFAULT_FOLDER_ID } : item,
      ),
    }));
    if (folderView === id) changeFolder("all");
  }

  function trashNote(id: string) {
    updateNote(id, { deletedAt: Date.now(), pinned: false });
    setSelectedId(null);
    setMobileView("list");
  }

  function recoverNote(id: string) {
    updateNote(id, { deletedAt: null });
    setSelectedId(null);
    setMobileView("list");
  }

  function deleteForever(id: string) {
    if (!window.confirm("Ye note hamesha ke liye delete ho jayega.")) return;
    setStore((current) => ({
      ...current,
      notes: current.notes.filter((item) => item.id !== id),
    }));
    setSelectedId(null);
    setMobileView("list");
  }

  /* ---------- Face ID lock ---------- */
  async function toggleLock(target: Note) {
    if (authBusy) return;
    setAuthMsg("");
    setAuthBusy(true);
    const result = await verifyUser(userId);
    setAuthBusy(false);
    if (!result.ok) {
      setAuthMsg(result.message ?? "Face ID verify nahi hua.");
      return;
    }
    if (target.locked) {
      updateNote(target.id, { locked: false });
    } else {
      updateNote(target.id, { locked: true });
      setUnlocked((current) => {
        const next = new Set(current);
        next.delete(target.id);
        return next;
      });
    }
  }

  async function unlockNote(id: string) {
    if (authBusy) return;
    setAuthMsg("");
    setAuthBusy(true);
    const result = await verifyUser(userId);
    setAuthBusy(false);
    if (!result.ok) {
      setAuthMsg(result.message ?? "Face ID verify nahi hua.");
      return;
    }
    setUnlocked((current) => new Set(current).add(id));
  }

  function resetFaceId() {
    try {
      window.localStorage.removeItem(getCredentialKey(userId));
    } catch {
      /* ignore */
    }
    setAuthMsg("Ab dobara 'View Note' dabao, naya Face ID set ho jayega.");
  }

  /* ---------- UI pieces ---------- */
  const folderButtons = (className: string) => (
    <>
      <button
        type="button"
        className={`${className}${folderView === "all" ? " is-active" : ""}`}
        onClick={() => changeFolder("all")}
      >
        <FileText size={16} />
        <span>All Notes</span>
        <em>{counts.all}</em>
      </button>
      {store.folders.map((folder) => (
        <span className="nt-folder-row" key={folder.id}>
          <button
            type="button"
            className={`${className}${folderView === folder.id ? " is-active" : ""}`}
            onClick={() => changeFolder(folder.id)}
          >
            <Folder size={16} />
            <span>{folder.name}</span>
            <em>{counts[folder.id] ?? 0}</em>
          </button>
          {folder.id !== DEFAULT_FOLDER_ID && (
            <button
              type="button"
              className="nt-folder-x"
              aria-label={`Delete folder ${folder.name}`}
              onClick={() => deleteFolder(folder.id)}
            >
              <X size={14} />
            </button>
          )}
        </span>
      ))}
      <button
        type="button"
        className={`${className}${folderView === "deleted" ? " is-active" : ""}`}
        onClick={() => changeFolder("deleted")}
      >
        <Trash2 size={16} />
        <span>Recently Deleted</span>
        <em>{counts.deleted}</em>
      </button>
    </>
  );

  return (
    <div className="content-area">
      <header className="page-head">
        <div>
          <div className="eyebrow">Workspace</div>
          <h1>Notes</h1>
          <p>
            Private to you at {selectedOutlet?.name}; Main Admin can review
            notes by outlet and user. Face ID does not encrypt note data.
          </p>
        </div>
      </header>
      {outletPicker}

      <div className="nt-app" data-view={mobileView}>
        {/* ------------------------ folders ------------------------ */}
        <aside className="nt-sidebar">
          <div className="nt-side-title">Folders</div>
          <nav className="nt-side-nav">{folderButtons("nt-side-item")}</nav>
          <button type="button" className="nt-side-new" onClick={createFolder}>
            <FolderPlus size={16} />
            New Folder
          </button>
        </aside>

        {/* ------------------------ notes list ------------------------ */}
        <section className="nt-list">
          <div className="nt-list-head">
            <div>
              <h2>{heading}</h2>
              <span>
                {visibleNotes.length} {visibleNotes.length === 1 ? "Note" : "Notes"}
              </span>
            </div>
            <button
              type="button"
              className="nt-icon-btn nt-compose"
              aria-label="New note"
              title="New note"
              onClick={newNote}
            >
              <SquarePen size={19} />
            </button>
          </div>

          <div className="nt-chips">
            {folderButtons("nt-chip")}
            <button type="button" className="nt-chip" onClick={createFolder}>
              <FolderPlus size={15} />
              <span>New Folder</span>
            </button>
          </div>

          <label className="nt-search">
            <Search size={15} />
            <input
              type="search"
              placeholder="Search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>

          <div className="nt-list-scroll">
            {groups.length === 0 && (
              <div className="nt-empty-list">
                {query ? "No results" : folderView === "deleted" ? "No deleted notes" : "No notes yet"}
              </div>
            )}
            {groups.map((group) => (
              <div className="nt-group" key={group.label}>
                <div className="nt-group-label">{group.label}</div>
                <div className="nt-group-card">
                  {group.items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`nt-item${item.id === selectedId ? " is-active" : ""}`}
                      onClick={() => selectNote(item.id)}
                    >
                      <span className="nt-item-title">
                        {titleOf(item)}
                        {item.locked && <Lock size={12} />}
                        {item.pinned && <Pin size={12} />}
                      </span>
                      <span className="nt-item-meta">
                        <time>{shortStamp(item.updatedAt, now)}</time>
                        <span className="nt-item-preview">
                          {item.locked ? "Locked" : previewOf(item)}
                        </span>
                      </span>
                      {folderView === "all" && (
                        <span className="nt-item-folder">
                          <Folder size={12} />
                          {folderName(item.folderId)}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* ------------------------ editor pane ------------------------ */}
        <section className="nt-pane">
          {!note ? (
            <div className="nt-blank">
              <FileText size={44} strokeWidth={1.3} />
              <p>No Note Selected</p>
              <button type="button" className="nt-btn" onClick={newNote}>
                <SquarePen size={16} />
                New Note
              </button>
            </div>
          ) : (
            <>
              <div className="nt-pane-bar">
                <button
                  type="button"
                  className="nt-back"
                  onClick={backToList}
                  aria-label="Back to notes"
                >
                  <ChevronLeft size={20} />
                  <span>{heading}</span>
                </button>

                <span className="nt-saved" data-state={saveState} aria-live="polite">
                  {saveState === "saving" ? "Saving..." : saveState === "error" ? "Unable to save" : (
                    <>
                      <Check size={14} /> Saved
                    </>
                  )}
                </span>

                <div className="nt-actions">
                  {!isDeleted && (
                    <>
                      <button
                        type="button"
                        className={`nt-icon-btn${note.locked ? " is-on" : ""}`}
                        aria-label={note.locked ? "Remove lock" : "Lock note"}
                        title={note.locked ? "Remove lock (Face ID)" : "Lock note (Face ID)"}
                        disabled={authBusy}
                        onClick={() => toggleLock(note)}
                      >
                        <Lock size={18} />
                      </button>
                      <button
                        type="button"
                        className={`nt-icon-btn${note.pinned ? " is-on" : ""}`}
                        aria-label={note.pinned ? "Unpin note" : "Pin note"}
                        title={note.pinned ? "Unpin" : "Pin"}
                        onClick={() => updateNote(note.id, { pinned: !note.pinned })}
                      >
                        {note.pinned ? <PinOff size={18} /> : <Pin size={18} />}
                      </button>
                      <label className="nt-move" title="Move to folder">
                        <Folder size={17} />
                        <select
                          value={note.folderId}
                          aria-label="Move to folder"
                          onChange={(event) =>
                            updateNote(note.id, { folderId: event.target.value })
                          }
                        >
                          {store.folders.map((folder) => (
                            <option key={folder.id} value={folder.id}>
                              {folder.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <button
                        type="button"
                        className="nt-icon-btn"
                        aria-label="Delete note"
                        title="Delete"
                        onClick={() => trashNote(note.id)}
                      >
                        <Trash2 size={18} />
                      </button>
                    </>
                  )}
                </div>
              </div>

              {isDeleted && (
                <div className="nt-banner">
                  <span>Ye note 30 din tak Recently Deleted me rahega.</span>
                  <div>
                    <button type="button" className="nt-btn nt-btn-small" onClick={() => recoverNote(note.id)}>
                      <RotateCcw size={14} />
                      Recover
                    </button>
                    <button type="button" className="nt-btn nt-btn-small nt-btn-danger" onClick={() => deleteForever(note.id)}>
                      <Trash2 size={14} />
                      Delete Forever
                    </button>
                  </div>
                </div>
              )}

              {authMsg && !isLockedView && <p className="nt-warn">{authMsg}</p>}

              {isLockedView ? (
                <div className="nt-locked">
                  <div className="nt-locked-icon">
                    <ScanFace size={52} strokeWidth={1.3} />
                  </div>
                  <h3>This note is locked</h3>
                  <p>Face ID / Touch ID / device lock se kholo.</p>
                  <button
                    type="button"
                    className="nt-btn"
                    disabled={authBusy}
                    onClick={() => unlockNote(note.id)}
                  >
                    <ScanFace size={17} />
                    {authBusy ? "Checking..." : "View Note"}
                  </button>
                  {authMsg && (
                    <p className="nt-warn">
                      {authMsg}{" "}
                      <button type="button" className="nt-link" onClick={resetFaceId}>
                        Face ID dobara set karo
                      </button>
                    </p>
                  )}
                </div>
              ) : (
                <NoteEditor
                  key={note.id}
                  note={note}
                  readOnly={isDeleted}
                  onChange={(html, text) => handleEditorChange(note.id, html, text)}
                />
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function NotesAdminViewer() {
  const [outlets, setOutlets] = useState<OutletOption[]>([]);
  const [legacyAvailable, setLegacyAvailable] = useState(false);
  const [selectedScope, setSelectedScope] = useState("");
  const [creators, setCreators] = useState<NoteCreator[]>([]);
  const [selectedCreatorId, setSelectedCreatorId] = useState("");
  const [store, setStore] = useState<Store | null>(null);
  const [ownerName, setOwnerName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const requestId = useRef(0);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch("/api/notes?outlets=1", {
          cache: "no-store",
        });
        const payload = (await response.json()) as {
          error?: string;
          outlets?: OutletOption[];
          legacyAvailable?: boolean;
        };
        if (!response.ok || !payload.outlets)
          throw new Error(payload.error ?? "Unable to load outlet notes.");
        if (cancelled) return;
        setOutlets(payload.outlets);
        setLegacyAvailable(Boolean(payload.legacyAvailable));
        setLoading(false);
      } catch (caught) {
        if (cancelled) return;
        setError(
          caught instanceof Error
            ? caught.message
            : "Unable to load outlet notes.",
        );
        setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function selectScope(scope: string) {
    const currentRequest = ++requestId.current;
    setSelectedScope(scope);
    setSelectedCreatorId("");
    setCreators([]);
    setStore(null);
    setOwnerName("");
    setOwnerEmail("");
    setError("");
    if (!scope) {
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      if (scope === "general") {
        const response = await fetch("/api/notes?legacy=1", {
          cache: "no-store",
        });
        const payload = (await response.json()) as {
          error?: string;
          store?: Store;
          ownerName?: string;
        };
        if (!response.ok || !payload.store)
          throw new Error(payload.error ?? "Unable to load unassigned notes.");
        if (currentRequest !== requestId.current) return;
        setStore(payload.store);
        setOwnerName(payload.ownerName ?? "General / Unassigned");
      } else {
        const response = await fetch(
          `/api/notes?outletId=${encodeURIComponent(scope)}`,
          { cache: "no-store" },
        );
        const payload = (await response.json()) as {
          error?: string;
          creators?: NoteCreator[];
        };
        if (!response.ok || !payload.creators)
          throw new Error(payload.error ?? "Unable to load outlet note owners.");
        if (currentRequest !== requestId.current) return;
        setCreators(payload.creators);
      }
    } catch (caught) {
      if (currentRequest === requestId.current)
        setError(
          caught instanceof Error
            ? caught.message
            : "Unable to load notes.",
        );
    } finally {
      if (currentRequest === requestId.current) setLoading(false);
    }
  }

  async function selectCreator(creatorId: string) {
    const currentRequest = ++requestId.current;
    setSelectedCreatorId(creatorId);
    setStore(null);
    setOwnerName("");
    setOwnerEmail("");
    setError("");
    if (!creatorId || !selectedScope) return;

    setLoading(true);
    try {
      const params = new URLSearchParams({
        outletId: selectedScope,
        creatorId,
      });
      const response = await fetch(`/api/notes?${params.toString()}`, {
        cache: "no-store",
      });
      const payload = (await response.json()) as {
        error?: string;
        store?: Store;
        creator?: { name: string; email: string };
      };
      if (!response.ok || !payload.store || !payload.creator)
        throw new Error(payload.error ?? "Unable to load this user's notes.");
      if (currentRequest !== requestId.current) return;
      setStore(payload.store);
      setOwnerName(payload.creator.name);
      setOwnerEmail(payload.creator.email);
    } catch (caught) {
      if (currentRequest === requestId.current)
        setError(
          caught instanceof Error
            ? caught.message
            : "Unable to load this user's notes.",
        );
    } finally {
      if (currentRequest === requestId.current) setLoading(false);
    }
  }

  const visibleNotes = (store?.notes ?? [])
    .filter((note) => !note.deletedAt)
    .sort((left, right) => right.updatedAt - left.updatedAt);

  return (
    <div className="content-area nt-admin-view">
      <header className="page-head">
        <div>
          <div className="eyebrow">Workspace / Admin</div>
          <h1>Outlet Notes</h1>
          <p>Private notes are visible only to their creator and Main Admin.</p>
        </div>
      </header>

      <div className="nt-admin-controls">
        <label className="field">
          <span>Outlet</span>
          <select
            value={selectedScope}
            disabled={loading && !outlets.length}
            onChange={(event) => void selectScope(event.target.value)}
          >
            <option value="">Choose outlet</option>
            {legacyAvailable && (
              <option value="general">General / Unassigned (existing notes)</option>
            )}
            {outlets.map((outlet) => (
              <option key={outlet.id} value={outlet.id}>
                {outlet.code} · {outlet.name}
              </option>
            ))}
          </select>
        </label>
        {selectedScope && selectedScope !== "general" && (
          <label className="field">
            <span>Note creator</span>
            <select
              value={selectedCreatorId}
              onChange={(event) => void selectCreator(event.target.value)}
            >
              <option value="">Choose user</option>
              {creators.map((creator) => (
                <option key={creator.id} value={creator.id}>
                  {creator.name} · {creator.email} ({creator.noteCount})
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {error && <div className="notice notice-error" role="alert">{error}</div>}
      {loading ? (
        <p>Loading notes...</p>
      ) : store ? (
        <section className="nt-admin-notes">
          <header className="nt-admin-notes-heading">
            <div>
              <h2>{ownerName || "Notes"}</h2>
              {ownerEmail && <p>{ownerEmail}</p>}
            </div>
            <span>{visibleNotes.length} saved notes</span>
          </header>
          {visibleNotes.length ? (
            <div className="nt-admin-note-grid">
              {visibleNotes.map((note) => (
                <article className="nt-admin-note-card" key={note.id}>
                  <header>
                    <h3>{titleOf(note)}</h3>
                    <time>
                      {new Date(note.updatedAt).toLocaleString("en-IN")}
                    </time>
                  </header>
                  {note.locked && <span className="nt-admin-note-locked">Locked by creator</span>}
                  <pre>{note.text || "No text content"}</pre>
                </article>
              ))}
            </div>
          ) : (
            <p>No saved notes for this selection.</p>
          )}
        </section>
      ) : selectedScope && selectedScope !== "general" && !creators.length ? (
        <p>No users with saved notes at this outlet yet.</p>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Page export (client-only, taaki localStorage hydration me na ude)   */
/* ------------------------------------------------------------------ */
export function NotesPage({
  userId,
  outlets = [],
  admin = false,
}: {
  userId?: string;
  outlets?: OutletOption[];
  admin?: boolean;
}) {
  const mounted = useSyncExternalStore(
    subscribeToHydration,
    getClientSnapshot,
    getServerSnapshot,
  );

  if (!mounted) {
    return (
      <div className="content-area">
        <header className="page-head">
          <div>
            <div className="eyebrow">Workspace</div>
            <h1>Notes</h1>
            <p>Loading...</p>
          </div>
        </header>
      </div>
    );
  }

  if (admin) return <NotesAdminViewer />;
  if (!userId) return null;
  return <NotesApp userId={userId} outlets={outlets} />;
}