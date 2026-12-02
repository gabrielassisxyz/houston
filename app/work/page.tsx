import { redirect } from "next/navigation";

/** `/work` opens the first work screen, the incident list. */
export default function WorkPage() {
  redirect("/work/incidents");
}
