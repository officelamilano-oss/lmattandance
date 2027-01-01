import "./notes.css";
import { NotesPage } from "@/components/notes-page";
import { requireActor } from "@/lib/permissions";
import { canViewNotes } from "@/lib/access-control";
import { redirect } from "next/navigation";

export default async function NotesRoute() {
  const actor = await requireActor();
  if (!canViewNotes(actor.role, actor.permissions)) redirect("/unauthorized");
  return <NotesPage key={actor.id.toHexString()} userId={actor.id.toHexString()} />;
}
