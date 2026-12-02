"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getUser } from "@/lib/session";
import { addMember, membersOf, removeMember, roleIn, teamsFor } from "@/lib/teams";
import { canManage, checkAdd, CURRENT_TEAM_COOKIE } from "@/lib/team-rules";

/**
 * Team settings. Adding and removing people is for the team's owner only; the server checks the role on every post, so a
 * form sent for another team changes nothing. The page shows the result from a short notice code, never from text in the address.
 */
const uuid = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "");
  return /^[0-9a-f-]{36}$/i.test(s) ? s : null;
};

export async function addMemberAction(formData: FormData) {
  const user = await getUser();
  if (!user) redirect("/signin");
  const teamId = uuid(formData.get("team"));
  const role = teamId ? await roleIn(teamId, user.id) : null;
  const members = teamId && role ? (await membersOf(teamId)).map((m) => m.email) : [];
  const r = checkAdd(String(formData.get("email") ?? ""), members, role);
  if (!r.ok) redirect(`/settings?notice=${r.reason}`);
  await addMember(teamId!, r.email, user.id);
  redirect("/settings?notice=added");
}

export async function removeMemberAction(formData: FormData) {
  const user = await getUser();
  if (!user) redirect("/signin");
  const teamId = uuid(formData.get("team"));
  const memberId = uuid(formData.get("member"));
  if (!teamId || !memberId || !canManage(await roleIn(teamId, user.id))) redirect("/settings?notice=not_owner");
  await removeMember(teamId, memberId);
  redirect("/settings?notice=removed");
}

/** Which team new projects go into, for a person in more than one team. Kept in a cookie for a year. */
export async function chooseTeamAction(formData: FormData) {
  const user = await getUser();
  if (!user) redirect("/signin");
  const teamId = uuid(formData.get("team"));
  if (teamId && (await teamsFor(user.id)).some((t) => t.teamId === teamId)) {
    (await cookies()).set(CURRENT_TEAM_COOKIE, teamId, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 365 * 86_400, path: "/" });
  }
  redirect("/settings?notice=switched");
}
