# HWARANG

Quarter-view action game (Three.js + TypeScript + Vite, assets built by Blender scripts). Read `docs/DESIGN.md` for direction
and coordinates, `src/contracts.ts` for module boundaries.

## Map
- `src/game/` rules, AI, level script. No DOM or renderer access; every random number comes from `rng.ts`, every input from `Input`.
- `src/anim/` poses and springs, `src/world/` terrain/props/light, `src/fx/` grass/particles/post, `src/audio/` synth, `src/ui/` DOM.
- `tools/blender/*.py` regenerate `public/models/*.glb`: `/Applications/Blender.app/Contents/MacOS/Blender -b --python tools/blender/characters.py`
- Tuning numbers live in `src/game/data.ts`.

## Improvement loop
1. Measure: `npm run balance -- 24` (bots at four skill levels, ~2 s, details in `.shots/balance.json`) or
   `npm run shots -- <0-4|title> 1,2,3.5 [skill]` (real renderer, bot-driven, PNGs + draw stats + console errors in `.shots/run-*/`).
2. Change one thing.
3. Measure again with the same seeds, look at the PNGs, keep or revert.
4. `npm run typecheck && npm test` before finishing.

`npm run perf -- 3` measures real frame times (run it alone).

Targets: skill 0.8 clears with 1-3 deaths; 0.97 clears without mashing; 0.35 dies often and is never stuck; `problems` and `stuck` stay 0;
< 250 draw calls, < 1.2M triangles, no console errors.
The bot is a proxy. Its boss time runs shorter than a human's, and it cannot judge feel: check timing changes by hand.

## Play by URL
`?at=1` duel, `2` standoff, `3` Gyebaek, `4` Gyebaek second life. `?bot=0.8` autoplays. `?seed=5` fixes randomness.
Console: `__hwarang.game`, `__hwarang.fps()`.

## Commits
One user prompt = one commit, on top of the previous one. Title and summary in English, Conventional Commits (`feat:`, `fix:`, `docs:` ...).
The body ends with the prompt that caused the commit, verbatim, under `Prompt (YYYY-MM-DD HH:MM KST):`. The repo is public:
replace secrets or personal details in a prompt with `[redacted]`. No empty commits: quote a
prompt that only clarifies or steers, and changes no files itself, in the commit it belongs to, under `Follow-up prompt (...):`.
