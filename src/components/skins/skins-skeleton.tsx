import { Skeleton } from "@/components/ui/skeleton";
import { useDelayedFlag } from "@/hooks/use-delayed-flag";
import { useMainSize } from "@/hooks/use-main-size";
import { useAccounts } from "@/lib/accounts";
import { skinsLayout, type SkinsLayout } from "@/lib/skins-layout";

const COUNT = 24;

export function SkinCellsSkeleton({ layout }: { layout: SkinsLayout }) {
	return (
		<div
			aria-busy
			className="grid min-h-0 flex-1 content-start overflow-clip"
			style={{
				gridTemplateColumns: `repeat(${layout.columns}, ${layout.cell}px)`,
				gap: layout.cellGap,
			}}
		>
			{Array.from({ length: COUNT }, (_, index) => (
				<Skeleton
					key={index}
					className="rounded-xl"
					style={{ height: layout.row - layout.cellGap }}
				/>
			))}
		</div>
	);
}

/** Пока грузится код страницы: те же блоки по тому же расчёту. */
export function SkinsPageSkeleton() {
	const late = useDelayedFlag(true, 150);
	const [ref, size] = useMainSize();
	const { accounts } = useAccounts();
	const layout =
		size &&
		skinsLayout({
			...size,
			accounts: accounts.filter((account) => account.kind === "microsoft").length,
			count: COUNT,
		});
	return (
		<div
			ref={ref}
			aria-busy
			className="flex min-h-0 flex-1"
			style={
				layout
					? {
							gap: layout.gap,
							padding: `${layout.top}px ${layout.gutter}px ${layout.bottom}px`,
						}
					: undefined
			}
		>
			{layout && (
				<>
					{layout.side > 0 && (
						<div className="shrink-0 rounded-2xl bg-panel" style={{ width: layout.side }} />
					)}
					<div
						className="flex shrink-0 flex-col gap-3 overflow-clip rounded-2xl bg-panel"
						style={{ width: layout.middle, padding: layout.padding }}
					>
						{late && (
							<>
								<Skeleton className="h-9 shrink-0 rounded-lg" />
								<SkinCellsSkeleton layout={layout} />
							</>
						)}
					</div>
					<div className="shrink-0 rounded-2xl bg-panel" style={{ width: layout.fitting }} />
				</>
			)}
		</div>
	);
}
