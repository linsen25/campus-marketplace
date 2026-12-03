/** Dates are Toronto calendar days, not timestamps or shipment events. */
export function torontoCalendarDay(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now)
  const part = (kind: string) => parts.find(p => p.type === kind)?.value || ''
  return `${part('year')}-${part('month')}-${part('day')}`
}
export function validDeliveryDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) || value < '0001-01-01') return false
  const d = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value
}
export function deliveryDateError(dispatch: string, arrival: string, now = new Date()): string {
  if (!validDeliveryDate(dispatch) || !validDeliveryDate(arrival)) return 'Choose both delivery dates.'
  if (dispatch < torontoCalendarDay(now)) return 'Dispatch date cannot be in the past (Toronto).'
  if (arrival < dispatch) return 'Estimated arrival cannot be before dispatch.'
  return ''
}
export function calendarPickerDate(value: string): Date | undefined {
  if (!validDeliveryDate(value)) return undefined
  const [year, month, day] = value.split('-').map(Number)
  const d = new Date(2000, 0, 1)
  d.setFullYear(year, month - 1, day)
  return d
}
export function calendarPickerValue(value?: Date): string {
  return value ? `${String(value.getFullYear()).padStart(4,'0')}-${String(value.getMonth()+1).padStart(2,'0')}-${String(value.getDate()).padStart(2,'0')}` : ''
}
export function displayDeliveryDate(value?: string): string {
  return validDeliveryDate(value) ? new Intl.DateTimeFormat('en-CA', { timeZone:'UTC', dateStyle:'medium' }).format(new Date(`${value}T00:00:00Z`)) : 'Not recorded'
}
