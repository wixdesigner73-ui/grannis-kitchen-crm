import { redirect } from "next/navigation";
import { getSession } from "@/lib/dal";
import { homePathFor } from "@/lib/permissions";

export default async function Home() {
  const session = await getSession();

  if (!session) redirect("/login");
  redirect(homePathFor(session.user.effectiveRole));
}
