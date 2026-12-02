import { redirect } from "next/navigation";

/**
 * The framed work dashboard is gone. `/work` redirects to `/` for now;
 * B13, which creates `/work/incidents`, changes the target to it.
 */
export default function WorkPage() {
  redirect("/");
}
