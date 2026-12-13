import {
  applyDevNetworkQuery,
  createDevNetworkWebSocket,
  getDevNetworkStatus,
  installDevNetworkFetch,
  isDevToolInfraUrl,
  releaseDevNetwork,
  resetDevNetwork,
  setDevNetworkOffline,
} from "./devNetwork"

class FakeWebSocket {
  static instances: FakeWebSocket[] = []
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3

  readonly CONNECTING = 0
  readonly OPEN = 1
  readonly CLOSING = 2
  readonly CLOSED = 3

  url: string
  protocol = ""
  bufferedAmount = 0
  extensions = ""
  binaryType: BinaryType = "blob"
  readyState = FakeWebSocket.OPEN
  sent: unknown[] = []
  closed = false

  onopen: WebSocket["onopen"] = null
  onclose: WebSocket["onclose"] = null
  onerror: WebSocket["onerror"] = null
  onmessage: WebSocket["onmessage"] = null

  constructor(url: string | URL) {
    this.url = String(url)
    FakeWebSocket.instances.push(this)
  }

  send(data: unknown) {
    this.sent.push(data)
  }

  close() {
    this.closed = true
    this.readyState = FakeWebSocket.CLOSED
    this.onclose?.call(this as unknown as WebSocket, { code: 1000 } as CloseEvent)
  }

  emitMessage(payload: Record<string, unknown>) {
    this.onmessage?.call(
      this as unknown as WebSocket,
      { data: JSON.stringify(payload) } as MessageEvent,
    )
  }

  addEventListener() {}
  removeEventListener() {}
  dispatchEvent() {
    return true
  }
}

describe("devNetwork", () => {
  beforeEach(() => {
    jest.spyOn(console, "info").mockImplementation(() => undefined)
    FakeWebSocket.instances = []
    resetDevNetwork()
  })

  afterEach(() => {
    resetDevNetwork()
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  it("identifies Metro and dev-infra URLs while keeping app/local-backend URLs shaped", () => {
    expect(isDevToolInfraUrl("http://localhost:8081/index.bundle?platform=ios")).toBe(true)
    expect(isDevToolInfraUrl("http://127.0.0.1:8081/symbolicate")).toBe(true)
    expect(isDevToolInfraUrl("http://127.0.0.1:8082/logs")).toBe(true)
    expect(isDevToolInfraUrl("blob:http://localhost:8081/abc")).toBe(true)

    expect(isDevToolInfraUrl("http://127.0.0.1:3210/api/query")).toBe(false)
    expect(isDevToolInfraUrl("https://api.scryfall.com/cards/search?q=bolt")).toBe(false)
    expect(isDevToolInfraUrl("https://real.convex.site/cards/sets.json")).toBe(false)
  })

  it("holds and releases Convex Transition messages FIFO while letting Ping pass through", () => {
    applyDevNetworkQuery("hold=events")
    const WrappedSocket = createDevNetworkWebSocket(FakeWebSocket as unknown as typeof WebSocket)
    const ws = new WrappedSocket("wss://example.convex.cloud/api/sync")
    const inner = FakeWebSocket.instances[0]
    const received: string[] = []
    ws.onmessage = (event) => {
      received.push(JSON.parse(String(event.data)).type)
    }

    ws.send(
      JSON.stringify({
        type: "ModifyQuerySet",
        modifications: [
          { type: "Add", queryId: 1, udfPath: "events:board" },
          { type: "Add", queryId: 2, udfPath: "decks:list" },
        ],
      }),
    )

    inner.emitMessage({ type: "Transition", modifications: [{ queryId: 2 }] })
    expect(received).toEqual(["Transition"])

    inner.emitMessage({ type: "Transition", modifications: [{ queryId: 1 }] })
    inner.emitMessage({ type: "Ping" })
    expect(received).toEqual(["Transition", "Ping"])
    expect(getDevNetworkStatus().heldCount).toBe(1)
    expect(getDevNetworkStatus().held[0].label).toBe("Transition(events:board)")

    inner.emitMessage({ type: "Transition", modifications: [{ queryId: 2 }] })
    expect(received).toEqual(["Transition", "Ping"])

    expect(releaseDevNetwork(1)).toBe(1)
    expect(received).toEqual(["Transition", "Ping", "Transition", "Transition"])
    expect(getDevNetworkStatus().heldCount).toBe(0)
  })

  it("delays and staggers Convex transitions by arrival deadline without accumulating", () => {
    jest.useFakeTimers()
    applyDevNetworkQuery("delay=200&stagger=100")
    const WrappedSocket = createDevNetworkWebSocket(FakeWebSocket as unknown as typeof WebSocket)
    const ws = new WrappedSocket("wss://example.convex.cloud/api/sync")
    const inner = FakeWebSocket.instances[0]
    const received: number[] = []
    ws.onmessage = (event) => {
      received.push(JSON.parse(String(event.data)).seq)
    }

    inner.emitMessage({ type: "Transition", seq: 1 })
    inner.emitMessage({ type: "Transition", seq: 2 })
    inner.emitMessage({ type: "Transition", seq: 3 })

    jest.advanceTimersByTime(199)
    expect(received).toEqual([])
    jest.advanceTimersByTime(1)
    expect(received).toEqual([1])

    jest.advanceTimersByTime(99)
    expect(received).toEqual([1])
    jest.advanceTimersByTime(1)
    expect(received).toEqual([1, 2])

    jest.advanceTimersByTime(99)
    expect(received).toEqual([1, 2])
    jest.advanceTimersByTime(1)
    expect(received).toEqual([1, 2, 3])
  })

  it("clears pending delay timers and drains queued Convex messages on reset", () => {
    jest.useFakeTimers()
    applyDevNetworkQuery("delay=30000")
    const WrappedSocket = createDevNetworkWebSocket(FakeWebSocket as unknown as typeof WebSocket)
    const ws = new WrappedSocket("wss://example.convex.cloud/api/sync")
    const inner = FakeWebSocket.instances[0]
    const received: number[] = []
    ws.onmessage = (event) => {
      received.push(JSON.parse(String(event.data)).seq)
    }

    inner.emitMessage({ type: "Transition", seq: 1 })
    inner.emitMessage({ type: "Transition", seq: 2 })
    expect(received).toEqual([])

    resetDevNetwork()
    expect(received).toEqual([1, 2])
  })

  it("closes active sockets and redirects new sockets when offline is toggled", () => {
    const WrappedSocket = createDevNetworkWebSocket(FakeWebSocket as unknown as typeof WebSocket)
    const first = new WrappedSocket("wss://example.convex.cloud/api/sync")
    const firstInner = FakeWebSocket.instances[0]
    expect(firstInner.url).toBe("wss://example.convex.cloud/api/sync")
    expect(first.readyState).toBe(FakeWebSocket.OPEN)

    setDevNetworkOffline(true)
    expect(firstInner.closed).toBe(true)

    new WrappedSocket("wss://example.convex.cloud/api/sync")
    expect(FakeWebSocket.instances[1].url).toBe("wss://convex.offline.invalid/api/sync")
  })

  it("shapes fetch responses for hold/release, offline, and simulated failures while skipping Metro", async () => {
    const mockBaseFetch = jest.fn(async (url: RequestInfo | URL) => ({
      ok: true,
      status: 200,
      url: String(url),
    }))
    const prevFetch = globalThis.fetch
    globalThis.fetch = mockBaseFetch as unknown as typeof globalThis.fetch
    const uninstall = installDevNetworkFetch()

    try {
      applyDevNetworkQuery("hold=fetch")

      await globalThis.fetch("http://127.0.0.1:8081/symbolicate")
      expect(getDevNetworkStatus().heldCount).toBe(0)

      let resolved = false
      const pending = globalThis.fetch("https://cdn.example.com/sets.json").then((res) => {
        resolved = true
        return res
      })
      await Promise.resolve()
      expect(resolved).toBe(false)
      expect(getDevNetworkStatus().heldCount).toBe(1)

      releaseDevNetwork(1)
      await pending
      expect(resolved).toBe(true)

      applyDevNetworkQuery("reset=1&fail=sets")
      await expect(globalThis.fetch("https://cdn.example.com/sets.json")).rejects.toThrow(
        "Network request failed",
      )
      await expect(globalThis.fetch("https://cdn.example.com/other.json")).resolves.toMatchObject({
        status: 200,
      })

      applyDevNetworkQuery("reset=1&offline=1")
      await expect(globalThis.fetch("https://cdn.example.com/other.json")).rejects.toThrow(
        "offline",
      )
    } finally {
      uninstall()
      globalThis.fetch = prevFetch
    }
  })

  it("rejects and removes a held fetch on abort even after the underlying fetch resolved", async () => {
    const mockBaseFetch = jest.fn(async () => ({ ok: true, status: 200 }))
    const prevFetch = globalThis.fetch
    globalThis.fetch = mockBaseFetch as unknown as typeof globalThis.fetch
    const uninstall = installDevNetworkFetch()

    try {
      applyDevNetworkQuery("hold=fetch")
      const controller = new AbortController()
      const pending = globalThis.fetch("https://cdn.example.com/sets.json", {
        signal: controller.signal,
      })
      await Promise.resolve()
      expect(getDevNetworkStatus().heldCount).toBe(1)

      controller.abort(new Error("caller aborted"))
      await expect(pending).rejects.toThrow("caller aborted")
      expect(getDevNetworkStatus().heldCount).toBe(0)
    } finally {
      uninstall()
      globalThis.fetch = prevFetch
    }
  })
})
