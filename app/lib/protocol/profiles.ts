/** USB product IDs of the two EC11 keyboard targets. */
export type CharybdisProductId = 0x1834 | 0x1832

/** Fixed wiring metadata not queryable via the wire protocol. */
export const CHARYBDIS_PROFILES = {
  0x1834: { rows: 8, cols: 6, ledCount: 41, name: 'Charybdis Mini (3x6)' },
  0x1832: { rows: 8, cols: 5, ledCount: 36, name: 'Charybdis Nano (3x5)' },
} as const

/** Fixed matrix and LED metadata for a supported Charybdis model. */
export type CharybdisProfile = (typeof CHARYBDIS_PROFILES)[CharybdisProductId]

/** Look up the supported board's matrix and Argos LED stride from its PID. */
export function charybdisProfile(productId: number): CharybdisProfile | undefined {
  return productId === 0x1834 || productId === 0x1832 ? CHARYBDIS_PROFILES[productId] : undefined
}
