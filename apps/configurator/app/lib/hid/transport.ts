import { RAW_HID_REPORT_ID, VIA_UNHANDLED } from '../../generated/protocol'
import { REPORT_SIZE, type HidDeviceLike, type HidInputReport } from './types'

/** State of this connection, which cannot recover from desync in place. */
export type HidTransportState = 'ready' | 'desynced' | 'closed'

/** A request's echoed prefix length and optional timeout in milliseconds. */
export interface HidRequestOptions {
  headerLength: number
  timeoutMs?: number
  /** One command-specific replacement byte accepted only in an FF reply, inside the echoed header. */
  unsupportedHeaderByte?: { index: number; value: number }
}

/** A matched firmware reply or the VIA unhandled response. */
export type HidReply = { kind: 'ok' | 'unsupported'; data: DataView }

/** The firmware did not reply before the deadline; reconnect before continuing. */
export class HidTimeoutError extends Error {
  constructor() {
    super('Keyboard request timed out. Reconnect before continuing.')
    this.name = 'HidTimeoutError'
  }
}

interface Pending {
  accept(data: DataView): boolean
  fail(error: unknown): void
}

/** A single request lane bound to an already-open Raw HID device. */
export class HidTransport {
  private currentState: HidTransportState = 'ready'
  private tail = Promise.resolve()
  private pending?: Pending
  private closing?: Promise<void>
  private readonly stateListeners = new Set<(state: HidTransportState) => void>()
  private readonly unsolicitedListeners = new Set<(data: DataView) => void>()

  constructor(private readonly device: HidDeviceLike, private readonly timeoutMs = 1000, private readonly reportSize = REPORT_SIZE) {
    if (!device.opened) throw new Error('Raw HID device is not open')
    device.addEventListener('inputreport', this.onInputReport)
  }

  get state(): HidTransportState { return this.currentState }

  onStateChange(listener: (state: HidTransportState) => void): () => void {
    this.stateListeners.add(listener)
    return () => { this.stateListeners.delete(listener) }
  }

  onUnsolicited(listener: (data: DataView) => void): () => void {
    this.unsolicitedListeners.add(listener)
    return () => { this.unsolicitedListeners.delete(listener) }
  }

  request(bytes: ArrayLike<number>, options: HidRequestOptions): Promise<HidReply> {
    if (options.headerLength === 0) return Promise.reject(new RangeError('A reply must have a nonempty header'))
    return this.enqueue(bytes, options.headerLength, options.timeoutMs ?? this.timeoutMs, options.unsupportedHeaderByte) as Promise<HidReply>
  }

  /** Queue a command that is known not to send any reply. */
  async send(bytes: ArrayLike<number>): Promise<void> {
    await this.enqueue(bytes, 0, this.timeoutMs)
  }

  close(): Promise<void> {
    if (this.closing) return this.closing
    this.closing = Promise.resolve().then(() => this.device.close())
    this.device.removeEventListener('inputreport', this.onInputReport)
    this.pending?.fail(new Error('Keyboard connection is closed'))
    this.setState('closed')
    this.stateListeners.clear()
    this.unsolicitedListeners.clear()
    return this.closing
  }

  private enqueue(bytes: ArrayLike<number>, headerLength: number, timeoutMs: number, unsupportedHeaderByte?: HidRequestOptions['unsupportedHeaderByte']): Promise<HidReply | undefined> {
    if (this.state !== 'ready') return Promise.reject(this.stateError())
    if (!Number.isInteger(headerLength) || headerLength < 0 || headerLength > bytes.length ||
        !Number.isInteger(bytes.length) || bytes.length < 1 || bytes.length > this.reportSize ||
        !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      return Promise.reject(new RangeError('Invalid HID packet, header length, or timeout'))
    }
    if (unsupportedHeaderByte && (!Number.isInteger(unsupportedHeaderByte.index) ||
      unsupportedHeaderByte.index < 1 || unsupportedHeaderByte.index >= headerLength ||
      !Number.isInteger(unsupportedHeaderByte.value) || unsupportedHeaderByte.value < 0 || unsupportedHeaderByte.value > 255)) {
      return Promise.reject(new RangeError('Invalid unsupported HID header byte'))
    }
    const report = new Uint8Array(this.reportSize)
    for (let i = 0; i < bytes.length; i++) {
      const byte = bytes[i]!
      if (!Number.isInteger(byte) || byte < 0 || byte > 255) return Promise.reject(new RangeError('Invalid HID byte'))
      report[i] = byte
    }
    const result = this.tail.then(() => this.exchange(report, headerLength, timeoutMs, unsupportedHeaderByte))
    this.tail = result.then(() => {}, () => {})
    return result
  }

  private exchange(report: Uint8Array<ArrayBuffer>, headerLength: number, timeoutMs: number, unsupportedHeaderByte?: HidRequestOptions['unsupportedHeaderByte']): Promise<HidReply | undefined> {
    if (this.state !== 'ready') return Promise.reject(this.stateError())
    return new Promise((resolve, reject) => {
      const finish = () => {
        clearTimeout(timer)
        this.pending = undefined
      }
      const fail = (error: unknown, desync = true) => {
        if (this.pending !== pending) return
        finish()
        reject(error)
        if (desync) this.setState('desynced')
      }
      const pending: Pending = {
        accept: (data) => {
          if (!headerLength || data.byteLength !== this.reportSize) return false
          const id = data.getUint8(0)
          if (id !== report[0] && id !== VIA_UNHANDLED) return false
          for (let i = 1; i < headerLength; i++) {
            const byte = data.getUint8(i)
            if (byte !== report[i] && !(id === VIA_UNHANDLED && i === unsupportedHeaderByte?.index && byte === unsupportedHeaderByte.value)) return false
          }
          finish()
          resolve({ kind: id === VIA_UNHANDLED ? 'unsupported' : 'ok', data })
          return true
        },
        fail: error => fail(error, false),
      }
      const timer = setTimeout(() => fail(new HidTimeoutError()), timeoutMs)
      this.pending = pending
      try {
        void this.device.sendReport(RAW_HID_REPORT_ID, report).then(() => {
          if (!headerLength && this.pending === pending) {
            finish()
            resolve(undefined)
          }
        }, error => fail(error))
      } catch (error) {
        fail(error)
      }
    })
  }

  private readonly onInputReport = ({ data }: HidInputReport) => {
    if (this.state !== 'ready' || this.pending?.accept(data)) return
    for (const listener of this.unsolicitedListeners) this.notify(listener, data)
  }

  private stateError(): Error {
    return new Error(this.state === 'desynced' ? 'Keyboard connection is desynced. Reconnect before continuing.' : 'Keyboard connection is closed')
  }

  private setState(state: HidTransportState) {
    this.currentState = state
    for (const listener of this.stateListeners) this.notify(listener, state)
  }

  private notify<T>(listener: (value: T) => void, value: T) {
    try {
      listener(value)
    } catch (error) {
      if (typeof reportError === 'function') reportError(error)
      else console.error(error)
    }
  }
}
