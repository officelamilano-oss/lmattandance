import "./notes.css";
import { NotesPage } from "@/components/notes-page";
import { requireActor } from "@/lib/permissions";
import { canViewNotes } from "@/lib/access-control";
import { getDb } from "@/lib/mongodb";
import type { OutletDocument } from "@/lib/models";
import { redirect } from "next/navigation";

export default async function NotesRoute() {
  const actor = await requireActor();
  if (!canViewNotes(actor.role, actor.permissions)) redirect("/unauthorized");
  const outlets =
    actor.role === "MAIN_ADMIN" || !actor.outletIds.length
      ? []
      : await (
          await getDb()
        )
          .collection<OutletDocument>("outlets")
          .find({ _id: { $in: actor.outletIds }, active: true })
          .project({ code: 1, name: 1 })
          .sort({ code: 1 })
          .toArray();
  return (
    <NotesPage
      key={actor.id.toHexString()}
      userId={actor.id.toHexString()}
      outlets={outlets.map((outlet) => ({
        id: outlet._id.toHexString(),
        code: outlet.code,
        name: outlet.name,
      }))}
      admin={actor.role === "MAIN_ADMIN"}
    />
  );
}
