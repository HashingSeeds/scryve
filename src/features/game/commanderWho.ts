import type { CommanderSlot, PlayerId } from "./types"

export type CommanderChange = { toPlayerId: PlayerId; commander?: CommanderSlot; delta: number }

export type CommanderDamagePort = {
  incoming: (to: PlayerId, commander?: CommanderSlot) => Record<PlayerId, number>
  commit: (from: PlayerId, changes: readonly CommanderChange[]) => void
}

export type Label = { from: PlayerId; commander: CommanderSlot }

/** why: after a − the board asks whose commander dealt it. `to` takes the commander damage; `life` is the seat whose total moved, which differs on a 2HG zone. */
export type Who = {
  to: PlayerId
  life: PlayerId
  amount: number
  label?: Label
  /** why: a labeled hit updated by life taps waits for taps to settle before throwing its sword; a mark tap throws right away. */
  wait?: boolean
}

/** why: `armed` is an attacker whose mark was tapped before any −, so each − after it on a seat it can hit lands as its commander damage. */
export type WhoState = { who?: Who; armed?: Label }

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

/** why: a mark tapped with nothing waiting arms its attacker; tapped again it disarms and takes the label off the waiting hit, as a second tap does after a −. Another mark takes the arm and the hit it labeled. While armed, a − on a new seat it can hit lands straight away as its damage. */
export function reduceWho(
  { who, armed }: WhoState,
  action: WhoAction,
): { state: WhoState; writes: WhoWrite[] } {
  if (action.type === "life") {
    const { to, life, delta } = action
    if (armed && delta < 0 && who?.to !== to && action.hits(armed.from))
      return {
        state: { armed, who: { to, life, amount: -delta, label: armed, wait: true } },
        writes: [
          { kind: "commander", from: armed.from, changes: [hit(to, armed.commander, -delta)] },
        ],
      }
    const step = reduceHit(who, action)
    return { state: { armed, who: step.who }, writes: step.writes }
  }
  const { from, commander } = action
  if (armed?.from === from && armed.commander === commander) {
    const step = who?.label ? reduceHit(who, action) : { who, writes: [] }
    return { state: { who: step.who }, writes: step.writes }
  }
  const relabels = who && (!armed || who.label)
  if (relabels && !action.hits(who.to, who.life)) return { state: { who, armed }, writes: [] }
  if (armed) {
    const step = who?.label ? reduceHit(who, action) : { writes: [] }
    return { state: { armed: { from, commander }, who: step.who }, writes: step.writes }
  }
  if (!who) return { state: { armed: { from, commander } }, writes: [] }
  const step = reduceHit(who, action)
  return { state: { who: step.who }, writes: step.writes }
}

/** why: every commander damage write also moves life, so labeling a plain − gives that life back and lands it again as commander damage, and relabeling moves the damage between commanders with life netting out. */
function reduceHit(who: Who | undefined, action: WhoAction): { who?: Who; writes: WhoWrite[] } {
  if (action.type === "life") {
    const { to, life, delta } = action
    if (who?.to !== to)
      return {
        who: delta < 0 ? { to, life, amount: -delta } : undefined,
        writes: [{ kind: "life", playerId: life, delta }],
      }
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
