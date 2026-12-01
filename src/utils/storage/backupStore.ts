// why: Android Auto Backup restores this MMKV store on a new phone (app.config.ts), so device ids, push registration and outboxes put here would follow the player and break.
export const ANDROID_BACKED_UP_MMKV_ID = "scryve-backup"
