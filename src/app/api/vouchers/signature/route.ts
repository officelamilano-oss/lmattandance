import { ObjectId } from "mongodb";
import { NextResponse } from "next/server";
import { z } from "zod";
import { writeAudit } from "@/lib/audit";
import { apiError, readJson } from "@/lib/http";
import { getActor } from "@/lib/permissions";
import { getDb } from "@/lib/mongodb";
import type { VoucherSignatureDocument } from "@/lib/models";
import { getStorageAdapter } from "@/lib/storage";

const signatureSchema = z.object({
  dataUrl: z.string().max(2_800_000).regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/),
  name: z.string().trim().min(1).max(100).optional(),
});
const defaultSchema = z.object({ id: z.string().min(1).max(64) });

function canManageSignatures(actor: NonNullable<Awaited<ReturnType<typeof getActor>>>) {
  return actor.role === "MAIN_ADMIN" && actor.permissions.includes("voucher.settings");
}

export async function GET(request: Request) {
  try {
    const actor = await getActor();
    if (!actor)
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    if (actor.role !== "MAIN_ADMIN")
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });

    const url = new URL(request.url);
    const requestedId = url.searchParams.get("id");
    const list = url.searchParams.get("list") === "1";
    const signatures =
      (await getDb()).collection<VoucherSignatureDocument>("voucherSignatures");

    if (list || requestedId) {
      if (!canManageSignatures(actor))
        return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    if (list) {
      const saved = await signatures.find({}).sort({ createdAt: 1, updatedAt: 1 }).toArray();
      const hasExplicitDefault = saved.some((item) => item.isDefault);
      return NextResponse.json({
        signatures: saved.map((item) => ({
          id: item._id,
          name: item.name ?? "Signature",
          isDefault:
            item.isDefault === true ||
            (!hasExplicitDefault && item._id === "approver"),
          imageUrl: `/api/vouchers/signature?id=${encodeURIComponent(item._id)}`,
        })),
      });
    }

    const signature = requestedId
      ? await signatures.findOne({ _id: requestedId })
      : (await signatures.findOne({ isDefault: true })) ??
        (await signatures.findOne({ _id: "approver" }));
    if (!signature) return new NextResponse(null, { status: 204 });
    const fileIdentifier =
      signature.provider === "imagekit" ? signature.filePath : signature.fileId;
    const bytes = await (await getStorageAdapter(signature.provider)).download(
      fileIdentifier,
    );
    const body = new ArrayBuffer(bytes.length);
    new Uint8Array(body).set(bytes);
    return new NextResponse(body, {
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await getActor();
    if (!actor)
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    if (!canManageSignatures(actor))
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });

    const { dataUrl, name } = signatureSchema.parse(await readJson<unknown>(request));
    const base64 = dataUrl.slice("data:image/png;base64,".length);
    const bytes = new Uint8Array(Buffer.from(base64, "base64"));
    if (
      bytes.length === 0 ||
      bytes.length > 2 * 1024 * 1024 ||
      bytes[0] !== 0x89 ||
      bytes[1] !== 0x50 ||
      bytes[2] !== 0x4e ||
      bytes[3] !== 0x47
    )
      return NextResponse.json(
        { error: "Signature must be a PNG image under 2 MB." },
        { status: 400 },
      );

    const id = new ObjectId().toHexString();
    const db = await getDb();
    const signatures =
      db.collection<VoucherSignatureDocument>("voucherSignatures");
    const hasDefault =
      (await signatures.findOne({ isDefault: true })) !== null ||
      (await signatures.findOne({ _id: "approver" })) !== null;
    const adapter = await getStorageAdapter();
    const stored = await adapter.upload(
      bytes,
      `/employees/voucher-signatures/${id}.png`,
      { fileName: `voucher-signature-${id}.png`, mimeType: "image/png" },
    );
    await signatures.insertOne({
      _id: id,
      fileId: stored.fileId,
      filePath: stored.filePath,
      provider: stored.provider,
      mimeType: "image/png",
      uploadedById: actor.id,
      name: name || `Signature ${await signatures.countDocuments() + 1}`,
      isDefault: !hasDefault,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await writeAudit({
      actorId: actor.id,
      actorEmail: actor.email,
      action: "VOUCHER_SIGNATURE_UPDATED",
      entityType: "voucher_signature",
      entityId: id,
      entityLabel: name || "Approver signature",
    });
    return NextResponse.json({ saved: true, id });
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const actor = await getActor();
    if (!actor)
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    if (!canManageSignatures(actor))
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    const { id } = defaultSchema.parse(await readJson<unknown>(request));
    const db = await getDb();
    const signatures =
      db.collection<VoucherSignatureDocument>("voucherSignatures");
    const target = await signatures.findOne({ _id: id });
    if (!target)
      return NextResponse.json({ error: "Signature not found." }, { status: 404 });

    await signatures.updateMany({ isDefault: true }, { $set: { isDefault: false } });
    await signatures.updateOne(
      { _id: id },
      { $set: { isDefault: true, updatedAt: new Date() } },
    );
    await writeAudit({
      actorId: actor.id,
      actorEmail: actor.email,
      action: "VOUCHER_SIGNATURE_DEFAULT_SET",
      entityType: "voucher_signature",
      entityId: id,
      entityLabel: target.name ?? "Approver signature",
    });
    return NextResponse.json({ defaultId: id });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const actor = await getActor();
    if (!actor)
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    if (!canManageSignatures(actor))
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });

    const db = await getDb();
    const signatures =
      db.collection<VoucherSignatureDocument>("voucherSignatures");
    const requestedId = new URL(request.url).searchParams.get("id");
    const signature =
      (requestedId ? await signatures.findOne({ _id: requestedId }) : null) ??
      (!requestedId
        ? (await signatures.findOne({ isDefault: true })) ??
          (await signatures.findOne({ _id: "approver" }))
        : null);
    if (!signature)
      return NextResponse.json({ error: "Signature not found." }, { status: 404 });

    await (await getStorageAdapter(signature.provider)).delete(signature.fileId);
    await signatures.deleteOne({ _id: signature._id });
    let defaultId: string | null = null;
    if (signature.isDefault || signature._id === "approver") {
      const next = await signatures
        .find({})
        .sort({ createdAt: -1, updatedAt: -1 })
        .limit(1)
        .next();
      if (next) {
        await signatures.updateMany(
          { isDefault: true },
          { $set: { isDefault: false } },
        );
        await signatures.updateOne(
          { _id: next._id },
          { $set: { isDefault: true, updatedAt: new Date() } },
        );
        defaultId = next._id;
      }
    }
    await writeAudit({
      actorId: actor.id,
      actorEmail: actor.email,
      action: "VOUCHER_SIGNATURE_CLEARED",
      entityType: "voucher_signature",
      entityId: signature._id,
      entityLabel: signature.name ?? "Approver signature",
    });
    return NextResponse.json({ cleared: true, defaultId });
  } catch (error) {
    return apiError(error);
  }
}
