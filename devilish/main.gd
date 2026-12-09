extends Node2D
## DEVILISH - a troll platformer. Every level is a lie.
## All visuals and sounds are generated in code, no assets needed.
## Godot 4.3+ (GL Compatibility renderer).

enum State { TITLE, PLAY, DEAD, WON, END }

const TS := 32
const COLS := 40
const ROWS := 22
const W := 1280.0
const H := 704.0
const LEVEL_COUNT := 8

# Player tuning
const PW := 20.0
const PH := 28.0
const RUN := 235.0
const ACC_G := 2800.0
const ACC_A := 1800.0
const FRIC_G := 3200.0
const FRIC_A := 700.0
const GRAV := 1700.0
const MAX_FALL := 900.0
const JUMP_V := -680.0
const SPRING_V := -960.0
const JUMP_CUT := -250.0

var state := State.TITLE
var level_idx := 0
var level: Dictionary = {}
var grid: Array = []
var start_cell := Vector2i(2, 19)
var fakes: Dictionary = {}
var ents: Array = []
var revealed: Dictionary = {}
var spring_anim: Dictionary = {}

var pos := Vector2.ZERO
var vel := Vector2.ZERO
var on_ground := false
var coyote := 0.0
var jump_buf := 0.0
var jumping := false
var face := 1
var squash := Vector2.ONE
var anim_t := 0.0

var deaths := 0
var total_time := 0.0
var level_time := 0.0
var shake := 0.0
var flash := 0.0
var state_t := 0.0
var banner_t := 0.0
var fade_in := 0.0
var clock := 0.0
var taunt := ""
var cam_off := Vector2.ZERO

var parts: Array = []
var embers: Array = []
var sfx: Dictionary = {}
var players: Array = []
var player_i := 0
var font: Font
var rng := RandomNumberGenerator.new()

var taunts: Array[String] = [
	"Ouch.", "Did you not see that?", "Really?", "That was on purpose.",
	"Skill issue.", "Trust no one.", "The floor lied.", "Try again!",
	"So close!", "Devil: 1   You: 0", "Nice try.", "Have you tried not dying?",
	"Whoopsie.", "It was right there!", "Classic.",
]


func _ready() -> void:
	get_window().title = "Devilish"
	font = ThemeDB.fallback_font
	rng.randomize()
	_build_audio()
	for i in 45:
		embers.append({
			"p": Vector2(rng.randf_range(0.0, W), rng.randf_range(0.0, H)),
			"s": rng.randf_range(12.0, 40.0),
			"r": rng.randf_range(1.0, 2.6),
			"ph": rng.randf() * TAU,
		})
	_load_level(0)
	state = State.TITLE


# ----------------------------------------------------------------------------
# Audio (synthesized)
# ----------------------------------------------------------------------------
func _make_sfx(f0: float, f1: float, dur: float, vol: float, wave: int, noise: float) -> AudioStreamWAV:
	var rate := 22050
	var n := int(rate * dur)
	var data := PackedByteArray()
	data.resize(n * 2)
	var phase := 0.0
	for i in n:
		var t := float(i) / float(n)
		var f := lerpf(f0, f1, t)
		phase += f / float(rate)
		var s := 0.0
		if wave == 0:
			s = signf(sin(TAU * phase))
		elif wave == 1:
			s = sin(TAU * phase)
		else:
			s = 2.0 * (phase - floorf(phase + 0.5))
		s = s * (1.0 - noise) + rng.randf_range(-1.0, 1.0) * noise
		var env := (1.0 - t) * minf(1.0, t * 40.0)
		var v := int(clampf(s * env * vol, -1.0, 1.0) * 32767.0)
		data.encode_s16(i * 2, v)
	var w := AudioStreamWAV.new()
	w.format = AudioStreamWAV.FORMAT_16_BITS
	w.mix_rate = rate
	w.stereo = false
	w.data = data
	return w


func _build_audio() -> void:
	sfx["jump"] = _make_sfx(260.0, 620.0, 0.14, 0.28, 0, 0.0)
	sfx["land"] = _make_sfx(120.0, 60.0, 0.06, 0.3, 1, 0.5)
	sfx["die"] = _make_sfx(520.0, 40.0, 0.45, 0.5, 2, 0.35)
	sfx["win"] = _make_sfx(440.0, 1320.0, 0.45, 0.35, 1, 0.0)
	sfx["pop"] = _make_sfx(900.0, 250.0, 0.1, 0.25, 0, 0.0)
	sfx["thud"] = _make_sfx(140.0, 40.0, 0.18, 0.5, 1, 0.5)
	sfx["boing"] = _make_sfx(180.0, 900.0, 0.3, 0.35, 1, 0.0)
	sfx["vanish"] = _make_sfx(300.0, 90.0, 0.12, 0.25, 1, 0.7)
	sfx["reveal"] = _make_sfx(500.0, 900.0, 0.2, 0.3, 1, 0.0)
	for i in 8:
		var p := AudioStreamPlayer.new()
		p.volume_db = -6.0
		add_child(p)
		players.append(p)


func _play(sound: String) -> void:
	var p: AudioStreamPlayer = players[player_i]
	player_i = (player_i + 1) % players.size()
	p.stream = sfx[sound]
	p.play()


# ----------------------------------------------------------------------------
# Level building helpers
# ----------------------------------------------------------------------------
func _blank() -> Array:
	var g := []
	for y in ROWS:
		var row := []
		row.resize(COLS)
		row.fill(".")
		g.append(row)
	return g


func _r(g: Array, ch: String, x: int, y: int, w: int = 1, h: int = 1) -> void:
	for yy in range(y, y + h):
		for xx in range(x, x + w):
			if xx >= 0 and xx < COLS and yy >= 0 and yy < ROWS:
				g[yy][xx] = ch


# Legend:  # wall   ^ spike   v ceiling spike   E exit   X fake exit (kills)
#          f floor that vanishes when stepped on   F floor that vanishes as you approach
#          i invisible block   h hidden spike   d falling spike   o patrol saw
#          D exit that runs away   = spring
func _make_level(i: int) -> Dictionary:
	match i:
		0: return _lvl_1()
		1: return _lvl_2()
		2: return _lvl_3()
		3: return _lvl_4()
		4: return _lvl_5()
		5: return _lvl_6()
		6: return _lvl_7()
		7: return _lvl_8()
	return _lvl_1()


func _lvl_1() -> Dictionary:
	var g := _blank()
	_r(g, "#", 0, 20, 40, 2)
	_r(g, "h", 11, 19)
	_r(g, "h", 20, 19)
	_r(g, "^", 27, 19, 2)
	_r(g, "h", 33, 19)
	_r(g, "E", 37, 19)
	return {"name": "Easy Peasy", "sub": "What could go wrong?", "grid": g,
		"start": Vector2i(3, 19), "texts": [[150.0, 560.0, "Totally safe. Go ahead >>"]]}


func _lvl_2() -> Dictionary:
	var g := _blank()
	_r(g, "#", 0, 20, 10, 2)
	_r(g, "#", 22, 20, 18, 2)
	_r(g, "#", 10, 20, 12, 1)
	for x in [12, 15, 16, 18]:
		g[20][x] = "f"
	_r(g, "^", 10, 21, 12)
	_r(g, "h", 30, 19)
	_r(g, "E", 37, 19)
	return {"name": "Solid Ground", "sub": "Bridges are sturdy. Usually.", "grid": g,
		"start": Vector2i(2, 19), "texts": [[300.0, 590.0, "Looks sturdy to me."]]}


func _lvl_3() -> Dictionary:
	var g := _blank()
	_r(g, "#", 0, 20, 40, 2)
	_r(g, "#", 7, 14, 25, 1)
	for x in [10, 14, 19, 25, 29]:
		g[15][x] = "d"
	_r(g, "^", 22, 19, 2)
	_r(g, "E", 37, 19)
	return {"name": "Look Up", "sub": "No, higher.", "grid": g,
		"start": Vector2i(2, 19), "texts": [[100.0, 560.0, "Don't look up."]]}


func _lvl_4() -> Dictionary:
	var g := _blank()
	_r(g, "#", 0, 20, 12, 2)
	_r(g, "#", 16, 20, 24, 2)
	_r(g, "^", 12, 21, 4)
	_r(g, "D", 23, 19)
	_r(g, "h", 27, 19)
	_r(g, "h", 30, 19)
	_r(g, "#", 33, 18, 1, 2)
	return {"name": "Runaway", "sub": "The exit is shy.", "grid": g,
		"start": Vector2i(2, 19), "texts": [[100.0, 560.0, "Just grab the door."]]}


func _lvl_5() -> Dictionary:
	var g := _blank()
	_r(g, "#", 0, 20, 4, 2)
	_r(g, "#", 35, 20, 5, 2)
	_r(g, "^", 4, 21, 31)
	_r(g, "#", 5, 17, 2)
	_r(g, "i", 9, 15, 3)
	_r(g, "i", 14, 13, 3)
	_r(g, "i", 19, 11, 3)
	_r(g, "i", 24, 13, 3)
	_r(g, "i", 29, 15, 3)
	_r(g, "E", 37, 19)
	return {"name": "Leap of Faith", "sub": "Not everything is visible.", "grid": g,
		"start": Vector2i(2, 19), "texts": [[100.0, 450.0, "Have a little faith."]]}


func _lvl_6() -> Dictionary:
	var g := _blank()
	_r(g, "#", 0, 20, 40, 2)
	_r(g, "#", 5, 17, 3)
	_r(g, "X", 6, 16)
	_r(g, "#", 17, 19)
	_r(g, "#", 31, 19)
	_r(g, "o", 24, 19)
	_r(g, "h", 34, 19)
	_r(g, "E", 37, 19)
	return {"name": "Two Doors", "sub": "Pick one.", "grid": g,
		"start": Vector2i(2, 19), "texts": [[260.0, 450.0, "<< The exit is right there!"]]}


func _lvl_7() -> Dictionary:
	var g := _blank()
	_r(g, "#", 0, 20, 9, 2)
	_r(g, "=", 6, 19)
	_r(g, "^", 9, 21, 30)
	_r(g, "#", 11, 13, 4)
	_r(g, "#", 18, 13, 4)
	_r(g, "#", 25, 13, 4)
	_r(g, "#", 32, 13, 6)
	_r(g, "#", 22, 8, 9)
	_r(g, "v", 22, 9, 9)
	_r(g, "E", 35, 12)
	return {"name": "Boing", "sub": "Mind your head.", "grid": g,
		"start": Vector2i(2, 19), "texts": [[700.0, 190.0, "Tap, don't hold."]]}


func _lvl_8() -> Dictionary:
	var g := _blank()
	_r(g, "#", 0, 20, 10, 2)
	_r(g, "F", 10, 20, 12)
	_r(g, "^", 10, 21, 12)
	_r(g, "#", 22, 20, 18, 2)
	_r(g, "#", 12, 17, 2)
	_r(g, "#", 16, 17, 2)
	_r(g, "#", 24, 14, 10)
	for x in [26, 29, 32]:
		g[15][x] = "d"
	_r(g, "h", 33, 19)
	_r(g, "D", 35, 19)
	_r(g, "h", 37, 19)
	return {"name": "The Finale", "sub": "Everything, all at once.", "grid": g,
		"start": Vector2i(2, 19), "texts": [[100.0, 560.0, "Last one. Promise."]]}


# ----------------------------------------------------------------------------
# Level loading
# ----------------------------------------------------------------------------
func _load_level(i: int, keep_reveal: bool = false) -> void:
	level = _make_level(i)
	if not keep_reveal:
		revealed.clear()
		banner_t = 2.6
		level_time = 0.0
	grid = level["grid"]
	for y in ROWS:
		grid[y][0] = "#"
		grid[y][COLS - 1] = "#"
	for x in COLS:
		grid[0][x] = "#"
	start_cell = level["start"]
	fakes.clear()
	ents.clear()
	spring_anim.clear()
	for y in ROWS:
		for x in COLS:
			var c: String = grid[y][x]
			var cell := Vector2i(x, y)
			match c:
				"f", "F":
					fakes[cell] = {"kind": c, "t": -1.0}
				"h":
					ents.append({"type": "h", "cell": cell, "p": 0.0, "state": 0})
					grid[y][x] = "."
				"d":
					ents.append({"type": "d", "pos": Vector2(x * TS, y * TS), "vy": 0.0, "state": 0, "t": 0.5})
					grid[y][x] = "."
				"o":
					ents.append({"type": "saw", "pos": Vector2(x * TS + 16, y * TS + 16), "dir": 1, "rot": 0.0})
					grid[y][x] = "."
				"D":
					ents.append({"type": "door", "pos": Vector2(x * TS, y * TS), "fleeing": false, "done": false, "dir": 1})
					grid[y][x] = "."
	pos = Vector2(start_cell.x * TS + TS / 2.0, (start_cell.y + 1) * TS)
	vel = Vector2.ZERO


func _begin_play() -> void:
	state = State.PLAY
	fade_in = 1.0
	jump_buf = 0.0
	coyote = 0.0
	on_ground = false
	jumping = false
	squash = Vector2.ONE
	face = 1


func _next_level() -> void:
	level_idx += 1
	if level_idx >= LEVEL_COUNT:
		state = State.END
		state_t = 0.0
		_play("win")
	else:
		_load_level(level_idx)
		_begin_play()


# ----------------------------------------------------------------------------
# Input
# ----------------------------------------------------------------------------
func _input(event: InputEvent) -> void:
	var ke := event as InputEventKey
	if ke == null or not ke.pressed or ke.echo:
		return
	var k: int = ke.keycode
	if k == KEY_SPACE or k == KEY_UP or k == KEY_W or k == KEY_Z:
		jump_buf = 0.12
	match state:
		State.TITLE, State.END:
			if k == KEY_SPACE or k == KEY_ENTER:
				deaths = 0
				total_time = 0.0
				level_idx = 0
				_load_level(0)
				_begin_play()
		State.PLAY, State.DEAD:
			if k == KEY_R:
				_load_level(level_idx, true)
				_begin_play()
			elif k == KEY_N:
				_next_level()
			elif k == KEY_ESCAPE:
				state = State.TITLE


# ----------------------------------------------------------------------------
# Main loop
# ----------------------------------------------------------------------------
func _process(delta: float) -> void:
	var dt := minf(delta, 1.0 / 30.0)
	clock += dt
	_update_embers(dt)
	_update_particles(dt)
	shake = maxf(0.0, shake - dt * 30.0)
	flash = maxf(0.0, flash - dt * 1.5)
	banner_t = maxf(0.0, banner_t - dt)
	fade_in = maxf(0.0, fade_in - dt * 2.5)
	for key in spring_anim.keys():
		spring_anim[key] = maxf(0.0, float(spring_anim[key]) - dt)
	match state:
		State.PLAY:
			level_time += dt
			total_time += dt
			_update_player(dt)
			_update_world(dt)
			if state == State.PLAY:
				_check_hazards()
		State.DEAD:
			state_t += dt
			_update_world(dt)
			if state_t > 0.85:
				_load_level(level_idx, true)
				_begin_play()
		State.WON:
			state_t += dt
			if state_t >= 0.9:
				_next_level()
	queue_redraw()


func _is_solid(cx: int, cy: int) -> bool:
	if cx < 0 or cx >= COLS or cy < 0:
		return true
	if cy >= ROWS:
		return false
	var c: String = grid[cy][cx]
	return c == "#" or c == "f" or c == "F" or c == "i"


func _touch_solid(cx: int, cy: int) -> void:
	if cx < 0 or cx >= COLS or cy < 0 or cy >= ROWS:
		return
	if grid[cy][cx] == "i":
		var k := Vector2i(cx, cy)
		if not revealed.has(k):
			revealed[k] = true
			_play("reveal")
			_burst(Vector2(cx * TS + 16, cy * TS + 16), 10, [Color(0.8, 0.5, 1.0)], 120.0, 0.0, 0.5, 3.0)


func _update_player(dt: float) -> void:
	var dir := 0.0
	if Input.is_key_pressed(KEY_LEFT) or Input.is_key_pressed(KEY_A):
		dir -= 1.0
	if Input.is_key_pressed(KEY_RIGHT) or Input.is_key_pressed(KEY_D):
		dir += 1.0
	var held := Input.is_key_pressed(KEY_SPACE) or Input.is_key_pressed(KEY_UP) \
		or Input.is_key_pressed(KEY_W) or Input.is_key_pressed(KEY_Z)
	if dir != 0.0:
		face = 1 if dir > 0.0 else -1
	var acc := ACC_G if on_ground else ACC_A
	if dir == 0.0:
		acc = FRIC_G if on_ground else FRIC_A
	vel.x = move_toward(vel.x, dir * RUN, acc * dt)

	jump_buf -= dt
	coyote -= dt
	if on_ground:
		coyote = 0.1
	if jump_buf > 0.0 and coyote > 0.0:
		vel.y = JUMP_V
		jump_buf = 0.0
		coyote = 0.0
		jumping = true
		on_ground = false
		squash = Vector2(0.7, 1.3)
		_play("jump")
		_burst(pos, 5, [Color(0.8, 0.7, 0.9, 0.8)], 70.0, 100.0, 0.3, 3.0)
	if jumping and not held and vel.y < JUMP_CUT:
		vel.y = JUMP_CUT
		jumping = false
	if vel.y >= 0.0:
		jumping = false
	vel.y = minf(vel.y + GRAV * dt, MAX_FALL)

	var was_ground := on_ground
	var impact := vel.y
	pos.x += vel.x * dt
	_resolve_x()
	pos.y += vel.y * dt
	on_ground = false
	_resolve_y()
	if on_ground and not was_ground and impact > 250.0:
		squash = Vector2(1.3, 0.7)
		_play("land")
		_burst(pos, 6, [Color(0.8, 0.7, 0.9, 0.8)], 80.0, 100.0, 0.3, 3.0)

	squash = squash.lerp(Vector2.ONE, minf(1.0, dt * 14.0))
	if on_ground:
		anim_t += dt * absf(vel.x) / RUN
	if pos.y > H + 40.0:
		_die("")


func _resolve_x() -> void:
	var l := int(floor((pos.x - PW / 2.0) / TS))
	var r := int(floor((pos.x + PW / 2.0 - 0.01) / TS))
	var t := int(floor((pos.y - PH) / TS))
	var b := int(floor((pos.y - 0.01) / TS))
	for cy in range(t, b + 1):
		for cx in range(l, r + 1):
			if _is_solid(cx, cy):
				_touch_solid(cx, cy)
				if cx * TS + TS / 2.0 > pos.x:
					pos.x = cx * TS - PW / 2.0
				else:
					pos.x = (cx + 1) * TS + PW / 2.0
				vel.x = 0.0
				return


func _resolve_y() -> void:
	var l := int(floor((pos.x - PW / 2.0 + 0.01) / TS))
	var r := int(floor((pos.x + PW / 2.0 - 0.01) / TS))
	var t := int(floor((pos.y - PH) / TS))
	var b := int(floor((pos.y - 0.01) / TS))
	for cy in range(t, b + 1):
		for cx in range(l, r + 1):
			if _is_solid(cx, cy):
				_touch_solid(cx, cy)
				if cy * TS + TS / 2.0 > pos.y - PH / 2.0:
					pos.y = cy * TS
					on_ground = true
				else:
					pos.y = (cy + 1) * TS + PH
				vel.y = 0.0
				return


func _update_world(dt: float) -> void:
	var playing := state == State.PLAY
	# Fake floors
	var gone: Array = []
	for cell in fakes.keys():
		var f: Dictionary = fakes[cell]
		var kind: String = f["kind"]
		var t: float = f["t"]
		var cc := Vector2(cell.x * TS + TS / 2.0, cell.y * TS + TS / 2.0)
		if t < 0.0 and playing:
			if kind == "f":
				if on_ground and absf(float(cell.y * TS) - pos.y) < 1.0 \
						and absf(cc.x - pos.x) < TS / 2.0 + PW / 2.0 - 1.0:
					t = 0.05
			else:
				if absf(cc.x - pos.x) < 96.0 and absf(cc.y - pos.y) < 140.0:
					t = 0.0
		elif t >= 0.0:
			t -= dt
			if t <= 0.0:
				gone.append(cell)
		f["t"] = t
	for cell in gone:
		grid[cell.y][cell.x] = "."
		fakes.erase(cell)
		_burst(Vector2(cell.x * TS + 16, cell.y * TS + 16), 8,
			[Color(0.17, 0.12, 0.27), Color(0.6, 0.25, 0.75)], 120.0, 1200.0, 0.8, 8.0)
	if gone.size() > 0:
		_play("vanish")

	# Entities
	for idx in ents.size():
		var e: Dictionary = ents[idx]
		var typ: String = e["type"]
		if typ == "h":
			var st: int = e["state"]
			var cell: Vector2i = e["cell"]
			if st == 0:
				var base := Vector2(cell.x * TS + 16.0, cell.y * TS + 32.0)
				if playing and absf(pos.x - base.x) < 60.0 and absf(pos.y - base.y) < 100.0:
					e["state"] = 1
					_play("pop")
					shake = maxf(shake, 3.0)
			elif st == 1:
				var prog: float = minf(1.0, float(e["p"]) + dt / 0.06)
				e["p"] = prog
				if prog >= 1.0:
					e["state"] = 2
		elif typ == "d":
			var st: int = e["state"]
			var dp: Vector2 = e["pos"]
			if st == 0:
				if playing and absf(pos.x - (dp.x + 16.0)) < 36.0 and pos.y > dp.y + 20.0:
					e["state"] = 1
					_play("pop")
			elif st == 1:
				var vy: float = minf(float(e["vy"]) + 5000.0 * dt, 1400.0)
				dp.y += vy * dt
				e["vy"] = vy
				var cxx := int(floor((dp.x + 16.0) / TS))
				var cyy := int(floor((dp.y + 32.0) / TS))
				if _is_solid(cxx, cyy):
					dp.y = cyy * TS - 32.0
					e["state"] = 2
					shake = maxf(shake, 5.0)
					_play("thud")
					_burst(Vector2(dp.x + 16, dp.y + 32), 8, [Color(0.8, 0.7, 0.9, 0.8)], 110.0, 200.0, 0.4, 3.0)
				elif dp.y > H + 100.0:
					e["state"] = 3
				e["pos"] = dp
			elif st == 2:
				e["t"] = float(e["t"]) - dt
				if float(e["t"]) <= 0.0:
					e["state"] = 3
		elif typ == "saw":
			var sp: Vector2 = e["pos"]
			var sd: int = e["dir"]
			sp.x += sd * 90.0 * dt
			if _is_solid(int(floor((sp.x + sd * 14.0) / TS)), int(floor(sp.y / TS))):
				e["dir"] = -sd
			e["pos"] = sp
			e["rot"] = float(e["rot"]) + dt * 14.0 * sd
		elif typ == "door":
			var dp: Vector2 = e["pos"]
			var center := dp + Vector2(16, 16)
			if not bool(e["done"]):
				if not bool(e["fleeing"]):
					if playing and absf(pos.x - center.x) < 130.0 and absf((pos.y - 14.0) - center.y) < 70.0:
						e["fleeing"] = true
						e["dir"] = 1 if center.x >= pos.x else -1
						_play("pop")
				else:
					var dd: int = e["dir"]
					dp.x += dd * 300.0 * dt
					var edge_x: float = dp.x + (float(TS) if dd > 0 else 0.0) + float(dd)
					var ecx := int(floor(edge_x / TS))
					if _is_solid(ecx, int(floor(center.y / TS))):
						if dd > 0:
							dp.x = ecx * TS - TS
						else:
							dp.x = (ecx + 1) * TS
						e["fleeing"] = false
						e["done"] = true
						shake = maxf(shake, 3.0)
					e["pos"] = dp


func _circle_hits(c: Vector2, rad: float, rect: Rect2) -> bool:
	var nx := clampf(c.x, rect.position.x, rect.end.x)
	var ny := clampf(c.y, rect.position.y, rect.end.y)
	return Vector2(nx, ny).distance_to(c) < rad


func _check_hazards() -> void:
	var pr := Rect2(pos.x - PW / 2.0 + 3.0, pos.y - PH + 3.0, PW - 6.0, PH - 6.0)
	var l := clampi(int(floor(pr.position.x / TS)), 0, COLS - 1)
	var r := clampi(int(floor(pr.end.x / TS)), 0, COLS - 1)
	var t := clampi(int(floor(pr.position.y / TS)), 0, ROWS - 1)
	var b := clampi(int(floor(pr.end.y / TS)), 0, ROWS - 1)
	for cy in range(t, b + 1):
		for cx in range(l, r + 1):
			var c: String = grid[cy][cx]
			var cp := Vector2(cx * TS, cy * TS)
			match c:
				"^":
					if pr.intersects(Rect2(cp + Vector2(5, 14), Vector2(22, 18))):
						_die("")
						return
				"v":
					if pr.intersects(Rect2(cp + Vector2(5, 0), Vector2(22, 18))):
						_die("")
						return
				"X":
					if pr.intersects(Rect2(cp + Vector2(4, 2), Vector2(24, 30))):
						_die("That door was a lie.")
						return
				"E":
					if pr.intersects(Rect2(cp + Vector2(6, 2), Vector2(20, 30))):
						_win(cp + Vector2(16, 16))
						return
				"=":
					if pr.intersects(Rect2(cp + Vector2(2, 18), Vector2(28, 14))) and vel.y >= -50.0:
						vel.y = SPRING_V
						jumping = false
						on_ground = false
						coyote = 0.0
						squash = Vector2(0.7, 1.35)
						spring_anim[Vector2i(cx, cy)] = 0.3
						_play("boing")
	for idx in ents.size():
		var e: Dictionary = ents[idx]
		var typ: String = e["type"]
		if typ == "h":
			var prog: float = e["p"]
			if int(e["state"]) >= 1 and prog > 0.3:
				var cell: Vector2i = e["cell"]
				var hr := Rect2(cell.x * TS + 5.0, cell.y * TS + 32.0 - 18.0 * prog, 22.0, 18.0 * prog)
				if pr.intersects(hr):
					_die("")
					return
		elif typ == "d":
			var st: int = e["state"]
			var dp: Vector2 = e["pos"]
			if st == 0 and pr.intersects(Rect2(dp.x + 5.0, dp.y, 22.0, 18.0)):
				_die("")
				return
			if st == 1 and pr.intersects(Rect2(dp.x + 6.0, dp.y + 2.0, 20.0, 28.0)):
				_die("")
				return
		elif typ == "saw":
			if _circle_hits(e["pos"], 12.0, pr):
				_die("")
				return
		elif typ == "door":
			var dp: Vector2 = e["pos"]
			if pr.intersects(Rect2(dp.x + 4.0, dp.y + 2.0, 24.0, 30.0)):
				_win(dp + Vector2(16, 16))
				return


func _die(msg: String) -> void:
	if state != State.PLAY:
		return
	state = State.DEAD
	state_t = 0.0
	deaths += 1
	shake = 14.0
	flash = 0.35
	taunt = msg if msg != "" else taunts[rng.randi() % taunts.size()]
	_burst(pos + Vector2(0, -14), 46,
		[Color(0.93, 0.18, 0.24), Color(1.0, 0.86, 0.5), Color(0.55, 0.07, 0.15)], 320.0, 900.0, 0.9, 5.0)
	_play("die")


func _win(at: Vector2) -> void:
	if state != State.PLAY:
		return
	state = State.WON
	state_t = 0.0
	_play("win")
	_burst(at, 60, [Color(1, 0.85, 0.3), Color(1, 0.4, 0.5), Color(0.6, 0.9, 1.0), Color.WHITE], 380.0, 700.0, 1.1, 5.0)


# ----------------------------------------------------------------------------
# Particles
# ----------------------------------------------------------------------------
func _burst(p: Vector2, n: int, cols: Array, spd: float, grav: float, life: float, size: float) -> void:
	for i in n:
		var a := rng.randf() * TAU
		var s := rng.randf_range(0.3, 1.0) * spd
		parts.append({
			"p": p, "v": Vector2(cos(a), sin(a)) * s,
			"l": life * rng.randf_range(0.6, 1.0), "m": life,
			"c": cols[rng.randi() % cols.size()],
			"s": size * rng.randf_range(0.6, 1.2), "g": grav,
		})


func _update_particles(dt: float) -> void:
	for i in range(parts.size() - 1, -1, -1):
		var pt: Dictionary = parts[i]
		var l: float = float(pt["l"]) - dt
		if l <= 0.0:
			parts.remove_at(i)
			continue
		pt["l"] = l
		var v: Vector2 = pt["v"]
		v.y += float(pt["g"]) * dt
		v.x *= (1.0 - 1.2 * dt)
		pt["v"] = v
		var pp: Vector2 = pt["p"]
		pt["p"] = pp + v * dt


func _update_embers(dt: float) -> void:
	for e in embers:
		var p: Vector2 = e["p"]
		p.y -= float(e["s"]) * dt
		p.x += sin(clock + float(e["ph"])) * 12.0 * dt
		if p.y < -10.0:
			p.y = H + 10.0
			p.x = rng.randf_range(0.0, W)
		e["p"] = p


# ----------------------------------------------------------------------------
# Drawing
# ----------------------------------------------------------------------------
func _reset_tf() -> void:
	draw_set_transform(cam_off, 0.0, Vector2.ONE)


func _text(s: String, p: Vector2, size: int, col: Color,
		align: HorizontalAlignment = HORIZONTAL_ALIGNMENT_LEFT, width: float = -1.0) -> void:
	draw_string(font, p + Vector2(2, 2), s, align, width, size, Color(0, 0, 0, col.a * 0.6))
	draw_string(font, p, s, align, width, size, col)


func _fmt_time(t: float) -> String:
	return "%d:%02d" % [floori(t / 60.0), int(t) % 60]


func _draw() -> void:
	cam_off = Vector2.ZERO
	if shake > 0.0:
		cam_off = Vector2(rng.randf_range(-1.0, 1.0), rng.randf_range(-1.0, 1.0)) * shake
	_reset_tf()
	_draw_bg()
	match state:
		State.TITLE:
			_draw_title()
		State.END:
			_draw_end()
		_:
			_draw_game()
	draw_set_transform(Vector2.ZERO, 0.0, Vector2.ONE)
	if flash > 0.0:
		draw_rect(Rect2(0, 0, W, H), Color(1, 0.9, 0.9, flash))
	var fa := 0.0
	if state == State.WON:
		fa = clampf(state_t / 0.8, 0.0, 1.0)
	elif fade_in > 0.0:
		fa = fade_in
	if fa > 0.0:
		draw_rect(Rect2(0, 0, W, H), Color(0, 0, 0, fa))


func _draw_bg() -> void:
	var top := Color(0.09, 0.04, 0.16)
	var bot := Color(0.24, 0.05, 0.13)
	draw_polygon(
		PackedVector2Array([Vector2(-20, -20), Vector2(W + 20, -20), Vector2(W + 20, H + 20), Vector2(-20, H + 20)]),
		PackedColorArray([top, top, bot, bot]))
	for i in 12:
		var hh := 120.0 + float((i * 53) % 200)
		draw_rect(Rect2(i * 110.0 - 10.0, H - hh, 70.0, hh), Color(0.05, 0.02, 0.1, 0.55))
		draw_rect(Rect2(i * 110.0 + 10.0, H - hh - 30.0, 30.0, 30.0), Color(0.05, 0.02, 0.1, 0.55))
	for e in embers:
		var p: Vector2 = e["p"]
		var a := 0.25 + 0.2 * sin(clock * 2.0 + float(e["ph"]))
		draw_circle(p, float(e["r"]), Color(1.0, 0.5, 0.25, a))


func _draw_game() -> void:
	# hidden spikes first, so the ground covers their base
	for idx in ents.size():
		var e: Dictionary = ents[idx]
		if str(e["type"]) == "h" and int(e["state"]) >= 1:
			var cell: Vector2i = e["cell"]
			var prog: float = e["p"]
			_draw_spike(Vector2(cell.x * TS, cell.y * TS + (1.0 - prog) * 22.0), 0, 1.0)
	_draw_tiles()
	_draw_ents()
	var texts: Array = level["texts"]
	for tx in texts:
		_text(str(tx[2]), Vector2(float(tx[0]), float(tx[1])), 18, Color(1, 1, 1, 0.5))
	if state == State.PLAY:
		_draw_devil(pos, squash, face, anim_t * 18.0, on_ground and absf(vel.x) > 30.0)
	_reset_tf()
	for pt in parts:
		var c: Color = pt["c"]
		c.a *= clampf(float(pt["l"]) / float(pt["m"]), 0.0, 1.0)
		var s: float = pt["s"]
		var p: Vector2 = pt["p"]
		draw_rect(Rect2(p - Vector2(s / 2.0, s / 2.0), Vector2(s, s)), c)
	draw_set_transform(Vector2.ZERO, 0.0, Vector2.ONE)
	_draw_hud()


func _solid_vis(x: int, y: int) -> bool:
	if x < 0 or x >= COLS or y < 0:
		return true
	if y >= ROWS:
		return false
	var c: String = grid[y][x]
	if c == "#" or c == "f" or c == "F":
		return true
	if c == "i":
		return revealed.has(Vector2i(x, y))
	return false


func _draw_tiles() -> void:
	for y in ROWS:
		for x in COLS:
			var c: String = grid[y][x]
			if c == ".":
				continue
			var p := Vector2(x * TS, y * TS)
			match c:
				"#", "f", "F":
					var jit := Vector2.ZERO
					if c != "#":
						var fk: Dictionary = fakes.get(Vector2i(x, y), {})
						if not fk.is_empty() and float(fk["t"]) >= 0.0:
							jit = Vector2(rng.randf_range(-1.5, 1.5), rng.randf_range(-1.5, 1.5))
					_draw_block(p + jit, x, y, false)
				"i":
					if revealed.has(Vector2i(x, y)):
						_draw_block(p, x, y, true)
				"^":
					_draw_spike(p, 0, 1.0)
				"v":
					_draw_spike(p, 1, 1.0)
				"E", "X":
					_draw_door(p)
				"=":
					_draw_spring(p, Vector2i(x, y))


func _draw_block(p: Vector2, x: int, y: int, ghost: bool) -> void:
	var base := Color(0.17, 0.12, 0.27)
	if ghost:
		base = Color(0.32, 0.2, 0.5)
	draw_rect(Rect2(p, Vector2(TS, TS)), base)
	var dk := base.darkened(0.35)
	draw_line(p + Vector2(0, 15.5), p + Vector2(TS, 15.5), dk, 1.0)
	var vx := 8.0 if (y % 2 == 0) else 24.0
	draw_line(p + Vector2(vx, 0), p + Vector2(vx, 15.5), dk, 1.0)
	draw_line(p + Vector2(TS - vx, 15.5), p + Vector2(TS - vx, TS), dk, 1.0)
	if not _solid_vis(x, y - 1):
		draw_rect(Rect2(p, Vector2(TS, 4)), Color(0.78, 0.3, 0.88))
		draw_rect(Rect2(p + Vector2(0, 4), Vector2(TS, 2)), Color(0.45, 0.18, 0.6))
	if not _solid_vis(x, y + 1):
		draw_rect(Rect2(p + Vector2(0, TS - 3), Vector2(TS, 3)), Color(0.08, 0.05, 0.14))


func _draw_spike(p: Vector2, dir: int, alpha: float) -> void:
	var col := Color(0.92, 0.92, 1.0, alpha)
	var edge := Color(0.9, 0.15, 0.25, alpha)
	for k in 2:
		var bx := p.x + k * 16.0
		var tri: PackedVector2Array
		if dir == 0:
			tri = PackedVector2Array([Vector2(bx + 1, p.y + 32), Vector2(bx + 15, p.y + 32), Vector2(bx + 8, p.y + 12)])
		else:
			tri = PackedVector2Array([Vector2(bx + 1, p.y), Vector2(bx + 15, p.y), Vector2(bx + 8, p.y + 20)])
		draw_colored_polygon(tri, col)
		draw_polyline(PackedVector2Array([tri[0], tri[2], tri[1]]), edge, 1.5)


func _draw_door(p: Vector2) -> void:
	var pulse := 0.5 + 0.5 * sin(clock * 3.0)
	draw_circle(p + Vector2(16, 18), 22.0 + pulse * 3.0, Color(1.0, 0.8, 0.3, 0.1))
	draw_rect(Rect2(p + Vector2(3, 0), Vector2(26, 32)), Color(0.42, 0.25, 0.1))
	draw_rect(Rect2(p + Vector2(6, 3), Vector2(20, 29)), Color(1.0, 0.85, 0.45).lerp(Color(1, 1, 0.8), pulse * 0.4))
	draw_rect(Rect2(p + Vector2(21, 17), Vector2(3, 3)), Color(0.42, 0.25, 0.1))


func _draw_spring(p: Vector2, cell: Vector2i) -> void:
	var k: float = spring_anim.get(cell, 0.0)
	var hh := 12.0 + 10.0 * (k / 0.3)
	var top := p.y + 30.0 - hh
	draw_rect(Rect2(p.x + 4, p.y + 29, 24, 3), Color(0.6, 0.6, 0.7))
	var pts := PackedVector2Array()
	for i in 7:
		var yy := p.y + 29.0 - hh * float(i) / 6.0
		var xx := p.x + (9.0 if i % 2 == 0 else 23.0)
		pts.append(Vector2(xx, yy))
	draw_polyline(pts, Color(0.85, 0.85, 0.95), 2.5)
	draw_rect(Rect2(p.x + 3, top - 4, 26, 4), Color(0.95, 0.3, 0.35))


func _draw_saw(c: Vector2, rot: float) -> void:
	var n := 16
	var pts := PackedVector2Array()
	for i in n * 2:
		var a := rot + float(i) * PI / float(n)
		var rr := 15.0 if i % 2 == 0 else 10.0
		pts.append(c + Vector2(cos(a), sin(a)) * rr)
	draw_circle(c, 20.0, Color(1.0, 0.2, 0.3, 0.12))
	draw_colored_polygon(pts, Color(0.8, 0.82, 0.9))
	draw_circle(c, 5.0, Color(0.3, 0.1, 0.2))
	draw_circle(c, 2.0, Color(0.9, 0.2, 0.3))


func _draw_ents() -> void:
	for idx in ents.size():
		var e: Dictionary = ents[idx]
		match str(e["type"]):
			"d":
				var st: int = e["state"]
				var dp: Vector2 = e["pos"]
				if st == 0:
					_draw_spike(dp, 1, 1.0)
				elif st == 1:
					draw_rect(Rect2(dp.x + 12, dp.y - 40, 8, 40), Color(1, 1, 1, 0.12))
					_draw_spike(dp, 1, 1.0)
				elif st == 2:
					_draw_spike(dp, 1, clampf(float(e["t"]) / 0.4, 0.0, 1.0))
			"saw":
				_draw_saw(e["pos"], float(e["rot"]))
			"door":
				_draw_door(e["pos"])


func _draw_devil(at: Vector2, sc: Vector2, fc: int, phase: float, moving: bool) -> void:
	draw_set_transform(at + cam_off, 0.0, sc)
	var red := Color(0.93, 0.18, 0.24)
	var dark := Color(0.55, 0.07, 0.15)
	var f := float(fc)
	var lift := 0.0
	var lift2 := 0.0
	if moving:
		lift = maxf(0.0, sin(phase)) * 3.0
		lift2 = maxf(0.0, -sin(phase)) * 3.0
	draw_line(Vector2(-f * 9.0, -8.0), Vector2(-f * 16.0, -14.0), dark, 2.5)
	draw_circle(Vector2(-f * 16.5, -14.5), 2.5, dark)
	draw_rect(Rect2(-9, -4 - lift, 7, 4), dark)
	draw_rect(Rect2(2, -4 - lift2, 7, 4), dark)
	draw_rect(Rect2(-10, -22, 20, 18), red)
	draw_rect(Rect2(-8, -26, 16, 22), red)
	draw_rect(Rect2(-10, -8, 20, 4), dark)
	var horn := Color(1.0, 0.86, 0.5)
	draw_colored_polygon(PackedVector2Array([Vector2(-8, -24), Vector2(-3, -26), Vector2(-10, -35)]), horn)
	draw_colored_polygon(PackedVector2Array([Vector2(8, -24), Vector2(3, -26), Vector2(10, -35)]), horn)
	draw_circle(Vector2(-4.0 + f * 1.5, -17), 3.6, Color.WHITE)
	draw_circle(Vector2(4.0 + f * 1.5, -17), 3.6, Color.WHITE)
	draw_circle(Vector2(-4.0 + f * 2.7, -16.6), 1.8, Color.BLACK)
	draw_circle(Vector2(4.0 + f * 2.7, -16.6), 1.8, Color.BLACK)
	draw_line(Vector2(-8, -23), Vector2(-1, -20.5), Color(0.2, 0.0, 0.05), 1.6)
	draw_line(Vector2(8, -23), Vector2(1, -20.5), Color(0.2, 0.0, 0.05), 1.6)
	_reset_tf()


func _draw_hud() -> void:
	draw_rect(Rect2(0, 0, W, 26), Color(0, 0, 0, 0.55))
	_text("LEVEL %d/%d  -  %s" % [level_idx + 1, LEVEL_COUNT, str(level["name"])],
		Vector2(14, 19), 16, Color(1, 0.8, 0.85))
	_text(_fmt_time(total_time), Vector2(0, 19), 16, Color(0.9, 0.9, 1.0), HORIZONTAL_ALIGNMENT_CENTER, W)
	_text("DEATHS: %d" % deaths, Vector2(0, 19), 16, Color(1, 0.45, 0.5), HORIZONTAL_ALIGNMENT_RIGHT, W - 14.0)
	if banner_t > 0.0 and state == State.PLAY:
		var a := minf(clampf(banner_t / 0.6, 0.0, 1.0), clampf((2.6 - banner_t) / 0.3, 0.0, 1.0))
		_text("LEVEL %d" % (level_idx + 1), Vector2(0, 120), 22, Color(1, 0.6, 0.6, a), HORIZONTAL_ALIGNMENT_CENTER, W)
		_text(str(level["name"]), Vector2(0, 170), 52, Color(1, 1, 1, a), HORIZONTAL_ALIGNMENT_CENTER, W)
		_text(str(level["sub"]), Vector2(0, 205), 22, Color(0.9, 0.8, 1, a), HORIZONTAL_ALIGNMENT_CENTER, W)
	if level_idx == 0 and level_time < 8.0 and state == State.PLAY:
		_text("Arrows / WASD: move     SPACE: jump     R: restart", Vector2(0, 500), 18,
			Color(1, 1, 1, 0.6), HORIZONTAL_ALIGNMENT_CENTER, W)
	if state == State.DEAD:
		var a2 := clampf(state_t * 6.0, 0.0, 1.0)
		_text(taunt, Vector2(0, H / 2.0 - 40.0), 40, Color(1, 0.85, 0.85, a2), HORIZONTAL_ALIGNMENT_CENTER, W)


func _draw_title() -> void:
	var wob := sin(clock * 2.0) * 6.0
	_text("DEVILISH", Vector2(0, 220.0 + wob), 110, Color(0.95, 0.2, 0.25), HORIZONTAL_ALIGNMENT_CENTER, W)
	_text("every level is a lie", Vector2(0, 275), 26, Color(0.9, 0.8, 1.0), HORIZONTAL_ALIGNMENT_CENTER, W)
	_draw_devil(Vector2(W / 2.0, 430.0 + absf(sin(clock * 3.0)) * -10.0), Vector2(3, 3), 1, clock * 8.0, false)
	if fmod(clock, 1.2) < 0.8:
		_text("Press SPACE to start", Vector2(0, 560), 30, Color(1, 1, 1), HORIZONTAL_ALIGNMENT_CENTER, W)
	_text("Arrows / WASD: move     SPACE: jump     R: restart", Vector2(0, 620), 18,
		Color(1, 1, 1, 0.6), HORIZONTAL_ALIGNMENT_CENTER, W)


func _draw_end() -> void:
	_text("YOU WON!?", Vector2(0, 220), 96, Color(1.0, 0.85, 0.3), HORIZONTAL_ALIGNMENT_CENTER, W)
	_text("The devil is mildly impressed.", Vector2(0, 275), 26, Color(0.9, 0.8, 1.0), HORIZONTAL_ALIGNMENT_CENTER, W)
	_text("Deaths: %d     Time: %s" % [deaths, _fmt_time(total_time)], Vector2(0, 380), 36,
		Color(1, 1, 1), HORIZONTAL_ALIGNMENT_CENTER, W)
	if fmod(clock, 1.2) < 0.8:
		_text("Press SPACE to play again", Vector2(0, 520), 28, Color(1, 1, 1), HORIZONTAL_ALIGNMENT_CENTER, W)
