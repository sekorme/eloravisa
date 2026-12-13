import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { LiveCallbacks, LiveServerMessage, Session } from "@google/genai"
import { interviewConnection } from "./interviewConnection"

function fixture() {
  const sockets: LiveCallbacks[] = []
  const browser = new EventTarget()
  const network = Object.assign(new EventTarget(), { rtt: 100 })
  const device = { onLine: true, connection: network }
  vi.stubGlobal("navigator", device)
  vi.stubGlobal("window", browser)
  const dial = vi.fn(async (_handle: string | undefined, callbacks: LiveCallbacks) => {
    sockets.push(callbacks)
    return { close: vi.fn() } as unknown as Session
  })
  const hooks = {
    dial, onReady: vi.fn(), onState: vi.fn(), onEnd: vi.fn(), onPause: vi.fn(),
    isEnding: vi.fn(() => false), onMessage: vi.fn(),
  }
  const call = interviewConnection(hooks)
  call.start()
  const message = (data: Partial<LiveServerMessage>, socket = sockets.at(-1)!) =>
    socket.onmessage(data as LiveServerMessage)
  const close = (socket = sockets.at(-1)!) => socket.onclose?.({} as CloseEvent)
  const open = async () => {
    message({ setupComplete: {} })
    await Promise.resolve()
  }
  return { hooks, sockets, device, network, browser, open, message, close, call }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe("live interview recovery", () => {
  it("keeps the offline notice when the restored notice expires", async () => {
    const f = fixture()
    await f.open()
    f.message({ sessionResumptionUpdate: { resumable: true, newHandle: "point" } })
    f.close()
    await vi.advanceTimersByTimeAsync(1000)
    await f.open()
    f.device.onLine = false
    f.browser.dispatchEvent(new Event("offline"))
    await vi.advanceTimersByTimeAsync(4000)
    f.network.dispatchEvent(new Event("change"))
    expect(f.hooks.onState).toHaveBeenLastCalledWith("offline")
    f.call.stop()
  })

  it("retries if sending the resume cue fails after setup", async () => {
    const f = fixture()
    await f.open()
    f.message({ sessionResumptionUpdate: { resumable: true, newHandle: "point" } })
    f.close()
    await vi.advanceTimersByTimeAsync(1000)
    f.hooks.onReady.mockImplementationOnce(() => { throw new Error("socket closed") })
    await f.open()
    expect(f.hooks.onState).toHaveBeenLastCalledWith("reconnecting")
    await vi.advanceTimersByTimeAsync(2000)
    expect(f.hooks.dial.mock.calls[2][0]).toBe("point")
    f.call.stop()
  })

  it("waits for setup and resumes the same session using the latest usable handle", async () => {
    const f = fixture()
    await Promise.resolve()
    expect(f.hooks.onReady).not.toHaveBeenCalled()
    await f.open()
    f.message({ sessionResumptionUpdate: { resumable: true, newHandle: "point1" } })
    f.message({ sessionResumptionUpdate: { resumable: true, newHandle: "point2" } })
    f.message({ sessionResumptionUpdate: { resumable: false } })
    f.close()
    f.close()
    await vi.advanceTimersByTimeAsync(1000)
    expect(f.hooks.dial.mock.calls.map(([handle]) => handle)).toEqual([undefined, "point2"])
    await f.open()
    f.close(f.sockets[0])
    f.message({ serverContent: { turnComplete: true } }, f.sockets[0])
    expect(f.hooks.onReady.mock.calls.map(([, resumed]) => resumed)).toEqual([false, true])
    expect(f.hooks.onState).toHaveBeenLastCalledWith("restored")
    expect(f.hooks.onEnd).not.toHaveBeenCalled()
    expect(f.hooks.onMessage).not.toHaveBeenCalledWith({ serverContent: { turnComplete: true } })
  })

  it("warns about a weak connection and waits for network recovery without spending attempts", async () => {
    const f = fixture()
    await f.open()
    f.network.rtt = 1000
    f.network.dispatchEvent(new Event("change"))
    expect(f.hooks.onState).toHaveBeenLastCalledWith("weak")
    f.message({ sessionResumptionUpdate: { resumable: true, newHandle: "point" } })
    f.device.onLine = false
    f.browser.dispatchEvent(new Event("offline"))
    f.close()
    await vi.advanceTimersByTimeAsync(60000)
    expect(f.hooks.dial).toHaveBeenCalledTimes(1)
    expect(f.hooks.onState).toHaveBeenLastCalledWith("offline")
    f.device.onLine = true
    f.browser.dispatchEvent(new Event("online"))
    expect(f.hooks.dial.mock.calls[1][0]).toBe("point")
  })

  it("bounds automatic retries, permits manual recovery and stops on hangup", async () => {
    const f = fixture()
    await f.open()
    f.message({ sessionResumptionUpdate: { resumable: true, newHandle: "last" } })
    f.close()
    await vi.advanceTimersByTimeAsync(80000)
    expect(f.hooks.dial).toHaveBeenCalledTimes(5)
    expect(f.hooks.onState).toHaveBeenLastCalledWith("paused")
    f.call.retry()
    expect(f.hooks.dial.mock.calls[5][0]).toBe("last")
    f.call.stop()
    f.close()
    f.browser.dispatchEvent(new Event("online"))
    await vi.advanceTimersByTimeAsync(80000)
    expect(f.hooks.dial).toHaveBeenCalledTimes(6)
  })

  it.each([true, false])("never starts a second interview on close (ending %s)", async (ending) => {
    const f = fixture()
    await f.open()
    f.hooks.isEnding.mockReturnValue(ending)
    if (ending) f.message({ sessionResumptionUpdate: { resumable: true, newHandle: "last" } })
    f.close()
    await vi.advanceTimersByTimeAsync(80000)
    expect(f.hooks.onEnd).toHaveBeenCalledWith(!ending)
    expect(f.hooks.dial).toHaveBeenCalledTimes(1)
  })
})
