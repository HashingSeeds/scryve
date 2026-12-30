# Raw-photo replay harness

Replays raw card photos through the scanner's real detection (Vision rectangle detection),
OCR (Vision text recognition in the camera module's band configuration), and production
matching (name index, reconcile, printing resolution, evidence) and emits one
machine-readable decision per photo and scan profile.

Photos and the private truth split stay out of the repo. The matcher never reads filenames:
decisions are keyed by sha256, and scoring joins a truth map by hash afterwards.

## Run on the mini (macOS)

```sh
# 1. compile the CLI (shares CardArtHash, CardEnergySample and CardColorRegions with the camera module)
xcrun swiftc -O scripts/replay/main.swift scripts/replay/foilStar.swift \
  modules/card-text-reader/ios/CardArtHash.swift \
  modules/card-text-reader/ios/CardEnergySample.swift \
  modules/card-text-reader/ios/CardColorRegions.swift -o /tmp/cardphoto-replay

# 2. emit the band spec for a profile (band definitions live in TypeScript)
pnpm tsx scripts/replay/spec.ts onepiece           # writes scripts/replay/.onepiece-raw-spec.json

# 3. replay the photos (raw full-page photos through real detection + OCR)
/tmp/cardphoto-replay --spec "$(cat scripts/replay/.onepiece-raw-spec.json)" \
  --out /tmp/replay-onepiece.jsonl ~/path/to/photo-folder

# 4. match through production. Without --catalog it fetches the live packs from the mirror;
#    a pack that is not published yet is reported as missing catalog, never guessed.
#    To replay a profile whose pack is not on the mirror yet, build it locally first:
pnpm tsx --tsconfig workers/ygo-image-mirror/sync/tsconfig.json \
  workers/ygo-image-mirror/sync/buildReplayCatalog.ts onepiece /tmp/replay-catalog/onepiece
pnpm tsx --tsconfig scripts/replay/tsconfig.json scripts/replay/match.ts \
  --replay /tmp/replay-onepiece.jsonl --decisions /tmp/decisions-onepiece.jsonl \
  --catalog /tmp/replay-catalog

# 5. score (optionally against a game-level truth map; blind without it)
pnpm tsx --tsconfig scripts/replay/tsconfig.json scripts/replay/score.ts \
  --decisions /tmp/decisions-onepiece.jsonl --photos ~/path/to/photo-folder \
  [--truth truth.json] [--report /tmp/report.md]
```

The same steps run per profile (`onepiece`, `gundam`, `magic`, `pokemon_tcg`, `yugioh`). A profile
with no catalog pack reports `catalog: "missing"` in decisions instead of guessing.

Use game IDs (`mtg`, `pokemon`, `ygo`, `onepiece`, `gundam`) for catalog directories and truth.
Truth keys are photo SHA-256 digests. With `--photos`, filenames also work as a fallback.
The local pack builder uses ImageMagick `convert` to hash reference images for parallel printings.

Each OCR line carries `foilStar: true` when the camera's foil-star check passes. `foilStar.swift` is a
verbatim copy of that check with an upright-image pixel lookup; `test/config/replayParity.test.ts` fails
when the two drift.

## Decision shape

Per photo and profile: `decision` (`accept` / `candidate` / `no_detection`), `identity`
(`confirmed`, `ambiguous` when the name spans distinct cards, the vote is blocked, or the art
refutes the code, or `none`), `printing` (`confirmed` = an art or face-signature pick, or a read
code, set, artist, or year that leaves one printing; `ambiguous` = what was read leaves several
printings, listed in `ambiguousPrintings`; `default` = nothing narrowed it, but the catalog knows
only one printing; `none`), the resolved `printingId`, the basis (`code` / `art` / `name` /
`fallback`), and an abstention `reason`. The live scanner judges each frame with the same code.

## Recording preview frames (`rectify` mode)

The replay CLI has three spec modes. `crop` treats the whole image as a card, for photos already
cropped to the card. `raw` treats the input as a full-page photo and tries all four orientations.
`rectify` is for frames cropped from a recording's camera preview, where the card sits inside a
larger app preview and can be tilted or off-center: it runs the camera's upright rectangle request,
perspective-corrects the best matching card rectangle to a card-filling image, then reads the same
card-relative OCR bands and hashes as `crop` (`CIPerspectiveCorrection`, with the camera's flip-box
rescue). Frames with no matching rectangle use the camera's full-frame fast OCR fallback without
`cardCorners`, so unreadable frames can still reset a held card in session replay just as they do
live. A burned-in guide border that matches the card aspect can be detected as the rectangle; use
`crop` when the preview is already a tight guide crop, or `rectify` when the card moves inside the
preview. Rectified records also emit `sourceCorners` in the original photo's pixels so the Pokémon
cue sampler measures the original photo instead of applying rectified-frame corners to it.

```sh
pnpm tsx scripts/replay/spec.ts magic rectify # writes scripts/replay/.magic-rectify-spec.json
# add "land-text" for early basic lands, whose rules text the live camera also reads
/tmp/cardphoto-replay --spec "$(cat scripts/replay/.magic-rectify-spec.json)" \
  --out /tmp/replay-magic-rectify.jsonl ~/path/to/preview-frames
```

## Session replay

`session.ts` replays ordered frames through the live scanner's temporal code (`stepScanSession` in
`src/features/decks/scanSession.ts`): votes, cooldown, held cards, blank-frame resets and late
printing upgrades. Each JSONL line is a replay record plus `session` (groups frames), `at`
(milliseconds; time comes only from these stamps, so output is deterministic) and an optional
`sceneChanged`.

```sh
pnpm tsx --tsconfig scripts/replay/tsconfig.json scripts/replay/session.ts \
  --frames /tmp/frames.jsonl --out /tmp/sessions.jsonl --profile onepiece \
  --catalog /tmp/replay-catalog [--set-lock OP01]
```

Each output line lists the session's `adds` (printing after any upgrade, and `upgrades` applied)
and each frame's step (`accept`, `held`, `cooldown`, `steady`, `unread`, `empty`, `locked`).
Adds behave like the live queued-add path; the deck, haptics and Wrong card fixes are not replayed.

## Scoring recorded sessions

`scoreSession.ts` compares `session.ts` output with confirmed card labels and reports cards found,
missed and extra, plus set, number, finish and language for each card found. It works for every
profile. A session's `session` value must match the record's `id`. Labels without `confirmed: true`
are the scanner's own draft and never score.

```sh
pnpm tsx --tsconfig scripts/replay/tsconfig.json scripts/replay/scoreSession.ts \
  /tmp/sessions.jsonl ~/path/to/record.json
```

`record.json` holds `{ "id", "cards": [{ "name", "set", "number", "finish", "language", "confirmed" }] }`
in the order the cards were scanned.

When you cut frames from a screen recording, crop just inside the app's white guide box, or `rectify`
reads the box as the card. Drop frames where the camera is covered: the printing picker shows card
images that replay as extra adds.

## Color regions and borders

A profile's `colorRegions` (`cardScanSpec` in `src/features/decks/cardScan.ts`) lists card-relative
grids for the camera to sample. Native returns their YCbCr cells as `regionColors` and knows nothing
about what they mean, so a new border, frame or era check is a JS change. Edges may run past 0 to 1,
because the detector often outlines the frame inside the border. Coordinates past the photo repeat
its edge pixels.

`cardBorder.ts` reads Magic's black or white border this way, and `setBorders` in the Magic pack says
which sets printed it.

## Basic Energy symbols

Pokémon records carry `energy`: the camera's card-relative samples of the center symbol, the
colored body around it, and the band below it (`CardEnergySample.swift`, ported to Kotlin with a
parity test). When no text names a card, `src/features/decks/energySymbol.ts` matches the symbol
against templates of clean catalog Basic Energy and names its type only. Two agreeing frames add
`<Type> Energy` with no printing until a later frame reads the strip.

The templates come from a crop-mode replay of clean card images named `<Type>-<card id>.png`:

```sh
pnpm tsx scripts/replay/spec.ts pokemon_tcg crop
/tmp/cardphoto-replay --spec "$(cat scripts/replay/.pokemon_tcg-crop-spec.json)" \
  --out /tmp/energy-templates.jsonl ~/path/to/template-images
pnpm tsx scripts/replay/energyTemplates.ts --replay /tmp/energy-templates.jsonl \
  --photos ~/path/to/template-images
```

## Pokémon visual cue diagnostic (opt-in)

An offline measurement for Pokémon TCG replay records. It samples two inset, card-relative
regions from the replay's `cardCorners` (no live scanner or replay decision changes, and the
default replay JSONL stays unchanged):

- `upperRight` (u 0.60-0.86, v 0.04-0.13 from the card top): red ink share, connected red
  component count, largest red component share, washed-out share, and luma contrast in the
  printed HP band.
- `center` (u 0.28-0.72, v 0.40-0.72): saturated share, mean hue and hue concentration,
  dark share, edge share, washed-out share, and luma contrast in the central emblem-sized box.

The sampler needs the existing replay JSONL and the photos, matched by SHA-256 rather than
filename. Run raw photos and screenshots as separate inputs when comparing sources. Screenshots
work only when the card outline exists; sampling stays inside the card, so surrounding scanner
UI is excluded. Rectify-mode records use their `sourceCorners` in the original photo's pixels. Unoutlined photos, sideways or unknown OCR text rotation, card sides under
160 px, and regions with more than half washed-out pixels plus low luma contrast abstain. The
upper-right band stays measurable when a connected red-ink component is supported by at least
two source pixels, so sparse red glyphs on a bright white band retain their measurements.

```sh
# 1. sample raw region measurements from outlined cards
xcrun swiftc -O scripts/replay/pokemonCues.swift -o /tmp/cardphoto-cues
/tmp/cardphoto-cues --replay /tmp/replay-pokemon.jsonl --out /tmp/cues-raw.jsonl \
  ~/path/to/photo-folder

# 2. apply abstention gates (measurements only, no card, era, or type labels)
pnpm tsx --tsconfig scripts/replay/tsconfig.json scripts/replay/pokemonCues.ts \
  --raw /tmp/cues-raw.jsonl --out /tmp/pokemon-cues.jsonl
```

The numbers are region measurements, not proof of card era, HP, or energy type. Color alone is
not enough: an upper-right red label can appear on a non-Pokémon card, and saturated central
emblem-like artwork can appear on trainers and holos. Practice photos also showed missing
outlines on raw photos and glare or holo reflections that shift luminance and saturation.

## Limitations vs the live camera

- One frame per photo: the live scanner votes across two steady frames and refines the
  printing on later frames, so the harness abstains where a live session could still confirm.
  Decisions state this in `reason`. Session replay covers multi-frame sequences.
- No framing guide: rectangle detection applies aspect rejection only; live scanning also
  rejects cards outside the guide or too small in frame.
- Foil star from recordings: the check runs on recorded previews, not the camera's own buffers,
  so its hit rate can differ from a live scan.
- Orientation: live buffers are sensor-landscape (`.right`); the harness tries each
  orientation per photo, which can only widen detection, never narrow it.
- The CLI pins its Vision request parameters to the module's (`test/config/replayParity.test.ts`)
  and compiles the pod's `CardArtHash.swift` (band regions, art hash) from source, so crop
  geometry and hashing cannot drift. Detection and OCR parameters are pinned by the same test.

## Tests

- `test/config/replayParity.test.ts` — parameter parity with the camera module.
- `src/features/decks/scanSession.test.ts` — session replay: fast adds, two-of-three votes,
  blank vs glare resets, cooldown, refuted art, same-name codes and the upgrade window.
- `test/config/replayScoreSession.test.ts` — session scoring: pairing copies, wrong finish, drafts.
- `src/features/decks/scanReplayDecision.test.ts` — decision policy: wrong-game rejection,
  ambiguous same-code printings, art-hash confirmation, abstentions, and One Piece scan-spec
  regression through the production resolver.
- `pnpm test src/features/decks/cardScan.test.ts src/features/decks/CardScanner.test.tsx
src/features/collection/catalogSync.test.ts` remain the existing-game regression suites.
