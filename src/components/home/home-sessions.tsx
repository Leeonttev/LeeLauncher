import { useTranslation } from "react-i18next";
import { SessionRow } from "@/components/sessions/session-row";
import { useAccounts } from "@/lib/accounts";
import { gameSessions, useInstances } from "@/lib/instances";

/** «Сейчас в игре» — когда игр две и больше; одну видно и на баннере. */
export function HomeSessions() {
	const { t } = useTranslation();
	const store = useInstances();
	const accounts = useAccounts();
	const sessions = gameSessions(store, accounts);
	if (sessions.length < 2) return null;
	return (
		<section aria-labelledby="home-sessions">
			<h2 id="home-sessions" className="text-xl/[26px] font-semibold tracking-[-0.015em]">
				{t("sessions.title")}
				<span className="font-normal text-muted-foreground">
					{` · ${t("sessions.count", { count: sessions.length })}`}
				</span>
			</h2>
			<div className="mt-2 divide-y divide-border">
				{sessions.map(({ instance, copy }) => (
					<SessionRow
						key={`${instance.id}:${copy.key}`}
						instance={instance}
						copy={copy}
						size="md"
					/>
				))}
			</div>
		</section>
	);
}
