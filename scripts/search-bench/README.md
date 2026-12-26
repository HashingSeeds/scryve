# Search bench

Compares rule and card search strategies on the same questions. `rules:eval` and `cards:eval` still gate CI for the search that ships.

```sh
pnpm search:bench rules                 # practice questions, every strategy against current
pnpm search:bench cards --misses        # what each strategy got wrong
pnpm search:bench rules --strategies current,mine
pnpm search:bench rules --sealed        # the final score, totals only
pnpm search:analytics --days 90         # what players searched, opened and gave up on
```

## Adding a strategy

Add an entry to `RULE_STRATEGIES` or `CARD_STRATEGIES` in `strategies.ts`. `build` gets the parsed rules or cards and returns `search(query, limit)`; both may be async. Set `shippedBytes` to everything the app would have to carry or download: models, vectors, expansions.

- Tune on practice. Run `--sealed` once, when the strategy is finished. Never read the sealed questions (`*.heldout`, `*.easy`, `*.typing`, `*.sealed`) or write expansions from them.
- On Magic practice, pass `--against current-no-phrasings`. `current` was tuned on those questions and its lead there is mostly memory: 19 points on practice, 2 on heldout.
- Search runs offline on a phone on every keystroke. Report latency, size and `keystrokes` along with quality.

## Player questions

`playerQuestions.<game>.txt` holds seven AI-written questions per rule, filed under a hash of the rule's text. A reworded rule loses its questions until someone writes new ones. After a rules release, run `pnpm rules:questions` to see how many rules need them, then add `--write`.

## Reading the numbers

| Number          | Meaning                                                                              |
| --------------- | ------------------------------------------------------------------------------------ |
| `first`, `top3` | The right answer is first, or in the first three                                     |
| `mrr10`         | Rewards a higher rank within the first ten; the steadiest number for ranking changes |
| `recall50`      | The answer is somewhere in fifty, so a reranker could lift it                        |
| `keystrokes`    | Share of prefixes from two letters on that already show the answer in the top three  |
| `precision10`   | Share of the first ten cards that do what was asked                                  |
| `staples`       | Share of the ten most played cards that do it, found within fifty                    |

Brackets hold a 95% interval for the change on the same questions. `unclear` means the difference could be luck. With several strategies in play, some will look better by chance, so confirm a close winner on new questions.

Card functions are labelled by [Scryfall Tagger](https://tagger.scryfall.com) volunteers. The first run downloads the tags, which takes a few minutes, and caches them for 30 days.

## Judging unlabelled rules

A rule label names the rule someone picked, so a strategy that finds a different right rule scores as wrong. Before the final `--sealed` run, judge what every strategy found:

1. `pnpm search:bench pool --dir <folder>` writes unlabelled top results to `pool.jsonl`, mixed with known answers and random rules.
2. Give a fresh agent only `pool.jsonl`. It writes `verdicts.json`, an object of id to true or false: does this text state the rule that answers the question?
3. `pnpm search:bench judged --dir <folder>` saves the verdicts to `judgments.sealed.json`, unless the judge failed the known answers or random rules.

`unjudged in top 3` shows how much of a strategy's score still rests on missing labels. Only the top three are judged, so an unlabelled right answer deeper down still counts as a miss in `mrr10` and `recall50`.
