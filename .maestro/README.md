# Maestro end-to-end tests

Scryve's Maestro flows exercise an installed build. Development builds use
`com.sowinghope.count.dev`; preview builds use `com.sowinghope.count.preview`; production
builds use `com.sowinghope.count`.
Maestro requires no runtime dependency inside the Expo app.

## Prerequisites

1. Install the [Maestro CLI](https://docs.maestro.dev/maestro-cli) and verify `maestro --version`.
2. Boot a dedicated iOS simulator or Android emulator. The local flows clear app state.
3. Install a Scryve development build (`pnpm run ios` or `pnpm run android`). Expo Go is not
   sufficient for these flows because they launch Scryve by its own app ID.
4. Start Metro with `pnpm run start:expo` when using a development build.

## Commands

```bash
pnpm e2e
pnpm e2e full
```

`pnpm e2e` checks the local environment and runs flows tagged `smoke`. The runner auto-detects
the installed app id (development builds use `com.sowinghope.count.dev`); set `MAESTRO_APP_ID` to
override, including `MAESTRO_APP_ID=com.sowinghope.count.preview` for a preview build.
The shared startup flow accepts the first-use legal consent gate and opens the playable board.
Flows tagged `unconfigured` need a build compiled without cloud environment variables and are
excluded from both runner commands; execute them directly with `maestro test` when testing that build.
`pnpm e2e full` runs all other flows under `.maestro/flows`. Both commands write a JUnit report and Maestro debug output to
`artifacts/e2e/`. Set `SKIP_METRO_CHECK=1` when testing an installed release build.

The flows are `Landing.yaml`, `LocalGameRecovery.yaml`, and `MissingCloudConfig.yaml`. Tag every
deterministic local flow with `local`, and reserve `smoke` for the smallest suite that verifies the
main path. `pnpm run test:maestro:check` does not need a simulator or Maestro installation. It
checks flow selectors against rendered board, dialog, and setup controls in Jest.

Every flow must use `${MAESTRO_APP_ID}` and include `shared/_OnFlowStart.yaml` so state is cleared
and the Expo development-client chooser is handled consistently. Prefer stable React Native
`testID` selectors over translated visible text for interaction targets.

Connected-play flows require real Clerk/Convex development credentials and at least two separately
addressable app installations. Keep those flows separate from the deterministic local smoke suite.

## Agent flows

`.maestro/agent/` holds flows that set up a state for an agent rather than test one, run with
`agent-device replay <flow> --maestro`. `HostConnected.yaml` and `HostNearby.yaml` leave a lobby's
invite sheet open on its join code. They default `MAESTRO_APP_ID` to the development build and do
not clear state. Sign-in is not a flow: `pnpm -s dev:signin` prints a dev link that signs a test
account in through a Clerk ticket.

## Task flows

`.maestro/tasks/` holds one flow per everyday player task (add a deck, host a connected game,
roll a d20...), each the shortest path from a fresh Commander board. They measure how buried a
feature is: rerun them after a UI change and compare tap counts and recordings.

```bash
AGENT_DEVICE=agent-device-mini .maestro/tasks/record.sh artifacts/tasks [Flow ...]
```

`record.sh` resets the app with `_Fresh.yaml`, signs in through `pnpm -s dev:signin` for flows
marked `# needs: a signed-in account` (run `pnpm convex:local` first), and records only the task's
own steps. `_Fresh.yaml` loads Metro from `METRO_URL` (URL-encoded, default port 8100). The reset
keeps the keychain, so a Clerk session and any lobby it hosts outlive it.

Taps per task, counted by `record.sh` on an iPhone 12 mini simulator: before the board redesign,
after it (#1167 to #1173), and now, after the one-box search menu (#1180 to #1184) and the
Game sheet's Join, Host and setup controls (#1191, #1207), and the seat panel's
Play on your phone step:

| Task | Before | Redesign | Now | Path now |
| --- | --- | --- | --- | --- |
| CardLookup | 5 | 2 | 2 | menu, search |
| Rules | 3 | 2 | 2 | menu, Rules tab |
| History | 3 | 2 | 3 | menu, search field, History |
| SignIn | 3 | 2 | 3 | menu, Settings tab, Account |
| JoinGame | 3 | 2 | 3 | menu, search field, "join" (the Game sheet's Join sits below its fold) |
| ConnectedHost | 4 | 3 | 4 | seat name, Play on your phone, Connect, your seat |
| PlayerColor | 3 | 2 | 2 | seat name, color |
| Turns | 4 | 3 | 3 | menu, Game, Chess clock |
| ShareRecap | 7 | 6 | 6 | menu, End, then the summary sheet's card |
| AddDeck | 11 | 10 | 9 | menu, Decks, then import (the flow no longer taps return) |
| CommanderDamage | 8 | 7 | 7 | seat's grid, opponent's cell x6 |
| Coin, Dice | 2 | 2 | 2 | dice bag |
| Poison | 4 | 4 | 4 | dice bag |
| LifeLog | 3 | 3 | 3 | menu, Log |
| NewGame2p | 5 | 6 | 4 | menu, Game, then 2 players and 20 life start it |
| Nearby | 4 | 6 | 5 | menu, search field, "nearby", Host, Nearby, Host lobby |
| Rename | 5 | 15 | 15 | seat name, field, 8 deletes, 4 keys, Done |

Agent-device's replay calls a turned seat panel's controls not visible, so those flows tap them by
position on an iPhone 12 mini.
