# Benchmark scoring

`score.ts` can score a split of the private photo set when you pass a
SHA-256-keyed metadata file. Without `--metadata` it prints the same replay
report as before.

Photos, ground truth and metadata stay out of the repo. The matcher never reads
filenames, so every metadata key is a photo SHA-256.

## Metadata

```json
{
  "<sha256-a>": { "difficulty": "standard", "split": "practice", "group": "capture-2026-01-12", "language": "en" },
  "<sha256-b>": { "difficulty": "hard", "split": "held-out", "group": "capture-2026-01-19", "language": "ja" }
}
```

- `difficulty`: `standard` or `hard`.
- `split`: `practice` or `held-out`.
- `group`: one physical card or capture session. Photos that share a group must
  stay in one split; a group that appears in both is rejected. A missing or blank
  group stays unscored.
- `language` (optional): `en`, `ja`, `zh`, `fr`, `de`, `es`, `it`, `ko`, or `pt`.
  When present, rows break down by `(game, language, difficulty)`. Unknown
  language values stay unscored as `unknown language`.

Labels outside those values stay unscored and are counted as `unknown split`,
`unknown group`, `unknown difficulty` or `unknown language`. Missing catalog entries and binder pages
stay unscored too.

## Splits

Scoring defaults to `practice`. Opt into held-out with `--split held-out`.

Held-out reports are aggregate only: counts per game and difficulty, plus
unscored counts. They never include filenames, hashes, card names, ground truth
values or per-case errors.

## Metrics

Per game and difficulty:

- `cases`: scored decisions (known label, ground truth identity or a wrong-game
  control, not a binder page).
- `outlined`: cases whose decision records that a card rectangle was found. A
  full-frame OCR read can produce a candidate with no rectangle, so this is not
  the same as a non-`no_detection` decision.
- `outline known`: cases whose decision records whether a rectangle was found.
  Decisions from before the field existed are unknown: they count in `cases`
  but in neither `outlined` nor `outline known`, and are never inferred from the
  decision.
- `accept correct` / `accept wrong`: accepted with the true card, or not.
- `vote-eligible wrong` (shown when non-zero): abstained candidates with
  `vote: "eligible"` on a wrong-game or wrong-identity card (multi-frame
  false-add risk).
- `abstain`: any non-accept (candidate or no detection).
- `printing supported`: cases whose ground truth has a collector code.
- `confirmed correct` / `confirmed wrong`: among those, decisions whose printing
  is `confirmed`, compared by collector code. Credit needs both the expected card
  name and the collector code; wrong-game controls are left out of printing
  metrics.
- `median ms` / `p95 ms` (shown when decisions include `durationMs`): per-photo
  match timing in milliseconds.

## Capturing a baseline

Run this on the machine that holds the private photos and truth, using decisions
from the matcher for the same photo set:

```sh
pnpm tsx --tsconfig scripts/replay/tsconfig.json scripts/replay/score.ts \
  --decisions /tmp/decisions.jsonl \
  --photos ~/private/photos \
  --truth ~/private/truth.json \
  --metadata ~/private/metadata.json \
  --split practice \
  --report /tmp/baseline-practice.md
```

Repeat with `--split held-out` for the held-out baseline. Keep the metadata file
private: it maps hashes to difficulty, split and capture group.

No baseline is committed or claimed by this change, because the private truth
set is not available in the repo.
