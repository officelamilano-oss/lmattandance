import { ObjectId } from "mongodb";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getActor, type Actor } from "@/lib/permissions";
import { canViewNotes } from "@/lib/access-control";
import { getDb } from "@/lib/mongodb";
import { apiError, readJson } from "@/lib/http";
import type { OutletDocument, UserDocument } from "@/lib/models";
import { objectIdSchema } from "@/lib/validation/common";

const DEFAULT_FOLDER_ID = "notes";
const LEGACY_STORE_ID = "shared";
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
  outletId: objectIdSchema.optional(),
  store: storeSchema,
});

type NotesStore = z.infer<typeof storeSchema>;
type NotesDocument = {
  _id: string;
  ownerId?: string;
  outletId?: string;
  store: NotesStore;
  migratedSourceIds: string[];
  revision: number;
  updatedAt: Date;
};

function privateStoreId(ownerId: string, outletId: string) {
  return `user:${ownerId}:outlet:${outletId}`;
}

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

function getUserOutlet(
  actor: Actor,
  requestedOutletId?: string | null,
): ObjectId | null {
  if (requestedOutletId) {
    const parsedId = objectIdSchema.parse(requestedOutletId);
    const outletId = new ObjectId(parsedId);
    if (!actor.outletIds.some((allowedId) => allowedId.equals(outletId)))
      throw new Error("OUTLET_FORBIDDEN");
    return outletId;
  }
  return actor.outletIds.length === 1 ? actor.outletIds[0] : null;
}

function noOutletSelected() {
  return NextResponse.json(
    { error: "Select one of your assigned outlets to open Notes." },
    { status: 400 },
  );
}

async function listAdminOutlets() {
  const db = await getDb();
  const [outlets, legacy] = await Promise.all([
    db
      .collection<OutletDocument>("outlets")
      .find({})
      .project({ code: 1, name: 1, active: 1 })
      .sort({ code: 1 })
      .toArray(),
    db
      .collection<NotesDocument>("notes")
      .findOne({ _id: LEGACY_STORE_ID }, { projection: { _id: 1 } }),
  ]);
  return NextResponse.json({
    outlets: outlets.map((outlet) => ({
      id: outlet._id.toHexString(),
      code: outlet.code,
      name: outlet.name,
      active: outlet.active,
    })),
    legacyAvailable: Boolean(legacy),
  });
}

async function getAdminNotes(url: URL) {
  const collection = (await getDb()).collection<NotesDocument>("notes");
  if (url.searchParams.get("legacy") === "1") {
    const legacy = await collection.findOne({ _id: LEGACY_STORE_ID });
    return NextResponse.json({
      store: legacy?.store ?? defaultStore(),
      ownerName: "General / Unassigned",
    });
  }

  const parsedOutletId = objectIdSchema.safeParse(
    url.searchParams.get("outletId"),
  );
  if (!parsedOutletId.success)
    return NextResponse.json(
      { error: "Choose a valid outlet." },
      { status: 400 },
    );
  const outletId = new ObjectId(parsedOutletId.data);
  const db = await getDb();
  const outlet = await db
    .collection<OutletDocument>("outlets")
    .findOne({ _id: outletId });
  if (!outlet)
    return NextResponse.json({ error: "Outlet not found." }, { status: 404 });

  const creatorId = url.searchParams.get("creatorId");
  if (!creatorId) {
    const documents = await collection
      .find({ outletId: outletId.toHexString() })
      .project({ ownerId: 1, store: 1, updatedAt: 1 })
      .toArray();
    const ownerIds = [
      ...new Set(
        documents
          .map((document) => document.ownerId)
          .filter(
            (ownerId): ownerId is string =>
              typeof ownerId === "string" && ObjectId.isValid(ownerId),
          ),
      ),
    ];
    const owners = ownerIds.length
      ? await db
          .collection<UserDocument>("users")
          .find(
            { _id: { $in: ownerIds.map((id) => new ObjectId(id)) } },
            { projection: { name: 1, emailNormalized: 1 } },
          )
          .toArray()
      : [];
    const ownerById = new Map(
      owners.map((owner) => [
        owner._id.toHexString(),
        { name: owner.name, email: owner.emailNormalized },
      ]),
    );
    return NextResponse.json({
      creators: documents
        .map((document) => {
          const owner = document.ownerId
            ? ownerById.get(document.ownerId)
            : undefined;
          return {
            id: document.ownerId ?? "",
            name: owner?.name ?? "Former user",
            email: owner?.email ?? "",
            noteCount: document.store.notes.filter(
              (note: NotesStore["notes"][number]) => !note.deletedAt,
            ).length,
          };
        })
        .filter((creator) => creator.id)
        .sort((left, right) => left.name.localeCompare(right.name)),
    });
  }

  const parsedCreatorId = objectIdSchema.safeParse(creatorId);
  if (!parsedCreatorId.success)
    return NextResponse.json(
      { error: "Choose a valid note creator." },
      { status: 400 },
    );
  const creatorObjectId = new ObjectId(parsedCreatorId.data);
  const creatorIdText = creatorObjectId.toHexString();
  const outletIdText = outletId.toHexString();
  const document = await collection.findOne({
    _id: privateStoreId(creatorIdText, outletIdText),
    ownerId: creatorIdText,
    outletId: outletIdText,
  });
  if (!document)
    return NextResponse.json(
      { error: "No saved notes exist for this user at the selected outlet." },
      { status: 404 },
    );
  const creator = await db.collection<UserDocument>("users").findOne(
    { _id: creatorObjectId },
    { projection: { name: 1, emailNormalized: 1 } },
  );
  return NextResponse.json({
    store: document.store,
    creator: {
      id: creatorIdText,
      name: creator?.name ?? "Former user",
      email: creator?.emailNormalized ?? "",
    },
  });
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

    const url = new URL(request.url);
    if (actor.role === "MAIN_ADMIN") {
      if (url.searchParams.get("outlets") === "1")
        return await listAdminOutlets();
      return await getAdminNotes(url);
    }

    const outletId = getUserOutlet(actor, url.searchParams.get("outletId"));
    if (!outletId) return noOutletSelected();
    const sourceId = sourceIdSchema.parse(
      url.searchParams.get("sourceId"),
    );
    const ownerId = actor.id.toHexString();
    const outletIdText = outletId.toHexString();
    const document = await (await getDb())
      .collection<NotesDocument>("notes")
      .findOne({
        _id: privateStoreId(ownerId, outletIdText),
        ownerId,
        outletId: outletIdText,
      });
    const migrationSourceId = `${ownerId}:${outletIdText}:${sourceId}`;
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
    if (actor.role === "MAIN_ADMIN" || !canViewNotes(actor.role, actor.permissions))
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });

    const migration = migrationSchema.parse(await readJson<unknown>(request));
    const outletId = getUserOutlet(
      actor,
      migration.outletId ?? new URL(request.url).searchParams.get("outletId"),
    );
    if (!outletId) return noOutletSelected();

    const ownerId = actor.id.toHexString();
    const outletIdText = outletId.toHexString();
    const storeId = privateStoreId(ownerId, outletIdText);
    const migrationSourceId = `${ownerId}:${outletIdText}:${migration.sourceId}`;
    const imported = storedStore(migration.store);
    const collection = (await getDb()).collection<NotesDocument>("notes");

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const current = await collection.findOne({ _id: storeId, ownerId });
      if (!current) {
        try {
          await collection.insertOne({
            _id: storeId,
            ownerId,
            outletId: outletIdText,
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
        { _id: storeId, ownerId, revision: current.revision },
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
    if (actor.role === "MAIN_ADMIN" || !canViewNotes(actor.role, actor.permissions))
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });

    const store = storedStore(storeSchema.parse(await readJson<unknown>(request)));
    const url = new URL(request.url);
    const outletId = getUserOutlet(actor, url.searchParams.get("outletId"));
    if (!outletId) return noOutletSelected();

    const ownerId = actor.id.toHexString();
    const outletIdText = outletId.toHexString();
    const storeId = privateStoreId(ownerId, outletIdText);
    await (await getDb()).collection<NotesDocument>("notes").updateOne(
      { _id: storeId, ownerId, outletId: outletIdText },
      {
        $set: {
          ownerId,
          outletId: outletIdText,
          store,
          updatedAt: new Date(),
        },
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
