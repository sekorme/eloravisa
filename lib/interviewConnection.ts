import type { LiveCallbacks, LiveServerMessage, Session } from "@google/genai"

export type LinkState = "online" | "weak" | "offline" | "reconnecting" | "paused" | "restored"
type Hooks = {
  dial: (handle: string | undefined, callbacks: LiveCallbacks) => Promise<Session>
  onMessage: (message: LiveServerMessage) => void
  onReady: (session: Session, resumed: boolean) => void
  onPause: () => void
  onState: (state: LinkState) => void
  onEnd: (unexpected: boolean) => void
  isEnding: () => boolean
}

type NetworkInfo = EventTarget & { effectiveType?: string; rtt?: number }

// A connection may own several sockets but only one paid Gemini session.
// Keep the credential and checkpoint handle in memory for this call only.
export function interviewConnection(hooks: Hooks) {
  const network = (navigator as Navigator & { connection?: NetworkInfo }).connection
  let handle: string | undefined
  let socket: Session | null = null
  let generation = 0
  let stopped = false
  let ready = false
  let started = false
  let failures = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let notice: ReturnType<typeof setTimeout> | undefined

  function quality() {
    if (!ready) return
    if (!navigator.onLine) return hooks.onState("offline")
    const weak = ["slow-2g", "2g"].includes(network?.effectiveType ?? "") || (network?.rtt ?? 0) >= 800
    hooks.onState(weak ? "weak" : "online")
  }

  function resetSocket() {
    generation++
    ready = false
    clearTimeout(timer)
    clearTimeout(notice)
    const old = socket
    socket = null
    old?.close()
  }

  function stop() {
    if (stopped) return
    stopped = true
    window.removeEventListener("offline", offline)
    window.removeEventListener("online", online)
    network?.removeEventListener("change", quality)
    resetSocket()
  }

  function lost() {
    if (stopped) return
    const closing = hooks.isEnding()
    resetSocket()
    hooks.onPause()
    if (closing || (started && !handle)) {
      stop()
      hooks.onEnd(!closing)
      return
    }
    if (!navigator.onLine) {
      hooks.onState("offline")
      return
    }
    if (failures >= 4) {
      hooks.onState("paused")
      return
    }
    hooks.onState("reconnecting")
    timer = setTimeout(dial, 1000 * 2 ** failures++)
  }

  function offline() {
    if (stopped || hooks.isEnding()) return
    // Keep the existing socket if possible until the browser confirms a drop.
    if (!ready) clearTimeout(timer)
    hooks.onState("offline")
  }

  function online() {
    if (stopped || hooks.isEnding()) return
    if (ready && !handle) return quality()
    failures = 0
    dial()
  }

  function dial() {
    if (stopped || hooks.isEnding()) return
    if (!navigator.onLine) return offline()
    resetSocket()
    hooks.onPause()
    if (started || failures) hooks.onState("reconnecting")
    const attempt = generation
    let setup = false
    function activate() {
      // connect() resolves at websocket open, before Gemini accepts the setup.
      if (attempt !== generation || !socket || !setup || ready) return
      clearTimeout(timer)
      ready = true
      const resumed = started
      started = true
      try {
        hooks.onReady(socket, resumed)
      } catch {
        // The socket can close between setup and sending the first cue.
        if (attempt === generation) lost()
        return
      }
      if (attempt !== generation) return
      if (resumed && navigator.onLine) {
        hooks.onState("restored")
        notice = setTimeout(quality, 4000)
      } else quality()
      // A socket which closes immediately after setup still counts as a failure.
      timer = setTimeout(() => { failures = 0 }, 10000)
    }
    const fail = () => { if (attempt === generation) lost() }
    timer = setTimeout(fail, 12000)
    hooks.dial(handle, {
      onmessage(message) {
        if (attempt !== generation) return
        const update = message.sessionResumptionUpdate
        if (update?.resumable && update.newHandle) handle = update.newHandle
        if (message.setupComplete) {
          setup = true
          activate()
        }
        if (message.goAway && navigator.onLine) hooks.onState("weak")
        if (ready) hooks.onMessage(message)
      },
      onerror: fail,
      onclose: fail,
    }).then((session) => {
      if (attempt !== generation) return session.close()
      socket = session
      activate()
    }).catch(fail)
  }

  window.addEventListener("offline", offline)
  window.addEventListener("online", online)
  network?.addEventListener("change", quality)
  return { start: dial, stop, retry: online, lost }
}
