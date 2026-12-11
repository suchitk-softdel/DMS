import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Divider from '@mui/material/Divider'
import Grid from '@mui/material/Grid'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import useMediaQuery from '@mui/material/useMediaQuery'
import { useTheme } from '@mui/material/styles'
import { useEffect, useState } from 'react'
import { isoDay } from '@/components/proposals/proposalLabels'
import { getProposalProducts, proposalAction } from '@/services/dataService'
import ProductImage from '@/components/ui/ProductImage'

// Same rule as the backend: 4 to 30 letters, digits or dashes.
const SERIAL_PATTERN = /^[A-Z0-9][A-Z0-9-]{3,29}$/
const clean = (value) => value.trim().toUpperCase()

/**
 * Marks an accepted proposal installed at the customer's site. The dealer
 * enters the install date and the serial number of each equipment unit (from
 * its nameplate). On save the backend takes the units off stock, records the
 * sale and registers each unit's warranty from the install date.
 *
 * onInstalled(proposal) after saving. Render it only while open.
 */
export default function InstallDialog({ proposal, onClose, onInstalled }) {
  const theme = useTheme()
  const fullScreen = useMediaQuery(theme.breakpoints.down('sm'))
  const equipment = proposal.items.filter((item) => item.equipment)
  const others = proposal.items.filter((item) => !item.equipment)

  const [installDate, setInstallDate] = useState(isoDay())
  const [serials, setSerials] = useState(() => Object.fromEntries(equipment.map((item) => [item.id, Array.from({ length: item.quantity }, () => '')])))
  const [stock, setStock] = useState(null)
  const [touched, setTouched] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  // Current stock, to warn before saving when a product is short.
  useEffect(() => {
    let cancelled = false
    getProposalProducts()
      .then((list) => !cancelled && setStock(new Map(list.map((p) => [p.productId, p.onHand]))))
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  const minDate = proposal.decidedAt ? isoDay(proposal.decidedAt) : undefined
  const maxDate = isoDay()
  const short = stock ? proposal.items.filter((item) => (stock.get(item.product.id) ?? 0) < item.quantity) : []

  const all = Object.values(serials).flat().map(clean)
  const duplicate = (value) => value && all.filter((s) => s === clean(value)).length > 1
  const serialError = (value) =>
    !clean(value) ? (touched ? 'Required' : null) : !SERIAL_PATTERN.test(clean(value)) ? '4 to 30 letters, digits or dashes' : duplicate(value) ? 'Entered twice' : null

  const dateProblem = !installDate ? 'Enter the install date.' : installDate > maxDate ? 'The install date can\'t be in the future.' : minDate && installDate < minDate ? 'The install date can\'t be before the customer accepted.' : null
  const problems = [
    dateProblem,
    all.some((s) => !s) && 'Enter the serial number of every unit.',
    Object.values(serials).flat().some((s) => s && serialError(s)) && 'Fix the serial numbers marked in red.',
    short.length > 0 && `Not enough stock for ${short.map((i) => i.product.sku).join(', ')}. Order it from the manufacturer first.`,
  ].filter(Boolean)

  const setSerial = (itemId, index, value) => setSerials((current) => ({ ...current, [itemId]: current[itemId].map((s, i) => (i === index ? value : s)) }))

  const save = async () => {
    setTouched(true)
    if (problems.length) return
    setSaving(true)
    setError(null)
    try {
      const installed = await proposalAction(proposal.id, 'install', {
        installDate,
        serials: equipment.map((item) => ({ itemId: item.id, serialNumbers: serials[item.id].map(clean) })),
      })
      onInstalled(installed)
    } catch (e) {
      setError(e.message)
      setSaving(false)
    }
  }

  return (
    <Dialog open onClose={saving ? undefined : onClose} fullScreen={fullScreen} maxWidth="sm" fullWidth aria-labelledby="install-title">
      <DialogTitle id="install-title" sx={{ fontWeight: 700 }}>
        Mark {proposal.id} installed
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2.5}>
          <Typography color="text.secondary">
            The units come off your stock, the sale is recorded and each unit&apos;s warranty starts from the install date.
          </Typography>

          <TextField
            label="Install date"
            type="date"
            required
            value={installDate}
            onChange={(e) => setInstallDate(e.target.value)}
            error={Boolean(dateProblem) && touched}
            helperText={dateProblem && touched ? dateProblem : 'The day the job was done at the customer\'s site'}
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: minDate, max: maxDate } }}
            sx={{ maxWidth: 260 }}
          />

          {equipment.length > 0 && <Divider />}
          {equipment.map((item) => (
            <Box key={item.id}>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 1.25, flexWrap: 'wrap' }}>
                <ProductImage product={item.product} size={36} />
                <Typography sx={{ fontWeight: 700 }}>{item.product.sku}</Typography>
                <Typography color="text.secondary" variant="body2">
                  {item.product.name} · {item.quantity} {item.quantity === 1 ? 'unit' : 'units'}
                </Typography>
                {stock && (
                  <Chip
                    size="small"
                    color={(stock.get(item.product.id) ?? 0) >= item.quantity ? 'success' : 'warning'}
                    label={`${stock.get(item.product.id) ?? 0} in stock`}
                  />
                )}
              </Stack>
              <Grid container spacing={1.5}>
                {serials[item.id].map((value, index) => {
                  const err = serialError(value)
                  return (
                    <Grid key={index} size={{ xs: 12, sm: 6 }}>
                      <TextField
                        fullWidth
                        size="small"
                        label={`Serial number ${index + 1}`}
                        placeholder="From the nameplate, e.g. SN5000411"
                        value={value}
                        onChange={(e) => setSerial(item.id, index, e.target.value)}
                        error={Boolean(err)}
                        helperText={err ?? ' '}
                        slotProps={{ htmlInput: { maxLength: 30, style: { textTransform: 'uppercase' } } }}
                      />
                    </Grid>
                  )
                })}
              </Grid>
            </Box>
          ))}

          {others.length > 0 && (
            <Typography variant="body2" color="text.secondary">
              No serial number needed for {others.map((i) => `${i.quantity} × ${i.product.sku}`).join(', ')} (not serialised equipment).
            </Typography>
          )}

          {touched && problems.length > 0 && <Alert severity="warning">{problems[0]}</Alert>}
          {!touched && short.length > 0 && <Alert severity="warning">{problems.at(-1)}</Alert>}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button variant="contained" onClick={save} loading={saving}>
          Mark installed
        </Button>
      </DialogActions>
    </Dialog>
  )
}
