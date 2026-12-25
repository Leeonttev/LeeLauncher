import { formatDuration } from "@/lib/format";
import { useNow, type ProcessInfo } from "@/lib/instances";

/** Сколько идёт копия игры; `null` — ещё запускается. */
export function useSessionTime(copy: ProcessInfo): string | null {
	const startedAt = copy.phase === "running" ? copy.startedAt : null;
	const now = useNow(startedAt !== null);
	if (startedAt === null) return null;
	return formatDuration(Math.max(0, Math.floor((now - startedAt) / 1000)));
}
