import type { CommanderSlot, PlayerId } from "./types"

/** why: a waiting hit only ever exists under an armed attacker or the pick-up window after one, never from a plain −: assignment happens before the tap (planted sword), so a − with nothing waiting stays plain life. */
export const WHO_MS = 3000
/** why: how long an armed mark waits before its first − tap, longer than `WHO_MS` so players have time to announce the attack and reach across the board. Once a − lands, the throw's settle and wind-up timers end the attack. */
export const ARM_IDLE_MS = 4500

/** why: the window an awake mark's ring drains over, set when the board last started its timer; the ring and the timer read the same value, so they can't disagree. */
export type AwakeWindow = { ms: number; startedAt: number }

export type CommanderChange = { toPlayerId: PlayerId; commander?: CommanderSlot; delta: number }

export type CommanderDamagePort = {
  incoming: (to: PlayerId, commander?: CommanderSlot) => Record<PlayerId, number>
  commit: (from: PlayerId, changes: readonly CommanderChange[]) => void
}

export type Label = { from: PlayerId; commander: CommanderSlot }

/** why: a waiting commander hit tracked so a mark tap can move it between commanders with life netting out, and a + can take it back. `to` takes the commander damage; `life` is the seat whose total moved, which differs on a 2HG zone. */
export type Who = {
  to: PlayerId
  life: PlayerId
  amount: number
  label?: Label
  /** why: a labeled hit updated by life taps waits for taps to settle before throwing its sword; a mark tap throws right away. */
  wait?: boolean
}

/** why: one defender's accumulated damage during the current armed attack, so all hit defenders get their swords together once the attacker settles. */
export type ArmedHit = { to: PlayerId; life: PlayerId; amount: number }

/** why: `armed` is an attacker whose mark was tapped before any −, so each − after it on a seat it can hit lands as its commander damage. */
export type WhoState = { who?: Who; armed?: Label; hits?: readonly ArmedHit[] }

/** why: how long the board waits on this state before it lapses: an armed attacker with no hit yet, or a waiting hit. Undefined when nothing lapses, so an armed attacker with hits has no idle timer. */
export function awakeWindowMs({ who, armed, hits }: WhoState): number | undefined {
  if (armed) return hits?.length ? undefined : ARM_IDLE_MS
  return who ? WHO_MS : undefined
}

export type WhoWrite =
  | { kind: "life"; playerId: PlayerId; delta: number }
  | { kind: "commander"; from: PlayerId; changes: readonly CommanderChange[] }

export type WhoAction =
  /** why: `hits` says whether an attacker may label this seat's change, while armed or continuing a labeled hit. */
  | { type: "life"; to: PlayerId; life: PlayerId; delta: number; hits: (from: PlayerId) => boolean }
  /** why: `hits` says whether this attacker may label a change to `to`, whose total is `life`; checked here, since a − and a mark tap can both land before the board redraws its marks. */
  | {
      type: "mark"
      from: PlayerId
      commander: CommanderSlot
      hits: (to: PlayerId, life: PlayerId) => boolean
    }

/** why: a mark tapped with nothing waiting arms its attacker; tapped again it disarms and takes the label off the waiting hit, as a second tap does after a −. Another mark takes the arm and the hit it labeled. While armed, every − on a seat it can hit lands straight away as its damage and joins `hits` for the volley. */
export function reduceWho(
  { who, armed, hits }: WhoState,
  action: WhoAction,
): { state: WhoState; writes: WhoWrite[] } {
  if (action.type === "life") {
    if (armed) return reduceArmedLife({ who, armed, hits }, action)
    const step = reduceHit(who, action)
    return { state: { who: step.who }, writes: step.writes }
  }
  const { from, commander } = action
  if (armed?.from === from && armed.commander === commander) {
    const step = who?.label ? reduceHit(who, action) : { who, writes: [] }
    return { state: { who: step.who }, writes: step.writes }
  }
  const relabels = who && (!armed || who.label)
  if (relabels && !action.hits(who.to, who.life)) return { state: { who, armed, hits }, writes: [] }
  if (armed) {
    const step = who?.label ? reduceHit(who, action) : { writes: [] }
    const nextHits = step.who?.label
      ? [{ to: step.who.to, life: step.who.life, amount: step.who.amount }]
      : undefined
    return {
      state: { armed: { from, commander }, who: step.who, ...(nextHits ? { hits: nextHits } : {}) },
      writes: step.writes,
    }
  }
  if (!who) return { state: { armed: { from, commander } }, writes: [] }
  const step = reduceHit(who, action)
  return { state: { who: step.who }, writes: step.writes }
}

function reduceArmedLife(
  { who, armed, hits }: { who?: Who; armed: Label; hits?: readonly ArmedHit[] },
  action: Extract<WhoAction, { type: "life" }>,
): { state: WhoState; writes: WhoWrite[] } {
  const { to, life, delta } = action
  const existing = hits?.find((entry) => entry.to === to)
  if (delta < 0) {
    if (action.hits(armed.from)) {
      const amount = (existing?.amount ?? 0) - delta
      const nextHits = existing
        ? hits!.map((entry) => (entry.to === to ? { ...entry, amount } : entry))
        : [...(hits ?? []), { to, life, amount }]
      return {
        state: { armed, who: { to, life, amount, label: armed, wait: true }, hits: nextHits },
        writes: [
          { kind: "commander", from: armed.from, changes: [hit(to, armed.commander, -delta)] },
        ],
      }
    }
    if (existing) {
      return {
        state: { armed, who, hits },
        writes: [{ kind: "life", playerId: life, delta }],
      }
    }
    const step = reduceHit(who?.label ? undefined : who, action)
    return { state: { armed, who: step.who, ...(hits ? { hits } : {}) }, writes: step.writes }
  }
  if (existing) {
    const viaCommander = Math.min(delta, existing.amount)
    const rest = delta - viaCommander
    const amount = existing.amount - viaCommander
    const nextHits =
      amount > 0
        ? hits!.map((entry) => (entry.to === to ? { ...entry, amount } : entry))
        : hits!.filter((entry) => entry.to !== to)
    const last = nextHits[nextHits.length - 1]
    const nextWho: Who | undefined =
      amount > 0
        ? { to, life, amount, label: armed, wait: true }
        : last
          ? { ...last, label: armed, wait: true }
          : undefined
    return {
      state: { armed, who: nextWho, ...(nextHits.length > 0 ? { hits: nextHits } : {}) },
      writes: [
        {
          kind: "commander",
          from: armed.from,
          changes: [hit(to, armed.commander, -viaCommander)],
        },
        ...(rest > 0 ? [{ kind: "life" as const, playerId: life, delta: rest }] : []),
      ],
    }
  }
  const step = reduceHit(who?.label ? undefined : who, action)
  return { state: { armed, who: step.who, ...(hits ? { hits } : {}) }, writes: step.writes }
}

/** why: every commander damage write also moves life, so relabeling a waiting hit moves the damage between commanders with life netting out. A plain − stays plain; only a waiting labeled hit routes life through a commander. */
function reduceHit(who: Who | undefined, action: WhoAction): { who?: Who; writes: WhoWrite[] } {
  if (action.type === "life") {
    const { to, life, delta } = action
    // why: a plain − stays plain: with nothing waiting, no wake is minted here — assignment happens before the tap.
    if (who?.to !== to) return { who, writes: [{ kind: "life", playerId: life, delta }] }
    const amount = who.amount - delta
    if (!who.label)
      return {
        who: amount > 0 ? { ...who, amount } : undefined,
        writes: [{ kind: "life", playerId: life, delta }],
      }
    if (delta < 0 && !action.hits(who.label.from))
      return { who, writes: [{ kind: "life", playerId: life, delta }] }
    // why: a + takes back at most this hit's commander damage; the rest is plain life, so damage from before it stays.
    const viaCommander = delta > 0 ? Math.min(delta, who.amount) : delta
    const rest = delta - viaCommander
    return {
      who: amount > 0 ? { ...who, amount, wait: true } : undefined,
      writes: [
        {
          kind: "commander",
          from: who.label.from,
          changes: [hit(to, who.label.commander, -viaCommander)],
        },
        ...(rest > 0 ? [{ kind: "life" as const, playerId: life, delta: rest }] : []),
      ],
    }
  }
  if (!who || action.from === who.to) return { who, writes: [] }
  const { from, commander } = action
  const { to, life, amount, label } = who
  if (!label)
    return {
      who: { to, life, amount, label: { from, commander } },
      writes: [
        { kind: "life", playerId: life, delta: amount },
        { kind: "commander", from, changes: [hit(to, commander, amount)] },
      ],
    }
  if (label.from !== from)
    return {
      who: { to, life, amount, label: { from, commander } },
      writes: [
        { kind: "commander", from: label.from, changes: [hit(to, label.commander, -amount)] },
        { kind: "commander", from, changes: [hit(to, commander, amount)] },
      ],
    }
  if (label.commander !== commander)
    return {
      who: { to, life, amount, label: { from, commander } },
      writes: [
        {
          kind: "commander",
          from,
          changes: [hit(to, label.commander, -amount), hit(to, commander, amount)],
        },
      ],
    }
  return {
    who: { to, life, amount },
    writes: [
      { kind: "commander", from, changes: [hit(to, label.commander, -amount)] },
      { kind: "life", playerId: life, delta: -amount },
    ],
  }
}

const hit = (toPlayerId: PlayerId, commander: CommanderSlot, delta: number): CommanderChange => ({
  toPlayerId,
  ...(commander ? { commander } : {}),
  delta,
})
