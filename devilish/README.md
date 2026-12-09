# DEVILISH - a Level Devil style troll platformer (Godot 4.3+)

1. Open Godot 4.3 or newer -> Import -> select project.godot
2. Press F5

Controls: Arrows/WASD move, Space/Up/W/Z jump, R restart level, N skip level, Esc title.

All art and sound are generated in code (main.gd). 8 levels, each a different lie.
Add a level: write a `_lvl_N()` function in main.gd, add it to `_make_level`, bump LEVEL_COUNT.
Tile legend is in the comment above `_make_level`.
