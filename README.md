# Fantasy League Jai Alai

A browser jai alai game: singles and doubles, five shots (Saque, Pelotazo, Rebota, Cortada, Costado), league and World Cup teams, and online two-player matches.

- **Play:** open `index.html` (GitHub Pages serves it at the repository address).
- **Views:** the setup screen has a View choice (Standard, Aerial, 90s Throwback, 80s Retro, 50s Vintage); the View button changes view during a match.
- **Hoots vs Peaks:** a third competition inside the game, beside League Play and World Cup Play: Hooters vs Twin Peaks, with their own painted players and the Pro and Amateur modes only. `/?hvp` opens straight on it (the old `/hoots-vs-peaks/` address forwards there).
- **Original look:** the earlier version with the drawn players and first fronton is kept in [`original/`](original/) and is playable at `/original/`.

## Files

| File | What it is |
| --- | --- |
| `index.html` | The whole game: rules, drawing, controls and online play |
| `fronton6.jpg` | The court artwork, with sponsor panels and wall logo |
| `sprites.png` | The player in eight poses; recolored per team in the browser |
| `aerial-view.jpg` | Court artwork for the Aerial view |
| `fronton5.jpg` | The original fronton, used by the 90s Throwback view (the 50s Vintage and 80s Retro views are drawn in code and need no picture) |
| `sprites-back.png` | The player seen from behind, used by the Aerial view |
| `brand.png`, `team-*.png`, `logo-*.png` | Game and club logos |
| `arena.html` | The MLJ Arena 3D walkthrough opened from the game (with a Main Menu button back to it) |
| `mlj-arena.html` | The same arena on its own, with no link back to the game, for sharing |
| `models/`, `tex/`, `pp/`, `three.min.js`, `GLTFLoader.js` | The arena's 3D models, textures and rendering libraries |
| `original/` | The previous look, complete and self-contained |
| `hoots-*.png`, `peaks-*.png` | Hoots vs Peaks player sheets (side and back cameras) and team badges |
| `hoots-vs-peaks/` | Forwards the old address to `/?hvp` |

Online matches and the anonymous play counter use a small relay hosted on Railway; its address is set at the top of `index.html`.
