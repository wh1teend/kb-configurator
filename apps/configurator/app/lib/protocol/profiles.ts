/** Fixed wiring metadata not queryable via the wire protocol. */
export const CHARYBDIS_PROFILES = {
  0x1833: { rows: 10, cols: 6, ledCount: 56, matrixLedCount: 58, encoderCount: 0, name: 'Charybdis (4x6)' },
  0x1834: { rows: 8, cols: 6, ledCount: 41, matrixLedCount: 42, encoderCount: 2, name: 'Charybdis Mini (3x6)' },
  0x1832: { rows: 8, cols: 5, ledCount: 36, matrixLedCount: 36, encoderCount: 2, name: 'Charybdis Nano (3x5)' },
  0x1835: { rows: 8, cols: 5, ledCount: 0, matrixLedCount: 0, encoderCount: 0, name: 'Dilemma (3x5+2)' },
  0x1836: { rows: 8, cols: 5, ledCount: 72, matrixLedCount: 72, encoderCount: 2, name: 'Dilemma (3x5+3)' },
  0x1837: { rows: 10, cols: 6, ledCount: undefined, matrixLedCount: 104, encoderCount: 2, name: 'Dilemma Max (4x6+4)' },
} as const satisfies Record<number, CharybdisProfile>

const dilemmaMaxProcyon = { ...CHARYBDIS_PROFILES[0x1837], ledCount: 104, name: 'Dilemma Max (4x6+4) Procyon' }
const dilemmaMaxCirque = { ...CHARYBDIS_PROFILES[0x1837], ledCount: 102 }

/** USB product IDs with built-in BastardKB hardware profiles. */
export type BastardKbProductId = keyof typeof CHARYBDIS_PROFILES

/** Fixed matrix, Argos LED stride, and encoder-map slot count for a supported board. */
export interface CharybdisProfile {
  readonly rows: number
  readonly cols: number
  /** Undefined when the Argos stride depends on an unconfirmed variant. */
  readonly ledCount: number | undefined
  readonly matrixLedCount: number
  readonly encoderCount: number
  readonly name: string
}

/** Look up the hardware profile after checking the USB vendor ID. */
export function charybdisProfile(productId: number, pointerType?: number): CharybdisProfile | undefined {
  if (productId === 0x1837 && pointerType === 1) return dilemmaMaxProcyon
  if (productId === 0x1837 && pointerType === 3) return dilemmaMaxCirque
  return CHARYBDIS_PROFILES[productId as BastardKbProductId]
}
