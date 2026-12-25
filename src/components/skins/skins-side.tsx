import { CircleAlert, History, Plus, Shirt, Upload, type LucideIcon } from "lucide-react";
import { RadioGroup as RadioGroupPrimitive } from "radix-ui";
import { useTranslation } from "react-i18next";
import { AccountAvatar } from "@/components/accounts/account-avatar";
import { FadeScroll } from "@/components/fade-scroll";
import { FieldInfo } from "@/components/instances/field-row";
import { Segments } from "@/components/segments";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Account } from "@/lib/api";
import { gamesOfAccount, useInstances } from "@/lib/instances";
import { ariaShortcut } from "@/lib/platform";
import { pickSkinFiles, setSkinsAccount, setSkinsFilter, type SkinFilter } from "@/lib/skins";
import type { SkinsLayout } from "@/lib/skins-layout";
import { titleIfTruncated } from "@/lib/truncate";
import { cn } from "@/lib/utils";

export type SkinCounts = Record<SkinFilter, number>;

const FILTERS: { value: SkinFilter; icon: LucideIcon }[] = [
	{ value: "all", icon: Shirt },
	{ value: "uploaded", icon: Upload },
	{ value: "history", icon: History },
];

const LABEL = "flex h-7 shrink-0 items-center gap-0.5 px-2.5 text-[13px]/[18px] text-muted-foreground";
const ROW =
	"row-plate flex w-full items-center gap-3 px-2.5 text-left text-sm/5 font-medium [--row-gap:1px] aria-checked:font-semibold";

/** Левая колонка — только когда есть из каких аккаунтов выбирать. */
export function SkinsSide({
	layout,
	accounts,
	selected,
	offline,
	filter,
	counts,
}: {
	layout: SkinsLayout;
	accounts: Account[];
	selected: Account;
	/** Есть аккаунты без лицензии: объясняем, почему их здесь нет. */
	offline: boolean;
	filter: SkinFilter;
	/** `null`, пока библиотека не прочитана: ноль был бы неправдой. */
	counts: SkinCounts | null;
}) {
	const { t } = useTranslation();
	const instances = useInstances();
	const small = layout.size === "s";
	return (
		<aside
			className="flex shrink-0 flex-col rounded-2xl bg-panel"
			style={{ width: layout.side, padding: small ? 8 : 12 }}
		>
			<h1
				className={cn(
					"shrink-0 px-2.5 text-[22px]/7 font-semibold tracking-[-0.02em]",
					small ? "h-10 pt-1.5" : "h-11 pt-1",
				)}
			>
				{t("skins.title")}
			</h1>
			<div className={LABEL}>
				<span id="skins-accounts">{t("skins.account.label")}</span>
				{offline && (
					<FieldInfo title={t("skins.account.label")} text={t("skins.account.offlineNote")} />
				)}
			</div>
			<FadeScroll className="min-h-11">
				<RadioGroupPrimitive.Root
					aria-labelledby="skins-accounts"
					value={selected.id}
					loop={false}
					onValueChange={setSkinsAccount}
				>
					{accounts.map((account) => (
						<RadioGroupPrimitive.Item
							key={account.id}
							value={account.id}
							className={cn(ROW, small ? "h-[42px]" : "h-[46px]")}
						>
							<AccountAvatar account={account} size={small ? 24 : 32} showStatus={false} />
							<span className="min-w-0 flex-1 truncate" onPointerEnter={titleIfTruncated}>
								{account.username}
							</span>
							{account.needsRelogin ? (
								<Mark text={t("accounts.needsRelogin")}>
									<CircleAlert className="size-4 text-destructive" />
								</Mark>
							) : (
								gamesOfAccount(account.id, instances).length > 0 && (
									<Mark text={t("skins.account.playing")}>
										<span className="size-2 rounded-[3px] bg-primary" />
									</Mark>
								)
							)}
						</RadioGroupPrimitive.Item>
					))}
				</RadioGroupPrimitive.Root>
			</FadeScroll>
			<div className={cn(LABEL, "mt-3")} id="skins-filter">
				{t("skins.filter.label")}
			</div>
			<RadioGroupPrimitive.Root
				aria-labelledby="skins-filter"
				value={filter}
				loop={false}
				onValueChange={(next) => setSkinsFilter(next as SkinFilter)}
				className="shrink-0"
			>
				{FILTERS.map(({ value, icon: Icon }) => (
					<RadioGroupPrimitive.Item
						key={value}
						value={value}
						className={cn(ROW, small ? "h-[38px]" : "h-[42px]")}
					>
						<Icon
							className={cn(
								"size-4 shrink-0",
								value === filter ? "text-foreground" : "text-muted-foreground",
							)}
						/>
						<span className="min-w-0 flex-1 truncate">{t(`skins.filter.${value}`)}</span>
						<span className="text-[13px] font-normal text-muted-foreground tabular-nums">
							{counts?.[value]}
						</span>
					</RadioGroupPrimitive.Item>
				))}
			</RadioGroupPrimitive.Root>
			<div className="min-h-2 flex-1" />
			<Button
				variant="outline"
				data-skins-add
				aria-keyshortcuts={ariaShortcut("O")}
				className="shrink-0"
				onClick={() => void pickSkinFiles()}
			>
				<Plus />
				{t("skins.add")}
			</Button>
		</aside>
	);
}

function Mark({ text, children }: { text: string; children: React.ReactNode }) {
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<span className="flex size-4 shrink-0 items-center justify-center">
					<span aria-hidden className="flex">
						{children}
					</span>
					<span className="sr-only">{text}</span>
				</span>
			</TooltipTrigger>
			<TooltipContent>{text}</TooltipContent>
		</Tooltip>
	);
}

/** Аккаунт один: фильтры встают в строку поиска. */
export function SkinFilterSegments({ filter, counts }: { filter: SkinFilter; counts: SkinCounts }) {
	const { t } = useTranslation();
	return (
		<Segments
			label={t("skins.filter.label")}
			value={filter}
			layoutId="skins-filter"
			onChange={(next) => setSkinsFilter(next as SkinFilter)}
			options={FILTERS.map(({ value }) => ({
				value,
				content: (
					<>
						{t(value === "all" ? "skins.filter.allShort" : `skins.filter.${value}`)}
						<span className="ml-2 font-normal text-muted-foreground tabular-nums">
							{counts[value]}
						</span>
					</>
				),
			}))}
		/>
	);
}

export function AddSkinButton({ compact }: { compact: boolean }) {
	const { t } = useTranslation();
	const button = (
		<Button
			variant="outline"
			size={compact ? "icon" : "default"}
			data-skins-add
			aria-label={t("skins.add")}
			aria-keyshortcuts={ariaShortcut("O")}
			onClick={() => void pickSkinFiles()}
		>
			<Plus />
			{!compact && t("skins.addShort")}
		</Button>
	);
	if (!compact) return button;
	return (
		<Tooltip>
			<TooltipTrigger asChild>{button}</TooltipTrigger>
			<TooltipContent>{t("skins.add")}</TooltipContent>
		</Tooltip>
	);
}
