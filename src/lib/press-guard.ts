const DIALOGS = "[role=dialog],[role=alertdialog]";
const CONTROLS = "button,a,label,input,textarea,[role=menuitem],[role=option]";

let first: Element | null = null;
let blocked = false;

function controlOf(target: EventTarget | null) {
	return target instanceof Element ? target.closest(CONTROLS) : null;
}

function stop(event: Event) {
	event.preventDefault();
	event.stopImmediatePropagation();
}

/*
 * В окнах кнопка под курсором или фокусом часто сменяется другой. Второй щелчок двойного и повтор
 * зажатого Enter относятся к прежней: новой они не достаются.
 */
document.addEventListener(
	"mousedown",
	(event) => {
		const control = controlOf(event.target);
		if (event.detail <= 1) {
			first = control;
			blocked = false;
			return;
		}
		blocked = control !== null && control !== first && Boolean(control.closest(DIALOGS));
		if (blocked) stop(event);
	},
	true,
);

document.addEventListener("click", (event) => blocked && event.detail > 1 && stop(event), true);

document.addEventListener(
	"keydown",
	(event) => {
		if (!event.repeat || event.key !== "Enter" || !(event.target instanceof Element)) return;
		if (event.target.closest(DIALOGS) && !event.target.closest("textarea")) stop(event);
	},
	true,
);
