const assert = require("node:assert/strict")
const test = require("node:test")

const {
  chatCompletionsUrl,
  chooseApiKey,
  chooseTransport,
  createOpenAiTranslator,
  usageSummary,
  englishNotes,
  flatten,
  prototypeKeys,
  unflatten,
  translationUnits,
  requiredKeys,
  staleUnits,
  editedUnits,
  lockEntry,
  noteFor,
  glossaryProblems,
  glossaryText,
  unitConcepts,
  orphanKeys,
  validateUnit,
  englishProblems,
} = require("./i18n.cjs")

const namespace = {
  back: "Back",
  seats: {
    waiting_one: "Waiting for {{count}} more player",
    waiting_other: "Waiting for {{count}} more players",
  },
  seatNumber: "Seat {{seat}}",
}
const english = flatten(namespace)
const units = translationUnits(english)
const locales = ["es", "fr", "hi", "ja", "ko"]
const glossaryWith = (seatTerms = {}) => ({
  rules: Object.fromEntries(locales.map((locale) => [locale, ["Keep it short."]])),
  terms: {
    seat: {
      en: ["seat"],
      ...Object.fromEntries(locales.map((l) => [l, `seat-${l}`])),
      ...seatTerms,
    },
  },
})
const glossary = glossaryWith({ ja: "席" })
const jaComplete = {
  "back": "戻る",
  "seats.waiting_other": "あと{{count}}人",
  "seatNumber": "席{{seat}}",
}
const lockFor = (entries, localeFlat, locale = "ja", terms = glossary) =>
  Object.fromEntries(
    [...entries.values()].map((unit) => [unit.id, lockEntry(unit, localeFlat, locale, terms)]),
  )
const ids = (list) => list.map((unit) => unit.id)

test("round-trips nested namespaces through dotted key paths", () => {
  assert.equal(english["seats.waiting_one"], "Waiting for {{count}} more player")
  assert.deepEqual(unflatten(english), namespace)
})

test("asks each locale for its own plural categories", () => {
  const waiting = units.get("seats.waiting")
  assert.deepEqual(requiredKeys(waiting, "fr"), [
    "seats.waiting_one",
    "seats.waiting_many",
    "seats.waiting_other",
  ])
  assert.deepEqual(requiredKeys(waiting, "ja"), ["seats.waiting_other"])
  assert.deepEqual(requiredKeys(units.get("back"), "ja"), ["back"])
})

test("marks units stale when English changes or the locale lacks a key", () => {
  const lock = lockFor(units, jaComplete)
  const state = { units, lock, localeFlat: jaComplete, locale: "ja", glossary }
  assert.deepEqual(staleUnits(state), [])

  const edited = translationUnits({ ...english, back: "Go back" })
  assert.deepEqual(ids(staleUnits({ ...state, units: edited })), ["back"])

  const { seatNumber: _, ...missingSeat } = jaComplete
  assert.deepEqual(ids(staleUnits({ ...state, localeFlat: missingSeat })), ["seatNumber"])
})

test("a glossary edit retranslates only the strings that mention it, in that language", () => {
  const state = { units, lock: lockFor(units, jaComplete), localeFlat: jaComplete, locale: "ja" }
  assert.deepEqual(ids(staleUnits({ ...state, glossary: glossaryWith({ ja: "座席" }) })), [
    "seatNumber",
  ])
  assert.deepEqual(
    ids(staleUnits({ ...state, glossary: glossaryWith({ ja: "席", ko: "좌석" }) })),
    [],
  )

  const rules = { ...glossary, rules: { ...glossary.rules, ja: ["Use です/ます."] } }
  assert.equal(staleUnits({ ...state, glossary: rules }).length, units.size)
})

test("catches a hand edit to a generated translation until English or the glossary changes", () => {
  const lock = lockFor(units, jaComplete)
  const handEdited = { ...jaComplete, back: "もどる" }
  const state = { units, lock, localeFlat: handEdited, locale: "ja", glossary }
  assert.deepEqual(ids(editedUnits(state)), ["back"])
  assert.deepEqual(staleUnits(state), [])

  const newEnglish = translationUnits({ ...english, back: "Go back" })
  assert.deepEqual(editedUnits({ ...state, units: newEnglish }), [])
  assert.deepEqual(ids(staleUnits({ ...state, units: newEnglish })), ["back"])
})

test("needs every concept to name English the copy uses and a term in every language", () => {
  const entries = [...units.values()]
  assert.deepEqual(glossaryProblems(glossary, entries, locales), [])

  const { ko: _, ...noKorean } = glossary.terms.seat
  const broken = {
    rules: { ...glossary.rules, hi: [], jp: ["Use です/ます."] },
    terms: {
      seat: { ...noKorean, en: ["seat", "chair"], ar: "مقعد" },
      bench: { ...glossary.terms.seat, en: [] },
      blank: { ...glossary.terms.seat, en: [" "] },
    },
    ja: { rules: [] },
  }
  assert.deepEqual(glossaryProblems(broken, entries, locales), [
    "glossary: ja belongs under rules or inside a term",
    "glossary: rules for hi must be a list of rules",
    "glossary: rules has jp, which is not a translated language",
    'glossary: "seat" lists "chair", which no English string uses',
    'glossary: "seat" has no ko term; write what the ko translations already use',
    'glossary: "seat" has ar, which is not a translated language',
    'glossary: "bench" lists no English words in en',
    'glossary: "blank" lists no English words in en',
  ])
  assert.deepEqual(glossaryProblems({ rules: glossary.rules }, entries, locales), [
    "glossary: needs a rules object and a terms object",
  ])
})

test("a glossary word matches whole words and their plain endings, not longer words", () => {
  const concepts = (text) =>
    unitConcepts(translationUnits({ label: text }).get("label"), {
      terms: { hero: { en: ["hero"] }, seat: { en: ["seat"] } },
    })
  assert.deepEqual(concepts("Heroes and seated players"), ["hero", "seat"])
  assert.deepEqual(concepts("Heroic Outlaw at the seatbelt"), [])
})

test("sends the translator only the glossary terms its strings mention", () => {
  const prompt = (keys) =>
    glossaryText(
      "ja",
      keys.map((key) => units.get(key)),
      glossary,
    )
  assert.match(prompt(["seatNumber"]), /- seat: 席/)
  assert.doesNotMatch(prompt(["back"]), /Glossary/)
  assert.match(prompt(["back"]), /Rules for ja:\n- Keep it short\./)
})

test("flags keys English no longer has, including plural forms the locale does not use", () => {
  const localeFlat = { "back": "戻る", "removed": "x", "seats.waiting_one": "あと1人" }
  assert.deepEqual(orphanKeys({ units, localeFlat, locale: "ja" }), [
    "removed",
    "seats.waiting_one",
  ])
})

test("rejects translations that drop, rename, or miss placeholders and plural forms", () => {
  const seat = units.get("seatNumber")
  assert.deepEqual(validateUnit(seat, { seatNumber: "Asiento {{seat}}" }, "es"), [])
  assert.deepEqual(validateUnit(seat, { seatNumber: "Asiento {{asiento}}" }, "es"), [
    "seatNumber: dropped {{seat}}",
    "seatNumber: introduced {{asiento}}",
  ])

  const waiting = units.get("seats.waiting")
  assert.deepEqual(
    validateUnit(
      waiting,
      { "seats.waiting_one": "Falta un jugador", "seats.waiting_other": "Faltan {{count}}" },
      "es",
    ),
    ["seats.waiting_many: missing translation"],
  )
})

test("rejects translations longer than a note's character limit", () => {
  const name = translationUnits(
    { name: "Scryve" },
    { name: [{ text: "At most 10 characters." }] },
  ).get("name")
  assert.deepEqual(validateUnit(name, { name: "Scryve Pro" }, "fr"), [])
  assert.deepEqual(validateUnit(name, { name: "Scryve : le compteur" }, "fr"), [
    "name: is 20 characters; the limit is 10",
  ])
})

test("rejects numbers typed into copy for languages that write their own digits", () => {
  const seats = translationUnits({
    seats_one: "{{count}} seat",
    seats_other: "{{count}} seats",
    bestOf: "Best of 3",
  })
  assert.deepEqual(
    validateUnit(
      seats.get("seats"),
      {
        seats_zero: "لا مقاعد",
        seats_one: "مقعد واحد",
        seats_two: "2 مقعدين",
        seats_few: "{{count}} مقاعد",
        seats_many: "{{count}} مقعدًا",
        seats_other: "{{count}} مقعد",
      },
      "ar",
    ),
    ["seats_two: typed the number 2; use a placeholder"],
  )
  assert.deepEqual(validateUnit(seats.get("seats"), { seats_other: "{{count}}席" }, "ja"), [])
  assert.deepEqual(validateUnit(seats.get("bestOf"), { bestOf: "الأفضل من ٣" }, "ar"), [])
  assert.deepEqual(validateUnit(seats.get("bestOf"), { bestOf: "الأفضل من 5" }, "ar"), [
    "bestOf: typed the number 5; use a placeholder",
  ])
  assert.deepEqual(validateUnit(seats.get("bestOf"), { bestOf: "Al mejor de 5" }, "es"), [])
})

test("treats a formatted placeholder such as {{delta, signed}} as its own placeholder", () => {
  const unit = translationUnits({ fromStart: "{{delta, signed}} from start" }).get("fromStart")
  assert.deepEqual(validateUnit(unit, { fromStart: "{{delta, signed}} desde el inicio" }, "es"), [])
  assert.deepEqual(validateUnit(unit, { fromStart: "{{delta}} desde el inicio" }, "es"), [
    "fromStart: dropped {{delta,signed}}",
    "fromStart: introduced {{delta}}",
  ])
})

test("lets a plural form say its number in words only when it covers one number", () => {
  const seats = translationUnits({ seats_one: "{{count}} seat", seats_other: "{{count}} seats" })
  const unit = seats.get("seats")
  assert.deepEqual(validateUnit(unit, { seats_one: "one seat", seats_other: "seats" }, "en"), [
    "seats_other: dropped {{count}}",
  ])
  assert.deepEqual(
    validateUnit(
      unit,
      { seats_one: "un siège", seats_many: "{{count}} sièges", seats_other: "{{count}} sièges" },
      "fr",
    ),
    ["seats_one: dropped {{count}}"],
  )
  assert.deepEqual(
    validateUnit(
      unit,
      {
        seats_zero: "لا مقاعد",
        seats_one: "مقعد واحد",
        seats_two: "مقعدان",
        seats_few: "مقاعد",
        seats_many: "مقعدًا",
        seats_other: "{{count}} مقعد",
      },
      "ar",
    ),
    ["seats_few: dropped {{count}}", "seats_many: dropped {{count}}"],
  )
})

test("rejects numbers and hand-built signs in English copy", () => {
  assert.deepEqual(englishProblems("last", "Last 7 days"), [
    "last: has the number 7; pass it as a placeholder",
  ])
  assert.deepEqual(englishProblems("dice", "Roll a d20 for 2HG or 2v2"), [])
  assert.deepEqual(englishProblems("hint", 'Use lines like "1 Sol Ring"'), [])
  assert.deepEqual(englishProblems("badge", "+{{cost}} or {{rate}}%"), [
    'badge: "+{{" builds a sign or percent by hand; use {{x, signed}} or {{x, percent}}',
    'badge: "}}%" builds a sign or percent by hand; use {{x, signed}} or {{x, percent}}',
  ])
  assert.deepEqual(englishProblems("badge", "{{cost, signed}} · {{share, percent}}"), [])
  assert.deepEqual(
    validateUnit(
      { id: "share", english: { share: "{{share, percent}}" } },
      { share: "{{share, percent}} %" },
      "fr",
    ),
    ['share: "}} %" builds a sign or percent by hand; use {{x, signed}} or {{x, percent}}'],
  )
})

test("flags keys that i18next would resolve to built-in object properties", () => {
  assert.deepEqual(
    prototypeKeys({ "life.valueOf": "x", "life.valueOutOf": "y", "toString": "z" }),
    ["life.valueOf", "toString"],
  )
})

test("sends comments above English keys as notes, and a changed note retranslates the key", () => {
  const source = `const ns = {
  // Pokémon only.
  prizes: {
    // Prize cards the player has taken.
    taken: "{{amount}} taken",
    left_one: "{{count}} left",
    left_other: "{{count}} left",
  },
  back: "Back",
}`
  const notes = englishNotes(source)

  const flat = { "prizes.taken": "{{amount}} taken", "back": "Back" }
  const before = translationUnits(flat)
  const after = translationUnits(flat, notes)
  assert.equal(after.get("prizes.taken").note, "Pokémon only. Prize cards the player has taken.")
  const sourceOf = (entries, key) => lockEntry(entries.get(key), {}, "ja", glossary).split(".")[0]
  assert.notEqual(sourceOf(after, "prizes.taken"), sourceOf(before, "prizes.taken"))
  assert.equal(sourceOf(after, "back"), sourceOf(before, "back"))
})

test("a note that starts with a language code goes only to that language", () => {
  const plain = `const ns = {
  // Pokémon only.
  taken: "{{amount}} taken",
}`
  const scoped = `const ns = {
  // Pokémon only.
  // ja: Use 獲得, not 取得.
  taken: "{{amount}} taken",
}`
  const flat = { taken: "{{amount}} taken" }
  const before = translationUnits(flat, englishNotes(plain)).get("taken")
  const after = translationUnits(flat, englishNotes(scoped)).get("taken")
  assert.equal(after.note, "Pokémon only.")
  assert.equal(noteFor(after, "ja"), "Pokémon only. Use 獲得, not 取得.")
  const sourceOf = (unit, locale) => lockEntry(unit, {}, locale, glossary).split(".")[0]
  assert.notEqual(sourceOf(after, "ja"), sourceOf(before, "ja"))
  assert.equal(sourceOf(after, "ko"), sourceOf(before, "ko"))
})

test("fails English left in a non-Latin language unless it is a kept name or the glossary keeps it", () => {
  const unit = translationUnits({ label: "Commander {{name}}" }).get("label")
  const names = {
    rules: {},
    terms: {
      "format names": {
        en: ["Commander"],
        ja: "Commander: コマンダー; Zombie Empire: Zombie Empire",
      },
    },
  }
  assert.deepEqual(validateUnit(unit, { label: "Commander {{name}}" }, "ja", names), [
    'label: left "Commander" in Latin script',
  ])
  assert.deepEqual(
    validateUnit(unit, { label: "Scryve コマンダー Zombie Empire HP {{name}}" }, "ja", names),
    [],
  )
  assert.deepEqual(validateUnit(unit, { label: "Commander {{name}}" }, "es", names), [])
})

test("rejects Latin words left in Japanese, Korean, and Hindi, and unmatched quotes", () => {
  const unit = translationUnits({ label: "Monarch {{name}}" }).get("label")
  assert.deepEqual(validateUnit(unit, { label: "monarch {{name}}" }, "ja"), [
    'label: left "monarch" in Latin script',
  ])
  assert.deepEqual(validateUnit(unit, { label: "모나크 없ANC수 {{name}}" }, "ko"), [
    "label: has Latin letters inside a word",
  ])
  assert.deepEqual(
    validateUnit(unit, { label: "統治者 Scryve「3 Ash Blossom」{{name}}" }, "ja"),
    [],
  )
  assert.deepEqual(validateUnit(unit, { label: "monarca {{name}}" }, "es"), [])
  assert.deepEqual(validateUnit(unit, { label: 'Monarca {{name}}"' }, "es"), [
    "label: has an unmatched quote",
  ])
})

test("sends the pool key only through ai-pool and the Console key only to Anthropic", () => {
  const keys = { readPoolKey: () => "pool", readConsoleKey: () => "console" }
  const pool = "https://ai-pool.example.ts.net"

  assert.equal(chooseApiKey({ ...keys, baseUrl: pool }), "pool")
  assert.equal(chooseApiKey({ ...keys, baseUrl: "https://api.anthropic.com" }), "console")
  assert.equal(chooseApiKey({ ...keys, baseUrl: undefined }), "console")
  assert.equal(chooseApiKey({ ...keys, baseUrl: pool, readPoolKey: () => undefined }), "console")
  assert.equal(chooseApiKey({ ...keys, apiKey: "explicit", baseUrl: pool }), "explicit")
})

test("never reads a key file the choice does not need", () => {
  const unreadable = () => {
    throw new Error("EACCES")
  }

  assert.equal(
    chooseApiKey({ apiKey: "explicit", readPoolKey: unreadable, readConsoleKey: unreadable }),
    "explicit",
  )
  assert.equal(
    chooseApiKey({
      baseUrl: "https://api.anthropic.com",
      readPoolKey: unreadable,
      readConsoleKey: () => "console",
    }),
    "console",
  )
})

test("keeps a glossary name in Latin script even when the name has a colon", () => {
  const glossary = {
    rules: {},
    terms: { game: { hi: "Magic: The Gathering: Magic: The Gathering (short: Magic)" } },
  }
  const unit = translationUnits({ games: "Works with Magic: The Gathering." }).get("games")
  assert.deepEqual(
    validateUnit(unit, { games: "Magic: The Gathering के साथ काम करता है।" }, "hi", glossary),
    [],
  )
  assert.deepEqual(
    validateUnit(unit, { games: "Magic: The Bathering के साथ काम करता है।" }, "hi", glossary),
    ['games: left "Bathering" in Latin script'],
  )
})

test("routes ai-pool and OpenAI-compatible endpoints to /v1/chat/completions with configurable model", () => {
  const pool = "https://ai-pool.example.ts.net"
  const keys = { readPoolKey: () => "pool-key", readConsoleKey: () => "console-key" }
  const unreadable = () => {
    throw new Error("should not be read")
  }

  assert.equal(chatCompletionsUrl(pool), "https://ai-pool.example.ts.net/v1/chat/completions")
  assert.equal(
    chatCompletionsUrl(`${pool}/v1/`),
    "https://ai-pool.example.ts.net/v1/chat/completions",
  )
  assert.equal(
    chatCompletionsUrl("https://gateway.example/v1?tenant=dev"),
    "https://gateway.example/v1/chat/completions?tenant=dev",
  )

  assert.deepEqual(
    chooseTransport({
      env: { ANTHROPIC_BASE_URL: pool, ANTHROPIC_API_KEY: "sk-ant-secret" },
      readPoolKey: keys.readPoolKey,
      readConsoleKey: unreadable,
    }),
    { kind: "openai", baseUrl: pool, apiKey: "pool-key", model: "gemini-4-hydrogen-low" },
  )

  assert.deepEqual(
    chooseTransport({
      env: { GOOGLE_GEMINI_BASE_URL: pool, I18N_MODEL: "gpt-6-luna" },
      readPoolKey: keys.readPoolKey,
      readConsoleKey: unreadable,
    }),
    { kind: "openai", baseUrl: pool, apiKey: "pool-key", model: "gpt-6-luna" },
  )

  assert.deepEqual(
    chooseTransport({
      env: {
        OPENAI_BASE_URL: "https://api.openai.com/v1",
        ANTHROPIC_API_KEY: "sk-ant-secret",
      },
      readPoolKey: unreadable,
      readConsoleKey: unreadable,
    }),
    {
      kind: "openai",
      baseUrl: "https://api.openai.com/v1",
      apiKey: undefined,
      model: "gpt-4o-mini",
    },
  )

  assert.deepEqual(
    chooseTransport({
      env: {
        OPENAI_BASE_URL: "https://custom-gateway.example/v1",
        OPENAI_API_KEY: "sk-openai",
      },
      readPoolKey: unreadable,
      readConsoleKey: unreadable,
    }),
    {
      kind: "openai",
      baseUrl: "https://custom-gateway.example/v1",
      apiKey: "sk-openai",
      model: "gpt-4o-mini",
    },
  )

  assert.deepEqual(
    chooseTransport({
      env: {
        ANTHROPIC_BASE_URL: "https://anthropic-proxy.example",
        ANTHROPIC_API_KEY: "sk-ant-proxy",
      },
      readPoolKey: unreadable,
      readConsoleKey: unreadable,
    }),
    {
      kind: "anthropic",
      baseUrl: "https://anthropic-proxy.example",
      apiKey: "sk-ant-proxy",
      model: "claude-sonnet-5-5",
    },
  )

  assert.deepEqual(
    chooseTransport({
      env: { ANTHROPIC_BASE_URL: "https://api.anthropic.com", I18N_MODEL: "claude-sonnet-5-5" },
      readPoolKey: unreadable,
      readConsoleKey: keys.readConsoleKey,
    }),
    {
      kind: "anthropic",
      baseUrl: "https://api.anthropic.com",
      apiKey: "console-key",
      model: "claude-sonnet-5-5",
    },
  )

  assert.deepEqual(
    chooseTransport({
      env: { I18N_BASE_URL: pool, OPENAI_API_KEY: "sk-openai-secret" },
      readPoolKey: keys.readPoolKey,
      readConsoleKey: unreadable,
    }),
    { kind: "openai", baseUrl: pool, apiKey: "pool-key", model: "gemini-4-hydrogen-low" },
  )

  assert.deepEqual(
    chooseTransport({
      env: {
        OPENAI_BASE_URL: "https://api.anthropic.com",
        ANTHROPIC_API_KEY: "sk-ant-secret",
        OPENAI_API_KEY: "sk-openai",
      },
      readPoolKey: unreadable,
      readConsoleKey: unreadable,
    }),
    {
      kind: "openai",
      baseUrl: "https://api.anthropic.com",
      apiKey: "sk-openai",
      model: "gpt-4o-mini",
    },
  )

  assert.deepEqual(
    chooseTransport({
      env: {
        I18N_BASE_URL: "https://gateway.example/v1",
        OPENAI_BASE_URL: "https://api.openai.com/v1",
        OPENAI_API_KEY: "sk-openai-secret",
      },
      readPoolKey: unreadable,
      readConsoleKey: unreadable,
    }),
    {
      kind: "openai",
      baseUrl: "https://gateway.example/v1",
      apiKey: undefined,
      model: "gpt-4o-mini",
    },
  )

  assert.equal(
    usageSummary("claude-sonnet-5-5", { input: 1000, output: 500 }),
    "1000 input + 500 output tokens, about $0.01",
  )
  assert.equal(
    usageSummary("gemini-4-hydrogen-low", { input: 1000, output: 500 }),
    "1000 input + 500 output tokens",
  )
  assert.equal(usageSummary("constructor", { input: 2, output: 3 }), "2 input + 3 output tokens")

  assert.deepEqual(
    chooseTransport({
      env: { GOOGLE_GEMINI_BASE_URL: "https://generativelanguage.googleapis.com" },
      readPoolKey: unreadable,
      readConsoleKey: keys.readConsoleKey,
    }),
    {
      kind: "anthropic",
      baseUrl: undefined,
      apiKey: "console-key",
      model: "claude-sonnet-5-5",
    },
  )

  assert.deepEqual(
    chooseTransport({
      env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:4141" },
      readPoolKey: unreadable,
      readConsoleKey: keys.readConsoleKey,
    }),
    {
      kind: "anthropic",
      baseUrl: undefined,
      apiKey: "console-key",
      model: "claude-sonnet-5-5",
    },
  )

  assert.deepEqual(
    chooseTransport({
      env: {
        ANTHROPIC_BASE_URL: "https://gateway.example",
        ANTHROPIC_AUTH_TOKEN: "gw-token",
      },
      readPoolKey: unreadable,
      readConsoleKey: unreadable,
    }),
    {
      kind: "anthropic",
      baseUrl: "https://gateway.example",
      apiKey: undefined,
      authToken: "gw-token",
      model: "claude-sonnet-5-5",
    },
  )

  assert.deepEqual(
    chooseTransport({
      env: { ANTHROPIC_AUTH_TOKEN: "stale-token" },
      readPoolKey: unreadable,
      readConsoleKey: keys.readConsoleKey,
    }),
    {
      kind: "anthropic",
      baseUrl: undefined,
      apiKey: "console-key",
      model: "claude-sonnet-5-5",
    },
  )
})

test("OpenAI-compatible translator sends strict json_schema and checks refusal and truncation", async () => {
  let captured
  const translator = createOpenAiTranslator({
    baseUrl: "https://ai-pool.example.ts.net",
    apiKey: "pool-key",
    model: "gemini-4-hydrogen-low",
    fetchImpl: async (url, init) => {
      captured = { url, headers: init.headers, body: JSON.parse(init.body) }
      return {
        ok: true,
        async json() {
          return {
            choices: [
              {
                finish_reason: "stop",
                message: {
                  content: JSON.stringify({ translations: [{ slot: "0", text: "戻る" }] }),
                },
              },
            ],
            usage: { prompt_tokens: 10, completion_tokens: 5 },
          }
        },
      }
    },
  })

  const raw = await translator.request({
    system: "sys",
    user: "usr",
    locale: "ja",
    namespace: "connected",
  })
  assert.equal(captured.url, "https://ai-pool.example.ts.net/v1/chat/completions")
  assert.equal(captured.headers.authorization, "Bearer pool-key")
  assert.equal(captured.body.model, "gemini-4-hydrogen-low")
  assert.equal(captured.body.response_format.type, "json_schema")
  assert.equal(captured.body.response_format.json_schema.strict, true)
  assert.deepEqual(JSON.parse(raw), { translations: [{ slot: "0", text: "戻る" }] })

  const truncated = createOpenAiTranslator({
    baseUrl: "https://ai-pool.example.ts.net",
    apiKey: "pool-key",
    model: "gemini-4-hydrogen-low",
    fetchImpl: async () => ({
      ok: true,
      async json() {
        return { choices: [{ finish_reason: "length", message: { content: "{" } }] }
      },
    }),
  })
  await assert.rejects(
    truncated.request({ system: "sys", user: "usr", locale: "ja", namespace: "connected" }),
    /response was cut off/,
  )
})
