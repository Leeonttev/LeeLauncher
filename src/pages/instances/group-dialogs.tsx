import { Info } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { CancelButton, FieldLabel, MainButton, Note } from "@/components/dialog-parts";
import { FadeScroll } from "@/components/fade-scroll";
import { InstanceThumb } from "@/components/instances/instance-cover";
import { QuestionDialog } from "@/components/question-dialog";
import { Checkbox } from "@/components/ui/checkbox";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { toAppError } from "@/lib/errors";
import {
	closeGroupDialog,
	findGroup,
	GROUP_NAME_MAX,
	groupErrorText,
	groupKey,
	groupNameLength,
	normalizeGroupName,
	restoreGroupDialogFocus,
	useGroupDialogs,
	type GroupDialogs as DialogsState,
} from "@/lib/groups";
import { coverArt } from "@/lib/covers";
import {
	moveInstanceToGroup,
	moveInstancesToGroup,
	removeGroup,
	renameGroup,
	useInstances,
} from "@/lib/instances";
import { cn } from "@/lib/utils";

const COUNTER_FROM = 24;

export function GroupDialogs() {
	const dialogs = useGroupDialogs();
	return (
		<>
			<NameDialog dialogs={dialogs} />
			<DeleteDialog dialogs={dialogs} />
		</>
	);
}

function NameDialog({ dialogs }: { dialogs: DialogsState }) {
	const { t } = useTranslation();
	const store = useInstances();
	const kind = dialogs.kind === "new" || dialogs.kind === "rename" ? dialogs.kind : null;
	const instance =
		kind === "new" ? (store.instances.find((i) => i.id === dialogs.instanceId) ?? null) : null;
	const pick = kind === "new" && dialogs.instanceId === null;
	const open =
		dialogs.open &&
		kind !== null &&
		(kind === "rename" ? Boolean(dialogs.group) : pick ? store.instances.length > 0 : Boolean(instance));
	const [busy, setBusy] = useState<{ session: number } | null>(null);
	const saving = busy?.session === dialogs.session;

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				if (!next && !saving) closeGroupDialog();
			}}
		>
			<DialogContent
				size={400}
				onCloseAutoFocus={restoreGroupDialogFocus}
				onEscapeKeyDown={(e) => saving && e.preventDefault()}
			>
				<DialogHeader>
					<DialogTitle>
						{kind === "rename" ? t("groups.renameDialog.title") : t("groups.newDialog.title")}
					</DialogTitle>
					<DialogDescription className={kind === "new" && !pick ? undefined : "sr-only"}>
						{kind === "rename"
							? dialogs.group
							: pick
								? t("groups.newDialog.pickDescription")
								: t("groups.newDialog.description", { name: instance?.name ?? "" })}
					</DialogDescription>
				</DialogHeader>
				{kind && (
					<NameForm
						key={dialogs.session}
						kind={kind}
						instanceId={instance?.id ?? null}
						pick={pick}
						current={kind === "rename" ? (dialogs.group ?? "") : ""}
						onBusyChange={(value) =>
							setBusy((prev) =>
								value
									? prev?.session === dialogs.session
										? prev
										: { session: dialogs.session }
									: null,
							)
						}
					/>
				)}
			</DialogContent>
		</Dialog>
	);
}

function NameForm({
	kind,
	instanceId,
	pick,
	current,
	onBusyChange,
}: {
	kind: "new" | "rename";
	instanceId: string | null;
	/** Пустых папок не бывает. */
	pick: boolean;
	current: string;
	onBusyChange: (busy: boolean) => void;
}) {
	const { t } = useTranslation();
	const store = useInstances();
	const [value, setValue] = useState(current);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const name = normalizeGroupName(value);
	const length = groupNameLength(name);
	const existing = name ? findGroup(store.instances, name) : null;
	// Та же группа в другом регистре — не «другая».
	const merge = kind === "rename" && existing !== null && groupKey(existing) !== groupKey(current);
	const unchanged = kind === "rename" && name === current;
	const valid = length >= 1 && length <= GROUP_NAME_MAX;
	const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
	const canSubmit = valid && !unchanged && !busy && (!pick || selected.size > 0);

	useEffect(() => onBusyChange(busy), [busy, onBusyChange]);

	const submit = async (event: FormEvent) => {
		event.preventDefault();
		if (!canSubmit) return;
		setBusy(true);
		setError(null);
		try {
			if (kind === "new") {
				if (pick) {
					const ids = store.instances.filter((i) => selected.has(i.id)).map((i) => i.id);
					await moveInstancesToGroup(ids, existing ?? name);
				} else if (instanceId) await moveInstanceToGroup(instanceId, existing ?? name);
			} else {
				await renameGroup(current, name);
			}
			closeGroupDialog();
		} catch (err) {
			setError(groupErrorText(toAppError(err)));
			setBusy(false);
		}
	};

	const submitLabel =
		kind === "new"
			? existing
				? t("groups.newDialog.move")
				: t("groups.newDialog.create")
			: merge
				? t("groups.renameDialog.mergeButton")
				: t("groups.renameDialog.save");

	return (
		<form onSubmit={(e) => void submit(e)} noValidate className="flex min-h-0 flex-col gap-5">
			<div className="shrink-0">
				<FieldLabel
					htmlFor="group-name"
					end={length >= COUNTER_FROM && t("groups.newDialog.counter", { count: length })}
				>
					{t("groups.newDialog.label")}
				</FieldLabel>
				<Input
					id="group-name"
					autoFocus
					value={value}
					maxLength={GROUP_NAME_MAX}
					spellCheck={false}
					autoComplete="off"
					readOnly={busy}
					placeholder={kind === "new" ? t("groups.newDialog.placeholder") : undefined}
					aria-invalid={Boolean(error) || undefined}
					aria-describedby="group-name-note"
					onFocus={(e) => e.currentTarget.select()}
					onChange={(e) => {
						setValue(e.target.value);
						setError(null);
					}}
				/>
				<div id="group-name-note">
					{error ? (
						<Note tone="destructive" role="alert" className="mt-1.5">
							{error}
						</Note>
					) : (
						(kind === "new" ? existing : merge) && (
							<Note icon={Info} className="mt-1.5">
								{kind === "new"
									? pick
										? t("groups.newDialog.existsMany")
										: t("groups.newDialog.exists")
									: t("groups.renameDialog.merge", { name: existing })}
							</Note>
						)
					)}
				</div>
			</div>
			{pick && (
				<InstancePicker
					selected={selected}
					disabled={busy}
					onChange={(id, checked) =>
						setSelected((prev) => {
							const next = new Set(prev);
							if (checked) next.add(id);
							else next.delete(id);
							return next;
						})
					}
				/>
			)}
			<DialogFooter>
				<CancelButton blocked={busy} onClick={closeGroupDialog}>
					{t("common.cancel")}
				</CancelButton>
				<MainButton type="submit" busy={busy} blocked={!busy && !canSubmit}>
					{submitLabel}
				</MainButton>
			</DialogFooter>
		</form>
	);
}

function InstancePicker({
	selected,
	disabled,
	onChange,
}: {
	selected: ReadonlySet<string>;
	disabled: boolean;
	onChange: (id: string, checked: boolean) => void;
}) {
	const { t, i18n } = useTranslation();
	const store = useInstances();
	const instances = [...store.instances].sort((a, b) =>
		a.name.localeCompare(b.name, i18n.language, { numeric: true, sensitivity: "base" }),
	);
	return (
		<div className="flex min-h-0 flex-col">
			<div className="flex items-baseline justify-between gap-3 text-[13px]/[18px] text-muted-foreground">
				<span id="group-pick-label">{t("groups.newDialog.instances")}</span>
				<span>{t("groups.newDialog.selected", { count: selected.size })}</span>
			</div>
			<FadeScroll
				role="group"
				aria-labelledby="group-pick-label"
				className="-mx-3 mt-1.5 max-h-60 min-h-24"
			>
				{instances.map((instance) => {
					const id = `group-pick-${instance.id}`;
					return (
						<label
							key={instance.id}
							htmlFor={id}
							className={cn(
								"flex h-12 shrink-0 cursor-pointer items-center gap-3 rounded-lg px-3 transition-[background-color] duration-(--duration-fast) ease-out hover:bg-(--row-hover)",
								disabled && "pointer-events-none opacity-50",
							)}
						>
							<Checkbox
								id={id}
								checked={selected.has(instance.id)}
								disabled={disabled}
								onCheckedChange={(checked) => onChange(instance.id, checked === true)}
							/>
							<InstanceThumb art={coverArt(instance)} size={32} />
							<span className="min-w-0 flex-1">
								<span className="block truncate text-sm/5 font-medium">{instance.name}</span>
								{instance.group && (
									<span className="block truncate text-[13px]/[18px] text-muted-foreground">
										{t("groups.newDialog.inFolder", { group: instance.group })}
									</span>
								)}
							</span>
						</label>
					);
				})}
			</FadeScroll>
		</div>
	);
}

function DeleteDialog({ dialogs }: { dialogs: DialogsState }) {
	const { t } = useTranslation();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<{ session: number; text: string } | null>(null);
	const open = dialogs.open && dialogs.kind === "delete" && Boolean(dialogs.group);
	const name = dialogs.group ?? "";
	const errorText = error?.session === dialogs.session ? error.text : null;

	const confirm = async () => {
		setBusy(true);
		setError(null);
		try {
			await removeGroup(name);
			closeGroupDialog();
		} catch (err) {
			setError({ session: dialogs.session, text: groupErrorText(toAppError(err)) });
		}
		setBusy(false);
	};

	return (
		<QuestionDialog
			open={open}
			onClose={closeGroupDialog}
			onCloseAutoFocus={restoreGroupDialogFocus}
			title={t("groups.deleteDialog.title", { name })}
			description={t("groups.deleteDialog.description")}
			note={
				errorText && (
					<Note tone="destructive" role="alert">
						{errorText}
					</Note>
				)
			}
			confirm={t("groups.deleteDialog.confirm")}
			destructive
			busy={busy}
			onConfirm={() => void confirm()}
		/>
	);
}
