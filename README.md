# Infall Fifty

A deterministic, procedural film: white line segments streaming up past a falling camera until a falling figure is all that is left. 

## Run

    npm install
    npm run dev

Space plays and pauses. Every tunable is in `src/params.ts`; all but `duration` and `fps` are also in the on-screen panel. Change `seed` for a different but repeatable layout of lines and a different fall.

## Export

**Export MP4** in the panel renders 1080p60 in the browser and downloads it. It needs an H.264 encoder,
which Chrome and Edge normally have. For the best quality, or if that fails, render with ffmpeg:

    npm run export -- --out out/film.mp4

This needs `ffmpeg` and `ffprobe` on the path, and Playwright (see below). `--crf` sets quality: 12 by default, higher for a smaller file. Both ways write the title, artist, year and copyright in `src/tags.ts` into the file.

## Check

    npm i --no-save playwright && npx playwright install chromium
    npm run build && npm run check

## The numbers

- **1976:** the figure is made of 1,976 lines.
- **50 years:** from the first line letting go to black takes 18,262 ms, one for each day from 1976 to 2026.
- **2026:** from the last line letting go to black takes 2,026 ms.

These hold for seed 929. `npm run check` measures them, and `strayStart` and `figVmax` tune them.

## How it works

- **Every frame is a pure function of time and seed.** Nothing is simulated from one frame to the next, so any moment can be drawn directly.
- **The figure is there from the first frame**, hidden in the white. It is never faded in: it shows because the lines around it clear away.
- **Every line stays flat to the camera.** It can move, lengthen and turn, but never tilts away.
- **The rise is solved from the real line footprint**, with its round caps and near fade, to follow the coverage curve in `cover`. The white holds for several seconds, then thins at an even pace.
- **Lines accumulate in a half-float buffer**, converted to 8 bits once. Blending in 8 bits rounds on every line, which makes the result depend on line order and can stall edges short of white.
- **Lines are sorted by when they leave the frame**, so ones already gone are not drawn.
- **Outer lines tend to leave first.** Each field line has a random chance, higher toward the edges but never certain, of being pulled up past the camera early. The odds follow a log curve from the corner inward.
- **The shake settles as a line nears the camera**, from full at `zCalm` to none as it passes. `zCalm` is capped so that the figure itself always shakes in full.
- **The figure is a solid 3D skeleton seen flat.** The body slowly rolls and pitches and the limbs reach toward and away from the camera, but it only ever shows as a silhouette of lines. `figDepth` 0 lays it flat in one plane.
- **The flail is slow and weightless**, built from sines. The head moves only slightly, and the resting pose is uneven, with one arm up and one down.
- **The stream slows but never stops.** From 16.4 to 30 s lines peel off the figure, overlapping the last of the field and the start of the dissolve.
- **The reach.** Just after half the core has gone, the raised arm reaches out a little toward the camera, too late. It dissolves with the rest of the body.
- **The dissolve ends in a rush.** From 28 s the remaining lines let go and climb ever faster.
