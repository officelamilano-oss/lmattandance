import "./notes.css";
import { NotesPage } from "@/components/notes-page";
import { requireActor } from "@/lib/permissions";

export default async function NotesRoute() {
  const actor = await requireActor();
  return <NotesPage key={actor.id.toHexString()} userId={actor.id.toHexString()} />;
}
