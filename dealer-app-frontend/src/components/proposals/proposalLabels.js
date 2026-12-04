// Labels for customer proposals (see the backend's proposalService.js).

export const PROPOSAL_STATUS_LABELS = Object.freeze({
  draft: 'Draft',
  sent: 'Sent',
  accepted: 'Accepted',
  installed: 'Installed',
  rejected: 'Rejected',
  expired: 'Expired',
  cancelled: 'Cancelled',
})

// The main path shown on the stepper. Rejected, expired and cancelled end it early.
export const PROPOSAL_STEPS = ['draft', 'sent', 'accepted', 'installed']

export const CUSTOMER_TYPE_LABELS = Object.freeze({ residential: 'Residential', commercial: 'Commercial' })

export const proposalStatusLabel = (status) => PROPOSAL_STATUS_LABELS[status] ?? status

// Days until a date, rounded up (0 = today or past).
export const daysLeft = (date, now = new Date()) => Math.max(0, Math.ceil((new Date(date) - now) / 86400000))

// 'YYYY-MM-DD' of a local date.
export const isoDay = (date = new Date()) => {
  const d = new Date(date)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
