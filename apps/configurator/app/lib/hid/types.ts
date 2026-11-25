/** The input report fields the transport reads. */
export interface HidInputReport { data: DataView }

/** The subset of WebHID used by the configurator and simulated keyboard. */
export interface HidDeviceLike {
  readonly opened: boolean
  readonly vendorId: number
  readonly productId: number
  readonly productName: string
  open(): Promise<void>
  close(): Promise<void>
  sendReport(reportId: number, data: BufferSource): Promise<void>
  addEventListener(type: 'inputreport', listener: (event: HidInputReport) => void): void
  removeEventListener(type: 'inputreport', listener: (event: HidInputReport) => void): void
}

/** Fixed data payload size for QMK Raw HID. */
export { REPORT_SIZE } from '../../generated/protocol'
