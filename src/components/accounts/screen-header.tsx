import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** `quiet` — пояснение только для чтения с экрана: на виду и так всё понятно. */
export function ScreenHeader({
	title,
	description,
	quiet,
}: {
	title: string;
	description: string;
	quiet?: boolean;
}) {
	return (
		<DialogHeader className="pr-0">
			<DialogTitle>{title}</DialogTitle>
			<DialogDescription className={quiet ? "sr-only" : undefined}>{description}</DialogDescription>
		</DialogHeader>
	);
}
