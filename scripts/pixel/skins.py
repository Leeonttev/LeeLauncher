# Манекен для «Скинов» (развёртка 64x64).

# (x0, y0, ширина, высота, глубина) коробки на развёртке
PARTS = {
	"head": (0, 0, 8, 8, 8),
	"body": (16, 16, 8, 12, 4),
	"rarm": (40, 16, 4, 12, 4),
	"larm": (32, 48, 4, 12, 4),
	"rleg": (0, 16, 4, 12, 4),
	"lleg": (16, 48, 4, 12, 4),
}

MANNEQUIN = {"a": "#c8d0d8", "b": "#b4bdc5", "c": "#9aa4af", "d": "#7b8793", "mark": "#32ade6", "eye": "#5c6873"}
# Знак на груди, координаты передней грани тела.
PLAY_MARK = {(3, 2), (3, 3), (4, 3), (3, 4), (4, 4), (5, 4), (3, 5), (4, 5), (3, 6)}


def _rgb(s):
	s = s.lstrip("#")
	return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))


def _faces(x0, y0, w, h, d):
	yield "top", x0 + d, y0, w, d
	yield "bottom", x0 + d + w, y0, w, d
	yield "right", x0, y0 + d, d, h
	yield "front", x0 + d, y0 + d, w, h
	yield "left", x0 + d + w, y0 + d, d, h
	yield "back", x0 + d + w + d, y0 + d, w, h


def _block(face, u, v, h):
	if face in ("top", "bottom"):
		return "b"
	if v == 0:
		return "a"
	if v == h - 1:
		return "c"
	return "a" if (u + v) % 7 else "b"


def _head(face, u, v, w, h):
	if face == "front" and (u, v) in {(2, 4), (5, 4)}:
		return "eye"
	if face == "front" and v == 6 and 3 <= u <= 4:
		return "c"
	if face == "top":
		return "a"
	return _block(face, u, v, h)


def _body(face, u, v, w, h):
	if face == "front" and (u, v) in PLAY_MARK:
		return "mark"
	if v == 8:
		return "d"
	if face in ("front", "back") and u in (0, w - 1) and v < 8:
		return "b"
	return _block(face, u, v, h)


def _limb(face, u, v, w, h):
	if v in (4, 5) and face not in ("top", "bottom"):
		return "d" if v == 4 else "c"
	return _block(face, u, v, h)


def mannequin(Image):
	im = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
	px = im.load()
	painters = {"head": _head, "body": _body, "rarm": _limb, "larm": _limb, "rleg": _limb, "lleg": _limb}
	for part, paint in painters.items():
		for face, fx, fy, fw, fh in _faces(*PARTS[part]):
			for v in range(fh):
				for u in range(fw):
					px[fx + u, fy + v] = _rgb(MANNEQUIN[paint(face, u, v, fw, fh)]) + (255,)
	return im


def build(Image):
	return {"mannequin": mannequin(Image)}
