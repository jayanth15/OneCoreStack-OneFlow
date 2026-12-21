/** Display helpers for attachment/weeder low-stock rows on Stock Alerts. */

function clean(value: string | null | undefined): string {
  return (value ?? "").trim()
}

/** Prefer the description (the item's name) over the serial number. */
export function auxInventoryDisplayName(
  snNo: string | null | undefined,
  description: string | null | undefined,
  itemId: number,
): string {
  return clean(description) || clean(snNo) || `Item #${itemId}`
}

/** Only show the serial/code separately when it adds information beyond the name. */
export function auxInventoryDisplayCode(
  snNo: string | null | undefined,
  description: string | null | undefined,
): string | null {
  const sn = clean(snNo)
  const desc = clean(description)
  if (!sn || sn === desc) return null
  return sn
}
