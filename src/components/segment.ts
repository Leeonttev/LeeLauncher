/** Кольцо фокуса пункта — рамка внутри на `::after`: снаружи до края группы всего 4 px, а `outline` внутрь закрыла бы плашка. */
export const segmentGroup =
	"inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-transparent bg-control p-[3px]";

export const segmentItem =
	"relative flex h-7 cursor-pointer items-center justify-center rounded-sm text-[13px]/[18px] font-medium text-muted-foreground transition-colors duration-(--duration-fast) ease-out hover:text-foreground after:pointer-events-none after:absolute after:inset-0 after:rounded-sm after:border-2 after:border-transparent focus-visible:outline-none focus-visible:after:border-ring disabled:pointer-events-none disabled:opacity-45 aria-disabled:cursor-default aria-disabled:not-aria-checked:hover:text-muted-foreground aria-checked:text-foreground";

export const segmentThumb = "absolute inset-0 rounded-sm border border-transparent bg-segment-on";

export const segmentSpring = { type: "spring", stiffness: 500, damping: 40, mass: 0.8 } as const;
