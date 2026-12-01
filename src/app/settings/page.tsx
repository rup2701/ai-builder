import { redirect } from "next/navigation";
import { getUser } from "@/lib/session";
import { buildAllowance } from "@/lib/builds";
import { currentTeamId, membersOf, teamsFor } from "@/lib/teams";
import { canManage, MAX_TEAM_MEMBERS, teamNoticeText } from "@/lib/team-rules";
import { signOutAction } from "@/app/actions";
import AppShell from "@/components/app/AppShell";
import { addMemberAction, removeMemberAction, chooseTeamAction } from "./actions";

export const dynamic = "force-dynamic";

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const button = "rounded-xl border border-foreground/25 px-4 py-2 text-sm hover:bg-foreground hover:text-background focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground";
const small = "rounded-lg border border-border px-3 py-1.5 text-xs text-foreground/85 transition-colors hover:border-foreground/30 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export default async function Settings({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getUser();
  if (!user) redirect("/signin");
  const notice = teamNoticeText(one((await searchParams).notice));
  const memberships = await teamsFor(user.id);
  const current = await currentTeamId(user.id, memberships);
  const teams = await Promise.all(
    memberships.map(async (t) => ({ ...t, members: await membersOf(t.teamId), builds: await buildAllowance(t.teamId) })),
  );

  return (
    <AppShell active="settings" email={user.email ?? null}>
      <div className="mx-auto max-w-3xl px-4 py-10">
        <h1 className="text-4xl">Settings</h1>

        {notice && (
          <p role="status" className={`mt-6 rounded-2xl px-4 py-3 text-sm ${notice.warn ? "bg-destructive/[0.07] text-destructive" : "bg-foreground/[0.05] text-foreground/88"}`}>
            {notice.text}
          </p>
        )}

        <dl className="mt-8 divide-y divide-foreground/10 rounded-3xl border border-foreground/10 bg-white">
          <div className="flex items-center justify-between gap-4 p-5">
            <dt className="text-sm text-foreground/72">Signed in as</dt>
            <dd className="min-w-0 truncate text-sm">{user.email}</dd>
          </div>
        </dl>

        {teams.map((t) => {
          const owner = canManage(t.role);
          const { limit, used } = t.builds;
          return (
            <section key={t.teamId} aria-labelledby={`team-${t.teamId}`} className="mt-8 rounded-3xl border border-foreground/10 bg-white">
              <div className="flex flex-wrap items-center justify-between gap-3 p-5">
                <div className="min-w-0">
                  <h2 id={`team-${t.teamId}`} className="truncate text-lg font-medium">
                    Team: {t.name}
                  </h2>
                  <p className="mt-0.5 text-sm text-foreground/72">
                    {owner ? "You own this team." : "You are a member."} Everyone in it can open, build and change all of its projects.
                    {" "}Website builds used: {limit > 0 ? `${used} of ${limit}` : `${used} (no limit)`}.
                  </p>
                </div>
                {teams.length > 1 &&
                  (t.teamId === current ? (
                    <span className="text-xs text-foreground/72">New projects go here</span>
                  ) : (
                    <form action={chooseTeamAction}>
                      <input type="hidden" name="team" value={t.teamId} />
                      <button type="submit" className={small}>
                        Put new projects here
                      </button>
                    </form>
                  ))}
              </div>

              <ul className="divide-y divide-foreground/10 border-t border-foreground/10" aria-label={`People in ${t.name}`}>
                {t.members.map((m) => (
                  <li key={m.userId} className="flex items-center justify-between gap-4 px-5 py-3">
                    <span className="min-w-0 truncate text-sm">
                      {m.email}
                      {m.userId === user.id ? " (you)" : ""}
                    </span>
                    <span className="flex shrink-0 items-center gap-3">
                      <span className="text-xs text-foreground/72">{m.role === "owner" ? "Owner" : "Member"}</span>
                      {owner && m.role !== "owner" && (
                        <form action={removeMemberAction}>
                          <input type="hidden" name="team" value={t.teamId} />
                          <input type="hidden" name="member" value={m.userId} />
                          <button type="submit" className={small} aria-label={`Remove ${m.email}`}>
                            Remove
                          </button>
                        </form>
                      )}
                    </span>
                  </li>
                ))}
              </ul>

              {owner && t.members.length < MAX_TEAM_MEMBERS && (
                <form action={addMemberAction} className="flex flex-wrap items-end gap-3 border-t border-foreground/10 p-5">
                  <input type="hidden" name="team" value={t.teamId} />
                  <label className="min-w-0 flex-1 text-sm">
                    <span className="text-foreground/72">Add someone by their Google email</span>
                    <input
                      type="email"
                      name="email"
                      required
                      autoComplete="off"
                      className="mt-1.5 block w-full rounded-xl border border-foreground/20 px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
                    />
                  </label>
                  <button type="submit" className={button}>
                    Add
                  </button>
                </form>
              )}
            </section>
          );
        })}

        <form action={signOutAction} className="mt-8">
          <button type="submit" className={button}>
            Sign out
          </button>
        </form>
      </div>
    </AppShell>
  );
}
