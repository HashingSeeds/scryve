import {
  deviceDeckSyncReadiness,
  type DeviceDeckSyncReadinessInput,
} from "./deviceDeckSyncReadiness"

const open: DeviceDeckSyncReadinessInput = {
  syncing: false,
  offline: false,
  access: { ready: true },
  dirty: false,
  capacity: { canCreate: true },
  versions: { count: 1, premium: false },
}

const everyBlock: DeviceDeckSyncReadinessInput = {
  syncing: true,
  offline: true,
  access: { ready: false, message: "Sign in to continue." },
  dirty: true,
  capacity: { canCreate: false },
  versions: { count: 9, premium: false },
}

test("a deck can sync when nothing is in the way", () => {
  expect(deviceDeckSyncReadiness(open)).toBeUndefined()
  expect(deviceDeckSyncReadiness({})).toBeUndefined()
})

test("each reason explains itself", () => {
  expect(deviceDeckSyncReadiness({ syncing: true })).toEqual({
    reason: "syncing",
    message: "Syncing…",
  })
  expect(
    deviceDeckSyncReadiness({ access: { ready: false, message: "Sign in to continue." } }),
  ).toEqual({
    reason: "auth",
    message: "Sign in to continue.",
  })
  expect(deviceDeckSyncReadiness({ access: { ready: false } })).toEqual({
    reason: "auth",
    message: "Reconnect to continue.",
  })
  expect(deviceDeckSyncReadiness({ offline: true })).toEqual({
    reason: "offline",
    message: "Reconnect to continue.",
  })
  expect(deviceDeckSyncReadiness({ dirty: true })).toEqual({
    reason: "dirty",
    message: "Save or discard your changes first.",
  })
  expect(deviceDeckSyncReadiness({ capacity: { canCreate: false } })).toEqual({
    reason: "accountFull",
    message: "Account full.",
  })
  expect(deviceDeckSyncReadiness({ versions: { count: 3, premium: false } })).toEqual({
    reason: "versionLimit",
    message: "This deck has 3 versions. Free accounts keep 2. Delete 1 to sync.",
  })
  expect(deviceDeckSyncReadiness({ versions: { count: 6, premium: true } })).toEqual({
    reason: "versionLimit",
    message: "More versions than your account keeps. Delete some to sync.",
  })
})

test("a version list at the account's limit can still sync", () => {
  expect(deviceDeckSyncReadiness({ versions: { count: 2, premium: false } })).toBeUndefined()
  expect(deviceDeckSyncReadiness({ versions: { count: 5, premium: true } })).toBeUndefined()
  expect(deviceDeckSyncReadiness({ capacity: { canCreate: true } })).toBeUndefined()
})

test("the first block wins, from an in-flight sync down to the version limit", () => {
  expect(deviceDeckSyncReadiness(everyBlock)?.reason).toBe("syncing")
  expect(deviceDeckSyncReadiness({ ...everyBlock, syncing: false })?.reason).toBe("auth")
  expect(
    deviceDeckSyncReadiness({
      ...everyBlock,
      syncing: false,
      access: { ready: true },
    })?.reason,
  ).toBe("offline")
  expect(
    deviceDeckSyncReadiness({
      ...everyBlock,
      syncing: false,
      offline: false,
      access: { ready: true },
    })?.reason,
  ).toBe("dirty")
  expect(
    deviceDeckSyncReadiness({
      ...everyBlock,
      syncing: false,
      offline: false,
      access: { ready: true },
      dirty: false,
    })?.reason,
  ).toBe("accountFull")
  expect(
    deviceDeckSyncReadiness({
      ...everyBlock,
      syncing: false,
      offline: false,
      access: { ready: true },
      dirty: false,
      capacity: { canCreate: true },
    })?.reason,
  ).toBe("versionLimit")
})
