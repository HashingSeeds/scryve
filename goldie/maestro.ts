/**
 * why: Maestro reaches every screen and records the preview, and goldie / render-v6 frames them,
 * so this writes Maestro's captures where the renderer reads raw ones. Supports iPhone, iPad,
 * and Android emulator across all 7 store languages.
 */
import { execFileSync, spawn } from "node:child_process"
import {
  copyFileSync,
  rmSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { createInterface } from "node:readline"
import { parseArgs } from "node:util"

import { APP_LANGUAGES, V6_CAPTURE_FLOWS, type Locale } from "./goldie.config.ts"
import { restoreSeed } from "./seed.cjs"
import { serveTable, TABLE_PORT } from "./table.mjs"

const GOLDIE = process.env.GOLDIE_ROOT ?? join(homedir(), "oss/goldie")
const { loadConfig, flowPath, isPreview } = await import(`${GOLDIE}/src/config.ts`)
const { DEVICES } = await import(`${GOLDIE}/src/specs.ts`)

const { values } = parseArgs({
  options: {
    "device": { type: "string" },
    "locale": { type: "string" },
    "flow": { type: "string" },
    "no-preview": { type: "boolean" },
    "no-scenes": { type: "boolean" },
    "skip-signin": { type: "boolean" },
  },
})
const pick = (value: string | undefined) => value?.split(",")

const cfg = await loadConfig(
  process.env.GOLDIE_CONFIG ?? resolve(import.meta.dir, "goldie.config.ts"),
)
const devices: string[] = pick(values.device) ?? cfg.devices
const locales: Locale[] = (pick(values.locale) as Locale[] | undefined) ?? cfg.locales
const flowFilter = pick(values.flow)
const captureFlows = values["no-scenes"]
  ? []
  : V6_CAPTURE_FLOWS.filter((entry) => !flowFilter || flowFilter.includes(entry.flow))
const preview = values["no-preview"] ? undefined : cfg.scenes.find(isPreview)

const env = { APP_ID: cfg.bundleId, TABLE: `http://127.0.0.1:${TABLE_PORT}` }

function storePassword() {
  const secrets = join(homedir(), ".argent/secrets.env")
  const password =
    process.env.GOLDIE_STORE_PASSWORD ??
    (existsSync(secrets)
      ? readFileSync(secrets, "utf8").match(/^GOLDIE_STORE_PASSWORD=(.*)$/m)?.[1]
      : undefined)
  if (!password) throw new Error("Set GOLDIE_STORE_PASSWORD for the store account's sign-in")
  return password
}

function simulator(name: string): string {
  const { devices: list } = JSON.parse(
    execFileSync("xcrun", ["simctl", "list", "devices", "available", "-j"], { encoding: "utf8" }),
  ) as { devices: Record<string, { udid: string; name: string; state: string }[]> }
  const matches = Object.values(list)
    .flat()
    .filter((device) => device.name === name)
  const found = matches.find((device) => device.state === "Booted") ?? matches[0]
  if (!found) throw new Error(`No "${name}" simulator`)
  if (found.state !== "Booted") execFileSync("xcrun", ["simctl", "boot", found.udid])
  execFileSync("xcrun", ["simctl", "bootstatus", found.udid, "-b"], { stdio: "ignore" })
  return found.udid
}

function prepareSimulator(udid: string) {
  execFileSync("xcrun", ["simctl", "ui", udid, "appearance", cfg.appearance])
  execFileSync("xcrun", [
    "simctl",
    "status_bar",
    udid,
    "override",
    "--time",
    "9:41",
    "--batteryState",
    "charged",
    "--batteryLevel",
    "100",
    "--wifiMode",
    "active",
    "--wifiBars",
    "3",
    "--cellularMode",
    "active",
    "--cellularBars",
    "4",
    "--dataNetwork",
    "5g",
  ])
  execFileSync("xcrun", ["simctl", "install", udid, resolve(cfg.root, cfg.appPath)])
}

async function waitForAndroidBoot(serial: string) {
  for (let i = 0; i < 120; i++) {
    try {
      const booted = execFileSync("adb", ["-s", serial, "shell", "getprop", "sys.boot_completed"], {
        encoding: "utf8",
      }).trim()
      if (booted === "1") return
    } catch {}
    await new Promise((r) => setTimeout(r, 1000))
  }
  throw new Error(`Android emulator ${serial} did not finish booting`)
}

async function androidEmulator(): Promise<string> {
  const running = () =>
    execFileSync("adb", ["devices"], { encoding: "utf8" })
      .split("\n")
      .slice(1)
      .map((line) => line.trim().split(/\s+/))
      .filter(([serial, state]) => serial?.startsWith("emulator-") && state === "device")
      .map(([serial]) => serial)

  let serial = running()[0]
  if (!serial) {
    const avd = process.env.GOLDIE_ANDROID_AVD ?? "Scryve_Store_Pixel_10_Pro"
    console.log(`> booting Android AVD ${avd}`)
    spawn("emulator", ["-avd", avd, "-no-snapshot-save", "-no-audio", "-no-boot-anim"], {
      detached: true,
      stdio: "ignore",
    }).unref()
    for (let i = 0; i < 90; i++) {
      serial = running()[0]
      if (serial) break
      await new Promise((r) => setTimeout(r, 1000))
    }
    if (!serial) throw new Error(`Android AVD ${avd} did not come online`)
  }
  await waitForAndroidBoot(serial)
  return serial
}

function prepareAndroid(serial: string) {
  const apk = resolve(cfg.root, cfg.android.appPath)
  execFileSync("adb", ["-s", serial, "reverse", "tcp:3210", "tcp:3210"])
  execFileSync("adb", ["-s", serial, "reverse", "tcp:3211", "tcp:3211"])
  execFileSync("adb", ["-s", serial, "install", "-r", "-g", apk], { stdio: "inherit" })
  execFileSync("adb", [
    "-s",
    serial,
    "shell",
    "cmd",
    "uimode",
    "night",
    cfg.appearance === "dark" ? "yes" : "no",
  ])
  // why: Gboard switches to CJK/Devanagari IMEs under ja/ko/hi app locales and mangles Maestro's Latin inputText.
  try {
    const imes = execFileSync("adb", ["-s", serial, "shell", "ime", "list", "-s"], {
      encoding: "utf8",
    })
    if (imes.includes("com.callstack.agentdevice.imehelper/.TestInputMethodService")) {
      execFileSync(
        "adb",
        [
          "-s",
          serial,
          "shell",
          "ime",
          "enable",
          "com.callstack.agentdevice.imehelper/.TestInputMethodService",
        ],
        { stdio: "ignore" },
      )
      execFileSync(
        "adb",
        [
          "-s",
          serial,
          "shell",
          "ime",
          "set",
          "com.callstack.agentdevice.imehelper/.TestInputMethodService",
        ],
        { stdio: "ignore" },
      )
    }
  } catch {}
  execFileSync("adb", [
    "-s",
    serial,
    "shell",
    "settings",
    "put",
    "global",
    "sysui_demo_allowed",
    "1",
  ])
  for (const args of [
    ["-e", "command", "enter"],
    ["-e", "command", "clock", "-e", "hhmm", "0941"],
    ["-e", "command", "battery", "-e", "level", "100", "-e", "plugged", "false"],
    [
      "-e",
      "command",
      "network",
      "-e",
      "wifi",
      "show",
      "-e",
      "level",
      "4",
      "-e",
      "mobile",
      "show",
      "-e",
      "datatype",
      "5g",
    ],
    ["-e", "command", "notifications", "-e", "visible", "false"],
  ]) {
    execFileSync(
      "adb",
      ["-s", serial, "shell", "am", "broadcast", "-a", "com.android.systemui.demo", ...args],
      {
        stdio: "ignore",
      },
    )
  }
}

async function runMaestro(deviceId: string, flows: string[], vars: Record<string, string>) {
  const out = mkdtempSync(join(tmpdir(), "goldie-maestro-"))
  const args = ["--device", deviceId, "test", "--test-output-dir", out, "--debug-output", out]
  for (const [key, value] of Object.entries({ ...env, ...vars })) args.push("-e", `${key}=${value}`)
  // why: async, so this process keeps answering the table server while flows call it.
  const run = spawn("maestro", [...args, ...flows], { stdio: ["ignore", "pipe", "inherit"] })
  const exited = new Promise((done) => run.once("close", done))
  for await (const line of createInterface({ input: run.stdout }))
    if (process.env.GOLDIE_VERBOSE || /FAILED|Element not found|^\s*>|\[Failed\]/.test(line))
      console.log(`    ${line.trim()}`)
  const files = new Map<string, string>()
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(dir, entry.name))
      else files.set(entry.name, join(dir, entry.name))
    }
  }
  walk(out)
  return { files, out, ok: (await exited) === 0 }
}

const seconds = (file: string) =>
  Number(
    execFileSync(
      "ffprobe",
      ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file],
      { encoding: "utf8" },
    ),
  )

const table = await serveTable()
const missing: string[] = []
try {
  for (const deviceKey of devices) {
    const spec = DEVICES[deviceKey]
    const isAndroid = spec.platform === "android"
    let deviceId: string
    if (isAndroid) {
      deviceId = await androidEmulator()
      delete process.env.GOLDIE_UDID
      process.env.GOLDIE_ANDROID_SERIAL = deviceId
      prepareAndroid(deviceId)
    } else {
      deviceId = simulator(spec.simulatorName)
      delete process.env.GOLDIE_ANDROID_SERIAL
      process.env.GOLDIE_UDID = deviceId
      prepareSimulator(deviceId)
    }

    if (!values["skip-signin"]) {
      if (isAndroid) {
        execFileSync("adb", [
          "-s",
          deviceId,
          "shell",
          "cmd",
          "locale",
          "set-app-locales",
          cfg.bundleId,
          "--locales",
          "en-US",
        ])
      }
      const signIn = await runMaestro(deviceId, [flowPath(cfg, "sign-in")], {
        PASSWORD: storePassword(),
      })
      // why: Maestro's logs record every -e value, the password included.
      rmSync(signIn.out, { recursive: true, force: true })
      if (!signIn.ok) throw new Error(`Sign-in failed on ${deviceKey}`)
    }

    for (const locale of locales) {
      const { appleLocale, androidLocale } = APP_LANGUAGES[locale]
      const rawDir = join(cfg.outDir, "raw", deviceKey, locale)
      mkdirSync(rawDir, { recursive: true })
      const manifestFile = join(rawDir, "manifest.json")
      const manifest = existsSync(manifestFile)
        ? JSON.parse(readFileSync(manifestFile, "utf8"))
        : { device: deviceKey, udid: deviceId, screenshots: [], preview: null }
      const namePoints =
        deviceKey === "ipad-13"
          ? {
              NAME_AT_1: "29%,28%",
              NAME_AT_2: "76%,28%",
              NAME_AT_3: "24%,72%",
              NAME_AT_4: "76%,72%",
            }
          : {
              NAME_AT_1: "69%,28%",
              NAME_AT_2: "43%,28%",
              NAME_AT_3: "57%,72%",
              NAME_AT_4: "43%,72%",
            }
      const vars = { LANGUAGE: appleLocale.replace("_", "-"), LOCALE: appleLocale, ...namePoints }
      if (isAndroid) {
        execFileSync("adb", [
          "-s",
          deviceId,
          "shell",
          "cmd",
          "locale",
          "set-app-locales",
          cfg.bundleId,
          "--locales",
          androidLocale,
        ])
      }
      await restoreSeed()

      if (captureFlows.length) {
        console.log(
          `> ${deviceKey} ${locale}: ${captureFlows.map((entry) => entry.flow).join(", ")}`,
        )
        const {
          files: shots,
          out,
          ok: scenesOk,
        } = await runMaestro(
          deviceId,
          captureFlows.map((entry) => flowPath(cfg, entry.flow)),
          vars,
        )
        for (const entry of captureFlows) {
          for (const outputId of entry.outputs) {
            const shot = shots.get(`${outputId}.png`)
            if (shot) copyFileSync(shot, join(rawDir, `${outputId}.png`))
            else missing.push(`${deviceKey}/${locale}/${outputId}`)
          }
        }
        rmSync(out, { recursive: true, force: true })
        if (!scenesOk) missing.push(`${deviceKey}/${locale}: a scene flow failed`)
      }

      const allOutputs = V6_CAPTURE_FLOWS.flatMap((entry) => entry.outputs)
      manifest.screenshots = allOutputs
        .map((id) => ({ sceneId: id, file: join(rawDir, `${id}.png`) }))
        .filter((entry) => existsSync(entry.file))

      if (preview && spec.preview) {
        console.log(`> ${deviceKey} ${locale}: preview`)
        const {
          files: clips,
          out,
          ok: previewOk,
        } = await runMaestro(
          deviceId,
          preview.segments.map((segment: { flow: string }) => flowPath(cfg, segment.flow)),
          vars,
        )
        const recorded = preview.segments.map((segment: { id: string }) => {
          const clip = clips.get(`${segment.id}.mp4`)
          if (!clip) return undefined
          const file = join(rawDir, `${preview.id}-${segment.id}.mp4`)
          copyFileSync(clip, file)
          return { segmentId: segment.id, file, durationSeconds: seconds(file) }
        })
        rmSync(out, { recursive: true, force: true })
        if (recorded.every(Boolean)) manifest.preview = { sceneId: preview.id, clips: recorded }
        else missing.push(`${deviceKey}/${locale}/${preview.id}`)
        if (!previewOk) missing.push(`${deviceKey}/${locale}: the preview flow failed`)
      }

      manifest.capturedAt = new Date().toISOString()
      writeFileSync(manifestFile, JSON.stringify(manifest, null, 2))
    }
  }
} finally {
  table.close()
}
if (missing.length) {
  console.error(`Not captured or failed: ${missing.join(", ")}`)
  process.exitCode = 1
}
