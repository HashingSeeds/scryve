# Raw-photo replay harness

Replays raw card photos through the scanner's real detection (Vision rectangle detection),
OCR (Vision text recognition in the camera module's band configuration), and production
matching (name index, reconcile, printing resolution, evidence) and emits one
machine-readable decision per photo and scan profile.

Photos and the private truth split stay out of the repo. The matcher never reads filenames:
decisions are keyed by sha256, and scoring joins a truth map by hash afterwards.

## Run on the mini (macOS)

```sh
# 1. compile the CLI (shares CardArtHash.swift with the camera module)
xcrun swiftc -O scripts/replay/main.swift modules/card-text-reader/ios/CardArtHash.swift \
  -o /tmp/cardphoto-replay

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

## Decision shape

Per photo and profile: `decision` (`accept` / `candidate` / `no_detection`), `identity`
(`confirmed`, `ambiguous` when the name spans distinct cards, the vote is blocked, or the art
refutes the code, or `none`), `printing` (`confirmed` = an art or face-signature pick, or a read
code, set, artist, or year that leaves one printing; `ambiguous` = what was read leaves several
printings, listed in `ambiguousPrintings`; `default` = nothing narrowed it, but the catalog knows
only one printing; `none`), the resolved `printingId`, the basis (`code` / `art` / `name` /
`fallback`), and an abstention `reason`. The live scanner judges each frame with the same code.

## Limitations vs the live camera

- One frame per photo: the live scanner votes across two steady frames and refines the
  printing on later frames, so the harness abstains where a live session could still confirm.
  Decisions state this in `reason`.
- No framing guide: rectangle detection applies aspect rejection only; live scanning also
  rejects cards outside the guide or too small in frame.
- No foil-star luma signature: photos report no foil reading, so finish is always nonfoil
  unless the code resolves a foil-only printing.
- Orientation: live buffers are sensor-landscape (`.right`); the harness tries each
  orientation per photo, which can only widen detection, never narrow it.
- The CLI pins its Vision request parameters to the module's (`test/config/replayParity.test.ts`)
  and compiles the pod's `CardArtHash.swift` (band regions, art hash) from source, so crop
  geometry and hashing cannot drift. Detection and OCR parameters are pinned by the same test.

## Tests

- `test/config/replayParity.test.ts` — parameter parity with the camera module.
- `src/features/decks/scanReplayDecision.test.ts` — decision policy: wrong-game rejection,
  ambiguous same-code printings, art-hash confirmation, abstentions, and One Piece scan-spec
  regression through the production resolver.
- `pnpm test src/features/decks/cardScan.test.ts src/features/decks/CardScanner.test.tsx
  src/features/collection/catalogSync.test.ts` remain the existing-game regression suites.
