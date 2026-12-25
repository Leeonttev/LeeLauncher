import { User } from "lucide-react";
import type { Account } from "@/lib/api";
import { useHead } from "@/lib/heads";
import { cn } from "@/lib/utils";

/** Голова 8×8: размеры кратны 8, чтобы пиксель головы был целым. 16 — только в подписях запущенной игры. */
export type AvatarSize = 16 | 24 | 32 | 40;

/** Кнопка с головой 32 в 4 px от края: 10 − 4 = 6. */
const NESTED_RADIUS = "rounded-sm";

const SIZE: Record<AvatarSize, string> = {
	16: "size-4 rounded-[4px]",
	24: "size-6 rounded-sm",
	32: "size-8 rounded-md",
	40: "size-10 rounded-lg",
};

type AccountAvatarProps = {
	account: Pick<Account, "id" | "needsRelogin">;
	size: AvatarSize;
	surface?: "sidebar" | "popover" | "dialog" | "cover";
	/** Красная точка «нужно войти снова». */
	showStatus?: boolean;
	/** Голова 32 внутри кнопки: углы идут параллельно её углам. */
	nested?: boolean;
	className?: string;
};

export function AccountAvatar({
	account,
	size,
	surface = "sidebar",
	showStatus = true,
	nested = false,
	className,
}: AccountAvatarProps) {
	const { url, waiting } = useHead(account.id);
	return (
		<span className={cn("relative inline-flex shrink-0", className)}>
			<span
				aria-hidden
				className={cn(
					"relative flex items-center justify-center overflow-clip bg-foreground/10 select-none",
					SIZE[size],
					nested && NESTED_RADIUS,
					waiting && "animate-pulse",
				)}
			>
				{url ? (
					<img
						src={url}
						alt=""
						draggable={false}
						className="absolute inset-0 size-full [image-rendering:pixelated]"
					/>
				) : (
					!waiting && <User className="text-muted-foreground" />
				)}
			</span>
			{showStatus && account.needsRelogin && (
				<span
					aria-hidden
					className={cn(
						"absolute -right-1 -bottom-1 flex size-3 items-center justify-center rounded-[5px]",
						surface === "sidebar"
							? "bg-sidebar"
							: surface === "popover"
								? "bg-popover"
								: surface === "dialog"
									? "bg-dialog"
									: "bg-cover-scrim",
					)}
				>
					<span className="size-2 rounded-[3px] bg-destructive" />
				</span>
			)}
		</span>
	);
}
