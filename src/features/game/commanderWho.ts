import { PARTNER_COMMANDER } from "./domain"
import type { CommanderSlot, PlayerId } from "./types"

export type CommanderChange = { toPlayerId: PlayerId; commander?: CommanderSlot; delta: number }

export type CommanderDamagePort = {
  incoming: (to: PlayerId, commander?: CommanderSlot) => Record<PlayerId, number>
  commit: (from: PlayerId, changes: readonly CommanderChange[]) => void
}

/** why: after a − the board asks whose commander dealt it. `to` takes the commander damage; `life` is the seat whose total moved, which differs on a 2HG zone. */
export type Who = {
  to: PlayerId
  life: PlayerId
  amount: number
  label?: { from: PlayerId; commander: CommanderSlot }
}

export type WhoWrite =
  | { kind: "life"; playerId: PlayerId; delta: number }
  | { kind: "commander"; from: PlayerId; changes: readonly CommanderChange[] }

export type WhoAction =
  | { type: "life"; to: PlayerId; life: PlayerId; delta: number }
  /** why: `cycles` is a seat whose partners are unknown: one mark, where a second tap moves the hit to the partner and a third takes it off. */
  | { type: "mark"; from: PlayerId; commander: CommanderSlot; cycles: boolean }

/** why: every commander damage write also moves life, so labeling a plain − gives that life back and lands it again as commander damage, and relabeling moves the damage between commanders with life netting out. */
export function reduceWho(
  who: Who | undefined,
  action: WhoAction,
): { who: Who | undefined; writes: WhoWrite[] } {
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
    // why: a + takes back at most this hit's commander damage; the rest is plain life, so damage from before it stays.
    const viaCommander = delta > 0 ? Math.min(delta, who.amount) : delta
    const rest = delta - viaCommander
    return {
      who: amount > 0 ? { ...who, amount } : undefined,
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
  const { from, commander, cycles } = action
  const { to, life, amount, label } = who
  if (!label)
    return {
      who: { ...who, label: { from, commander } },
      writes: [
        { kind: "life", playerId: life, delta: amount },
        { kind: "commander", from, changes: [hit(to, commander, amount)] },
      ],
    }
  if (label.from !== from)
    return {
      who: { ...who, label: { from, commander } },
      writes: [
        { kind: "commander", from: label.from, changes: [hit(to, label.commander, -amount)] },
        { kind: "commander", from, changes: [hit(to, commander, amount)] },
      ],
    }
  if (cycles && label.commander === undefined)
    return {
      who: { ...who, label: { from, commander: PARTNER_COMMANDER } },
      writes: [
        {
          kind: "commander",
          from,
          changes: [hit(to, undefined, -amount), hit(to, PARTNER_COMMANDER, amount)],
        },
      ],
    }
  if (!cycles && label.commander !== commander)
    return {
      who: { ...who, label: { from, commander } },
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
