import CloseIcon from '@mui/icons-material/Close'
import LocalShippingOutlined from '@mui/icons-material/LocalShippingOutlined'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Drawer from '@mui/material/Drawer'
import IconButton from '@mui/material/IconButton'
import InputAdornment from '@mui/material/InputAdornment'
import Stack from '@mui/material/Stack'
import Table from '@mui/material/Table'
import TableBody from '@mui/material/TableBody'
import TableCell from '@mui/material/TableCell'
import TableHead from '@mui/material/TableHead'
import TableRow from '@mui/material/TableRow'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import { useEffect, useState } from 'react'
import AsyncContent from '@/components/patterns/AsyncContent'
import { REJECTION_REASONS } from '@/components/orders/orderLabels'
import StatusChip from '@/components/ui/StatusChip'
import { formatCurrency, formatDate } from '@/lib/format'
import { approveOrder, getNetworkOrder, rejectOrder } from '@/services/dataService'
import ProductImage from '@/components/ui/ProductImage'

const MIN_REASON = 3
const MAX_QTY = 500
const MAX_PRICE = 1000000
// Quick delivery choices, in days from today.
const DELIVERY_DAYS = [5, 7, 15, 30]
// Local date 'YYYY-MM-DD', `days` from today.
const dayFromToday = (days) => {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
// 'YYYY-MM-DD' -> "Wed, 9 Dec 2026"
const longDay = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
const daysUntil = (iso) => Math.round((new Date(`${iso}T12:00:00`) - new Date(`${dayFromToday(0)}T12:00:00`)) / 86400000)

// One-click notes for the dealer; the order desk can edit the text.
const QUOTE_NOTES = [
  'Low stock: sending the units we have now.',
  'Remaining units will ship next month.',
  'Special price for this order.',
  'Price updated to the current list price.',
]
// Status names from the order desk's point of view.
const DESK_LABELS = {
  submitted: 'Waiting for approval',
  approved: 'Quoted',
  accepted: 'Accepted by dealer',
  declined: 'Declined by dealer',
  rejected: 'Rejected',
  fulfilled: 'Accepted by dealer', // older orders; the flow now ends at Accepted
}

/**
 * Manufacturer's view of one dealer order: dealer, customer, lines and total,
 * with Approve and Reject (a reason is required and shown to the dealer).
 * Give it `key={orderId}` so each order starts with a fresh panel.
 * onDecided(order) after an approval or rejection.
 */
export default function ApprovalDrawer({ orderId, onClose, onDecided }) {
  const [state, setState] = useState({ order: null, loading: Boolean(orderId), error: null })
  const [busy, setBusy] = useState(null) // 'approve' | 'reject' while saving
  const [actionError, setActionError] = useState(null)
  const [rejecting, setRejecting] = useState(false)
  const [quoting, setQuoting] = useState(false)
  const [note, setNote] = useState('') // message for the dealer with the quote
  const [delivery, setDelivery] = useState('') // 'YYYY-MM-DD', required to send the quote
  const [reason, setReason] = useState('')

  // Quantity and price per line, editable while the order waits for approval
  // (kept as typed text; checked before sending).
  const [edits, setEdits] = useState({})

  useEffect(() => {
    if (!orderId) return undefined
    let cancelled = false
    getNetworkOrder(orderId)
      .then((order) => {
        if (cancelled) return
        setState({ order, loading: false, error: null })
        setEdits(
          Object.fromEntries(
            order.items.map((item) => [item.id, { quantity: String(item.quantity), price: String(item.product.unitPrice ?? item.unitPrice) }]),
          ),
        )
      })
      .catch((error) => !cancelled && setState({ order: null, loading: false, error }))
    return () => {
      cancelled = true
    }
  }, [orderId])

  const { order } = state
  const editable = order?.status === 'submitted'

  const lineOf = (item) => {
    const edit = edits[item.id]
    if (!editable || !edit) return { quantity: item.quantity, price: item.unitPrice, qtyOk: true, priceOk: true }
    const quantity = Number(edit.quantity)
    const price = Number(edit.price)
    return {
      quantity,
      price,
      qtyOk: edit.quantity.trim() !== '' && Number.isInteger(quantity) && quantity >= 1 && quantity <= MAX_QTY,
      priceOk: edit.price.trim() !== '' && Number.isFinite(price) && price > 0 && price <= MAX_PRICE,
    }
  }
  const lines = order ? order.items.map((item) => ({ item, ...lineOf(item) })) : []
  const linesOk = lines.every((l) => l.qtyOk && l.priceOk)
  const total = editable ? lines.reduce((sum, l) => sum + (l.qtyOk && l.priceOk ? l.quantity * l.price : 0), 0) : order?.total
  const setEdit = (id, field, value) => {
    setEdits((prev) => ({ ...prev, [id]: { ...prev[id], [field]: value } }))
    setActionError(null)
  }

  // Approve opens the quote preview first; the quote is sent from there.
  const openQuote = () => {
    if (!linesOk) {
      setActionError(`Check the quantities (1 to ${MAX_QTY}) and prices (more than $0).`)
      return
    }
    setActionError(null)
    setQuoting(true)
  }
  const askedTotal = order ? order.items.reduce((sum, item) => sum + item.quantity * (item.product.unitPrice ?? item.unitPrice), 0) : 0
  const changedLines = lines.filter((l) => l.quantity !== l.item.quantity || Math.abs(l.price - (l.item.product.unitPrice ?? l.item.unitPrice)) >= 0.005)

  const deliveryOk = Boolean(delivery) && delivery >= dayFromToday(0) && delivery <= dayFromToday(365)

  const decide = async (kind) => {
    if (kind === 'approve' && !deliveryOk) {
      setActionError('Choose the expected delivery date (today up to one year ahead).')
      return
    }
    setBusy(kind)
    setActionError(null)
    try {
      const updated =
        kind === 'approve'
          ? await approveOrder(
              order.id,
              lines.map((l) => ({ id: l.item.id, quantity: l.quantity, unitPrice: Math.round(l.price * 100) / 100 })),
              note.trim() || undefined,
              delivery,
            )
          : await rejectOrder(order.id, reason.trim())
      setState({ order: updated, loading: false, error: null })
      setRejecting(false)
      setQuoting(false)
      onDecided(updated)
    } catch (e) {
      setActionError(e.message)
    } finally {
      setBusy(null)
    }
  }

  const reasonOk = reason.trim().length >= MIN_REASON

  return (
    <Drawer
      anchor="right"
      open={Boolean(orderId)}
      onClose={busy ? undefined : onClose}
      slotProps={{ paper: { sx: { width: { xs: '100%', sm: 600 } } } }}
    >
      <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', px: 3, py: 2, borderBottom: 1, borderColor: 'divider' }}>
        <Box>
          <Typography variant="body2" color="text.secondary">
            {order ? `Order from ${order.dealer.name}` : 'Loading'}
          </Typography>
          <Typography component="h2" sx={{ fontSize: 24, fontWeight: 700 }}>
            {orderId}
          </Typography>
        </Box>
        <IconButton aria-label="Close" onClick={onClose} disabled={Boolean(busy)}>
          <CloseIcon />
        </IconButton>
      </Stack>

      <Box sx={{ p: 3, overflowY: 'auto', flexGrow: 1 }}>
        <AsyncContent loading={state.loading} error={state.error}>
          {order && (
            <Stack spacing={3}>
              <Stack direction="row" spacing={2} sx={{ alignItems: 'center', flexWrap: 'wrap', rowGap: 1 }}>
                <StatusChip status={order.status} label={DESK_LABELS[order.status]} size="medium" />
                <Typography color="text.secondary">Sent {formatDate(order.createdAt)}</Typography>
              </Stack>

              {order.status === 'approved' && (
                <Alert severity="success">
                  Quote sent by {order.reviewedBy?.name ?? 'the order desk'}
                  {order.reviewedAt ? ` on ${formatDate(order.reviewedAt)}` : ''}. Waiting for the dealer to accept.
                </Alert>
              )}
              {order.expectedDelivery && order.status !== 'submitted' && (
                <Alert severity="info" icon={<LocalShippingOutlined />}>
                  <strong>Expected delivery:</strong> {formatDate(order.expectedDelivery)}
                </Alert>
              )}
              {order.quoteNote && order.status !== 'submitted' && (
                <Alert severity="info" icon={false}>
                  <strong>Note to dealer:</strong> {order.quoteNote}
                </Alert>
              )}
              {order.status === 'accepted' && (
                <Alert severity="success">
                  Accepted by {order.dealerRespondedBy?.name ?? 'the dealer'}
                  {order.dealerRespondedAt ? ` on ${formatDate(order.dealerRespondedAt)}` : ''}.
                </Alert>
              )}
              {order.status === 'declined' && (
                <Alert severity="error">
                  Declined by {order.dealerRespondedBy?.name ?? 'the dealer'}
                  {order.dealerRespondedAt ? ` on ${formatDate(order.dealerRespondedAt)}` : ''}. Reason: {order.declineReason}
                </Alert>
              )}
              {order.status === 'rejected' && (
                <Alert severity="error">
                  Rejected by {order.reviewedBy?.name ?? 'the order desk'}
                  {order.reviewedAt ? ` on ${formatDate(order.reviewedAt)}` : ''}. Reason: {order.rejectionReason}
                </Alert>
              )}

              <Box>
                <Typography variant="body2" color="text.secondary">
                  Dealer
                </Typography>
                <Typography sx={{ fontWeight: 700, fontSize: 17 }}>{order.dealer.name}</Typography>
                <Typography color="text.secondary">
                  {order.dealer.tier} Tier · {order.dealer.city}, {order.dealer.state}
                </Typography>
                {order.createdBy && (
                  <Typography variant="body2" color="text.secondary">
                    Sent by {order.createdBy.name}
                  </Typography>
                )}
              </Box>

              <Box sx={{ overflowX: 'auto' }}>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell sx={{ fontWeight: 600 }}>Product</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 600 }}>
                        Qty
                      </TableCell>
                      <TableCell align="right" sx={{ fontWeight: 600 }}>
                        Price
                      </TableCell>
                      <TableCell align="right" sx={{ fontWeight: 600 }}>
                        Amount
                      </TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {lines.map(({ item, quantity, price, qtyOk, priceOk }) => {
                      const asked = item.quantity
                      const catalogue = item.product.unitPrice
                      return (
                        <TableRow key={item.id}>
                          <TableCell>
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                              <ProductImage product={item.product} size={36} />
                              <Box>
                                <Typography sx={{ fontWeight: 600, fontSize: 14 }}>{item.product.sku}</Typography>
                                <Typography variant="body2" color="text.secondary">
                                  {item.product.name}
                                </Typography>
                              </Box>
                            </Box>
                          </TableCell>
                          {editable ? (
                            <>
                              <TableCell align="right" sx={{ width: 96 }}>
                                <TextField
                                  size="small"
                                  type="number"
                                  value={edits[item.id]?.quantity ?? ''}
                                  onChange={(e) => setEdit(item.id, 'quantity', e.target.value)}
                                  error={!qtyOk}
                                  disabled={Boolean(busy)}
                                  helperText={qtyOk && quantity !== asked ? `Asked ${asked}` : ' '}
                                  slotProps={{
                                    htmlInput: { min: 1, max: MAX_QTY, step: 1, 'aria-label': `Quantity of ${item.product.sku}`, style: { textAlign: 'right' } },
                                    formHelperText: { sx: { mx: 0, textAlign: 'right', whiteSpace: 'nowrap' } },
                                  }}
                                />
                              </TableCell>
                              <TableCell align="right" sx={{ width: 140 }}>
                                <TextField
                                  size="small"
                                  type="number"
                                  value={edits[item.id]?.price ?? ''}
                                  onChange={(e) => setEdit(item.id, 'price', e.target.value)}
                                  error={!priceOk}
                                  disabled={Boolean(busy)}
                                  helperText={priceOk && catalogue != null && Math.abs(price - catalogue) >= 0.005 ? `List ${formatCurrency(catalogue, { decimals: 2 })}` : ' '}
                                  slotProps={{
                                    input: { startAdornment: <InputAdornment position="start">$</InputAdornment> },
                                    htmlInput: { min: 0.01, step: 0.01, 'aria-label': `Price of ${item.product.sku}`, style: { textAlign: 'right' } },
                                    formHelperText: { sx: { mx: 0, textAlign: 'right', whiteSpace: 'nowrap' } },
                                  }}
                                />
                              </TableCell>
                            </>
                          ) : (
                            <>
                              <TableCell align="right">{quantity}</TableCell>
                              <TableCell align="right">{formatCurrency(price, { decimals: 2 })}</TableCell>
                            </>
                          )}
                          <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                            {qtyOk && priceOk ? formatCurrency(quantity * price, { decimals: 2 }) : '—'}
                          </TableCell>
                        </TableRow>
                      )
                    })}
                    <TableRow>
                      <TableCell colSpan={3} sx={{ fontWeight: 700, borderBottom: 0 }}>
                        Total
                      </TableCell>
                      <TableCell align="right" sx={{ fontWeight: 700, fontSize: 18, borderBottom: 0 }}>
                        {formatCurrency(total, { decimals: 2 })}
                      </TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </Box>

              {order.status === 'submitted' && (
                <Typography variant="body2" color="text.secondary">
                  You can change the quantity and price of each line. Approving sends the dealer a quote with these values.
                </Typography>
              )}
              {actionError && <Alert severity="error">{actionError}</Alert>}
            </Stack>
          )}
        </AsyncContent>
      </Box>

      {order?.status === 'submitted' && (
        <Stack direction="row" spacing={1.5} sx={{ px: 3, py: 2, borderTop: 1, borderColor: 'divider', justifyContent: 'flex-end' }}>
          <Button variant="outlined" color="error" size="large" onClick={() => setRejecting(true)} disabled={Boolean(busy)}>
            Reject
          </Button>
          <Button variant="contained" size="large" onClick={openQuote} disabled={Boolean(busy)}>
            Approve & send quote
          </Button>
        </Stack>
      )}

      <Dialog open={quoting} onClose={busy ? undefined : () => setQuoting(false)} maxWidth="sm" fullWidth aria-labelledby="quote-title">
        <DialogTitle id="quote-title" sx={{ fontWeight: 700 }}>
          Send quote to {order?.dealer.name}?
        </DialogTitle>
        <DialogContent dividers>
          {changedLines.length > 0 ? (
            <Alert severity="warning" sx={{ mb: 2 }}>
              {changedLines.length === 1 ? '1 line differs' : `${changedLines.length} lines differ`} from what the dealer asked. The dealer will see
              the new values and can accept or decline.
            </Alert>
          ) : (
            <Alert severity="info" sx={{ mb: 2 }}>
              Same quantities as the dealer asked, at list prices.
            </Alert>
          )}
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell sx={{ fontWeight: 600 }}>Product</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600 }}>
                    Asked
                  </TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600 }}>
                    Quoted
                  </TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600 }}>
                    Price
                  </TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600 }}>
                    Amount
                  </TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {lines.map(({ item, quantity, price }) => {
                  const list = item.product.unitPrice ?? item.unitPrice
                  const qtyChanged = quantity !== item.quantity
                  const priceChanged = Math.abs(price - list) >= 0.005
                  const changedSx = { color: 'warning.dark', fontWeight: 700 }
                  return (
                    <TableRow key={item.id}>
                      <TableCell>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                          <ProductImage product={item.product} size={32} />
                          <Box>
                            <Typography sx={{ fontWeight: 600, fontSize: 14 }}>{item.product.sku}</Typography>
                            <Typography variant="caption" color="text.secondary">
                              {item.product.name}
                            </Typography>
                          </Box>
                        </Box>
                      </TableCell>
                      <TableCell align="right">{item.quantity}</TableCell>
                      <TableCell align="right" sx={qtyChanged ? changedSx : undefined}>
                        {quantity}
                        {qtyChanged && (
                          <Typography variant="caption" sx={{ display: 'block', whiteSpace: 'nowrap' }}>
                            {quantity < item.quantity ? `${item.quantity - quantity} short` : `${quantity - item.quantity} more`}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap', ...(priceChanged && changedSx) }}>
                        {formatCurrency(price, { decimals: 2 })}
                        {priceChanged && (
                          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', textDecoration: 'line-through' }}>
                            {formatCurrency(list, { decimals: 2 })}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        {formatCurrency(quantity * price, { decimals: 2 })}
                      </TableCell>
                    </TableRow>
                  )
                })}
                <TableRow>
                  <TableCell colSpan={4} sx={{ fontWeight: 700, borderBottom: 0 }}>
                    Quote total
                    {changedLines.length > 0 && (
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                        Dealer asked for {formatCurrency(askedTotal, { decimals: 2 })}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700, fontSize: 18, borderBottom: 0, whiteSpace: 'nowrap' }}>
                    {formatCurrency(total ?? 0, { decimals: 2 })}
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </Box>
          <Typography sx={{ fontWeight: 600, mt: 3, mb: 1, color: actionError && !deliveryOk ? 'error.main' : 'text.primary' }}>
            Expected delivery *
          </Typography>
          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
            {DELIVERY_DAYS.map((d) => {
              const value = dayFromToday(d)
              return (
                <Chip
                  key={d}
                  label={`${d} days`}
                  onClick={() => {
                    setDelivery(value)
                    setActionError(null)
                  }}
                  variant={delivery === value ? 'filled' : 'outlined'}
                  color={delivery === value ? 'primary' : 'default'}
                />
              )
            })}
            <TextField
              type="date"
              size="small"
              label="or pick a date"
              value={delivery}
              onChange={(e) => {
                setDelivery(e.target.value)
                setActionError(null)
              }}
              disabled={Boolean(busy)}
              error={Boolean(actionError) && !deliveryOk}
              slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: dayFromToday(0), max: dayFromToday(365), 'aria-label': 'Expected delivery date' } }}
              sx={{ width: 180 }}
            />
          </Stack>
          {deliveryOk && (
            <Typography variant="body2" sx={{ mt: 1, color: 'primary.dark', fontWeight: 600 }}>
              Delivery by {longDay(delivery)} ({daysUntil(delivery) === 0 ? 'today' : `${daysUntil(delivery)} day${daysUntil(delivery) === 1 ? '' : 's'}`})
            </Typography>
          )}

          <Typography sx={{ fontWeight: 600, mt: 3, mb: 1 }}>Note to dealer (optional)</Typography>
          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', mb: 1.5 }}>
            {QUOTE_NOTES.map((n) => (
              <Chip key={n} label={n} size="small" onClick={() => setNote(n)} variant={note === n ? 'filled' : 'outlined'} color={note === n ? 'primary' : 'default'} />
            ))}
          </Stack>
          <TextField
            fullWidth
            multiline
            minRows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. Only 10 units in stock now; the remaining 2 will ship next month."
            disabled={Boolean(busy)}
            helperText={`The dealer sees this note with the quote · ${note.trim().length} / 500`}
            slotProps={{ htmlInput: { maxLength: 500, 'aria-label': 'Note to dealer' } }}
          />
          {actionError && (
            <Alert severity="error" sx={{ mt: 2 }}>
              {actionError}
            </Alert>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={() => setQuoting(false)} disabled={Boolean(busy)}>
            Back to edit
          </Button>
          <Button variant="contained" onClick={() => decide('approve')} loading={busy === 'approve'} disabled={Boolean(busy)}>
            Send quote
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={rejecting} onClose={busy ? undefined : () => setRejecting(false)} maxWidth="sm" fullWidth aria-labelledby="reject-title">
        <DialogTitle id="reject-title" sx={{ fontWeight: 700 }}>
          Reject {order?.id}?
        </DialogTitle>
        <DialogContent>
          <Typography color="text.secondary" sx={{ mb: 2 }}>
            {order?.dealer.name} will see this reason on the order.
          </Typography>
          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', mb: 2 }}>
            {REJECTION_REASONS.map((r) => (
              <Chip key={r} label={r} onClick={() => setReason(r)} variant={reason === r ? 'filled' : 'outlined'} color={reason === r ? 'secondary' : 'default'} />
            ))}
          </Stack>
          <TextField
            label="Reason"
            required
            fullWidth
            multiline
            minRows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            slotProps={{ htmlInput: { maxLength: 300 } }}
            helperText={`${reason.trim().length} / 300`}
            autoFocus
          />
          {actionError && (
            <Alert severity="error" sx={{ mt: 2 }}>
              {actionError}
            </Alert>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setRejecting(false)} disabled={Boolean(busy)}>
            Cancel
          </Button>
          <Button variant="contained" color="error" onClick={() => decide('reject')} disabled={!reasonOk || Boolean(busy)} loading={busy === 'reject'}>
            Reject order
          </Button>
        </DialogActions>
      </Dialog>
    </Drawer>
  )
}
