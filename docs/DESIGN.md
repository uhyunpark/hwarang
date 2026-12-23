# HWARANG — vertical slice

Quarter-view web action game. Three.js, no engine. Target: feel of Sekiro (deflect / posture / deathblow) inside the
mood of Ghost of Tsushima (wind, tall grass, standoffs, restraint). 5-minute slice, 60 fps on an M1 MacBook at 1080p-ish.

## Premise
660 CE, Hwangsanbeol. The player is a sixteen-year-old hwarang modelled on Gwanchang. Baekje general Gyebaek holds the
field with 5,000 men. In the sources Gyebaek captured Gwanchang, saw his youth, sent him back; Gwanchang charged again.
That is the resurrection mechanic: first defeat by Gyebaek = he spares you; you rise under the vow 임전무퇴 (臨戰無退).

Flow: title -> walk through silvergrass, wind leads the way -> clearing A: one swordsman (learn deflect) ->
clearing B: standoff (hold, release on the strike) then 3 men incl. spearman -> arena: Gyebaek, two lives -> ending card.

## Art direction
- Stylised, matte, slightly painterly low/mid-poly. Strong silhouettes from a high camera; clean colour blocks, no noise textures.
- Palette: silvergrass gold #C9A45C / bleached straw #E6D3A1, pine ink #1F2A26, earth #5B4632, Silla white-ivory #EFE6D2,
  hwarang crimson #A8262B, jade #5E8C7A (gogok beads), gilt bronze #C79A3B. Baekje: indigo-black #222838, lacquer brown, dull iron.
- Light: low warm sun from screen left, long shadows, blue-violet shade. mood 0 = amber haze; mood 1 = crimson dusk, fires, smoke.
- Korean Three Kingdoms period only. NO katana (blades are STRAIGHT single-edged with a RING pommel), no torii, no kimono,
  no kabuto, no topknot samurai hair, no Joseon gat. Baekje iron = lamellar armour + conical iron helmet with neck guard.
- Hwarang: ivory jacket (jeogori-type, left-over-right, hip length, belted) over wide trousers bound at the shin, crimson
  over-vest and sash, gilt belt plates, long tied-back hair, crimson headband with long tails, a light cap ornament with two pheasant
  feathers (artistic licence: feathered caps are attested mainly for Goguryeo), jade gogok bead. Young, slim.
- Blood is a black-crimson ink stroke, not gore.

## Coordinates
Metres, Y up, characters face +Z. Therefore the character's LEFT is +X and RIGHT is -X.
Blender: author facing -Y, export glTF with +Y up. No dots in names (three strips them).

## Skeleton (every character, identical names; rest pose = standing, arms hanging straight down, palms in)
Joint heads in glTF space (x given for _L; _R mirrors to -x):
root(0,0,0) > hips(0,.95,0) > spine(0,1.08,0) > chest(0,1.25,0) > neck(0,1.48,0) > head(0,1.56,0)
chest > upperArm_L(.19,1.42,0) > lowerArm_L(.19,1.14,0) > hand_L(.19,.88,0) [fist centre .19,.80,0]
hips > upperLeg_L(.10,.92,0) > lowerLeg_L(.10,.50,0) > foot_L(.10,.09,0)
hips > skirtF, skirtB, skirtL, skirtR : hinges at waist, hang down to y .45, each at its own side of the hips
head > ribbon1(0,1.62,-.12) > ribbon2 > ribbon3 : hair + headband tails, 0.2 m each, hanging down behind
chest > cape1(0,1.42,-.14) > cape2(0,1.05,-.17) : only weighted on gyebaek
Characters may scale: gyebaek is the same skeleton, broader, armoured, scaled 1.14 by the engine (not in the file).
Weapons are separate GLBs: grip centre at origin, blade along +Y, edge toward +Z. Empties named `blade_base`, `blade_tip`.
The engine parents the weapon to hand_R at the fist centre so that in the rest pose the blade points forward (+Z), edge down.
Scabbard is a separate object `scabbard` inside the character file, weighted/parented to hips on the left side.

## Budget and tools
Budget (whole scene): < 250 draw calls, < 1.2M triangles, one shadow-casting light 2048.
Blender: /Applications/Blender.app/Contents/MacOS/Blender -b --python <script>  (5.2 LTS, background only)
