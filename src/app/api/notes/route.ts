import { NextResponse } from "next/server";
import { z } from "zod";
import { getActor } from "@/lib/permissions";
import { canViewNotes } from "@/lib/access-control";
import { getDb } from "@/lib/mongodb";
import { apiError, readJson } from "@/lib/http";

const DEFAULT_FOLDER_ID = "notes";
const STORE_ID = "shared";
const sourceIdSchema = z.string().trim().min(1).max(100);

const folderSchema = z.object({
  id: z.string().min(1).max(100),
  name: z.string().trim().min(1).max(100),
});

const noteSchema = z.object({
  id: z.string().min(1).max(100),
  html: z.string().max(100_000),
  text: z.string().max(50_000),
  folderId: z.string().min(1).max(100),
  pinned: z.boolean(),
  locked: z.boolean(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
  deletedAt: z.number().int().nonnegative().nullable(),
});

const storeSchema = z.object({
  version: z.literal(1),
  folders: z.array(folderSchema).max(500),
  notes: z.array(noteSchema).max(5_000),
});
const migrationSchema = z.object({
  sourceId: sourceIdSchema,
  store: storeSchema,
});

type NotesStore = z.infer<typeof storeSchema>;
type NotesDocument = {
  _id: string;
  store: NotesStore;
  migratedSourceIds: string[];
  revision: number;
  updatedAt: Date;
};

function defaultStore(): NotesStore {
  return {
    version: 1,
    folders: [{ id: DEFAULT_FOLDER_ID, name: "Notes" }],
    notes: [],
  };
}

function storedStore(store: NotesStore): NotesStore {
  return {
    ...store,
    notes: store.notes.filter(
      (note) => note.deletedAt || note.locked || note.text.trim() !== "",
    ),
  };
}

function mergeStores(current: NotesStore, imported: NotesStore): NotesStore {
  const folders = [...current.folders];
  const folderIds = new Set(folders.map((folder) => folder.id));
  for (const folder of imported.folders) {
    if (!folderIds.has(folder.id)) {
      folders.push(folder);
      folderIds.add(folder.id);
    }
  }
  if (!folderIds.has(DEFAULT_FOLDER_ID))
    folders.unshift({ id: DEFAULT_FOLDER_ID, name: "Notes" });

  const notesById = new Map(current.notes.map((note) => [note.id, note]));
  for (const note of imported.notes) {
    const existing = notesById.get(note.id);
    if (!existing || note.updatedAt > existing.updatedAt)
      notesById.set(note.id, note);
  }
  return { version: 1, folders, notes: [...notesById.values()] };
}

export async function GET(request: Request) {
  try {
    const actor = await getActor();
    if (!actor)
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 },
      );
    if (!canViewNotes(actor.role, actor.permissions))
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });

    const document = await (await getDb())
      .collection<NotesDocument>("notes")
      .findOne({ _id: STORE_ID });
    const sourceId = sourceIdSchema.parse(
      new URL(request.url).searchParams.get("sourceId"),
    );
    const migrationSourceId = `${actor.id.toHexString()}:${sourceId}`;
    return NextResponse.json({
      store: document?.store ?? defaultStore(),
      migrationNeeded: !document?.migratedSourceIds.includes(migrationSourceId),
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await getActor();
    if (!actor)
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 },
      );
    if (!canViewNotes(actor.role, actor.permissions))
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });

    const migration = migrationSchema.parse(await readJson<unknown>(request));
    const imported = storedStore(migration.store);
    const collection = (await getDb()).collection<NotesDocument>("notes");
    const migrationSourceId = `${actor.id.toHexString()}:${migration.sourceId}`;

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const current = await collection.findOne({ _id: STORE_ID });
      if (!current) {
        try {
          await collection.insertOne({
            _id: STORE_ID,
            store: imported,
            migratedSourceIds: [migrationSourceId],
            revision: 1,
            updatedAt: new Date(),
          });
          return NextResponse.json({ store: imported });
        } catch (error) {
          if (
            typeof error !== "object" ||
            error === null ||
            !("code" in error) ||
            error.code !== 11000
          )
            throw error;
          continue;
        }
      }

      if (current.migratedSourceIds.includes(migrationSourceId))
        return NextResponse.json({ store: current.store });

      const merged = mergeStores(current.store, imported);
      const result = await collection.updateOne(
        { _id: STORE_ID, revision: current.revision },
        {
          $set: { store: merged, updatedAt: new Date() },
          $addToSet: { migratedSourceIds: migrationSourceId },
          $inc: { revision: 1 },
        },
      );
      if (result.modifiedCount)
        return NextResponse.json({ store: merged });
    }

    return NextResponse.json(
      { error: "Notes changed while being imported. Please reload and try again." },
      { status: 409 },
    );
  } catch (error) {
    return apiError(error);
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await getActor();
    if (!actor)
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 },
      );
    if (!canViewNotes(actor.role, actor.permissions))
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });

    const store = storedStore(storeSchema.parse(await readJson<unknown>(request)));
    const collection = (await getDb()).collection<NotesDocument>("notes");
    await collection.updateOne(
      { _id: STORE_ID },
      {
        $set: { store, updatedAt: new Date() },
        $setOnInsert: { migratedSourceIds: [] },
        $inc: { revision: 1 },
      },
      { upsert: true },
    );
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
