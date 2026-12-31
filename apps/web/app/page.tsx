import { redirect } from "next/navigation";

/** Fancy's website lives elsewhere. This address opens the app, which asks for a sign-in if there is none. */
export default function Home() {
  redirect("/admin");
}
