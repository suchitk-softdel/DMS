import Alert from '@mui/material/Alert'
import Autocomplete from '@mui/material/Autocomplete'
import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import useMediaQuery from '@mui/material/useMediaQuery'
import { useTheme } from '@mui/material/styles'
import { useEffect, useState } from 'react'
import { CATEGORY_LABELS } from '@/components/orders/orderLabels'
import ClaimPhotoPicker from '@/components/warranty/ClaimPhotoPicker'
import { formatDate } from '@/lib/format'
import { getProducts, getRegistrationCounts, getRegistrations, submitClaim } from '@/services/dataService'
import ProductImage from '@/components/ui/ProductImage'

const MIN_DESCRIPTION = 5
// Only serialised equipment has warranty registrations (and so claims).
const EQUIPMENT_CATEGORIES = ['clampMeters', 'manifolds', 'jobLink', 'vacuumRecovery', 'leakDetectors', 'scales', 'airflow', 'electricalTesters', 'combustion']

/**
 * Submit Claim (FR-WAR-1): the product, the serial number typed by the user,
 * and what went wrong. On submit the claim goes against the registered unit of
 * that product with that serial number. The backend refuses it when the
 * warranty has expired or the unit already has an open claim, and that message
 * is shown here. The form has no amount field; the product's price is sent.
 * Proof: 1 to 5 photos (JPG or PNG, up to 5 MB each), uploaded as they are added.
 *
 * onSubmitted(claim) after saving. Render it only while open.
 */
export default function SubmitClaimDialog({ onClose, onSubmitted }) {
  const theme = useTheme()
  const fullScreen = useMediaQuery(theme.breakpoints.down('sm'))
  const [products, setProducts] = useState([])
  const [product, setProduct] = useState(null)
  const [serial, setSerial] = useState('')
  const [description, setDescription] = useState('')
  const [photos, setPhotos] = useState([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [touched, setTouched] = useState(false)

  // Equipment products from the catalogue, each with this dealer's registered
  // units and how many can take a claim. Products with none can't be picked.
  useEffect(() => {
    Promise.all([getProducts(), getRegistrationCounts()])
      .then(([all, counts]) => {
        const byProduct = new Map(counts.map((c) => [c.productId, c]))
        const list = all
          .filter((p) => EQUIPMENT_CATEGORIES.includes(p.category))
          .map((p) => ({ ...p, registered: byProduct.get(p.id)?.registered ?? 0, claimable: byProduct.get(p.id)?.claimable ?? 0 }))
          // Grouped by category; within a category, products that can take a claim first.
          .sort((a, b) => a.category.localeCompare(b.category) || Number(b.claimable > 0) - Number(a.claimable > 0) || a.sku.localeCompare(b.sku))
        setProducts(list)
      })
      .catch((e) => setError(e.message))
  }, [])

  // Registered units of the chosen product that can take a claim (under
  // warranty, no open claim), filtered on the server by what is typed.
  const [units, setUnits] = useState({ key: null, items: [] })
  const [unit, setUnit] = useState(null)
  const unitsKey = product ? `${product.id}|${serial.trim().toUpperCase()}` : null
  useEffect(() => {
    if (!product) return undefined
    let cancelled = false
    const key = `${product.id}|${serial.trim().toUpperCase()}`
    const timer = setTimeout(() => {
      getRegistrations({ productId: product.id, search: serial.trim() || undefined, limit: 100 })
        .then((rows) => !cancelled && setUnits({ key, items: rows.filter((u) => !u.expired && !u.openClaimId) }))
        .catch(() => !cancelled && setUnits({ key, items: [] }))
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [product, serial])
  const unitsLoading = Boolean(product) && units.key !== unitsKey

  const problems = [
    !product && 'Choose the product.',
    !unit && 'Choose the serial number of the registered unit.',
    description.trim().length < MIN_DESCRIPTION && 'Describe the problem.',
    photos.length === 0 && 'Add at least one photo as proof.',
    photos.some((p) => p.status === 'uploading') && 'Wait for the photos to finish uploading.',
    photos.some((p) => p.status === 'error') && 'Remove the photos that failed to upload.',
  ].filter(Boolean)

  const save = async () => {
    setTouched(true)
    if (problems.length) return
    setSaving(true)
    setError(null)
    try {
      // Expired warranty or an open claim: the backend refuses with its own message.
      const claim = await submitClaim({
        registrationId: unit.id,
        amount: product.unitPrice,
        description: description.trim(),
        photoIds: photos.map((p) => p.id),
      })
      onSubmitted(claim)
    } catch (e) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onClose={saving ? undefined : onClose} fullScreen={fullScreen} maxWidth="sm" fullWidth aria-labelledby="submit-claim-title">
      <DialogTitle id="submit-claim-title" sx={{ fontWeight: 700 }}>
        Submit warranty claim
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2.5}>
          <Typography color="text.secondary">
            Ask the manufacturer to cover a repair on a registered unit that is still under warranty.
          </Typography>

          <Autocomplete
            options={products}
            value={product}
            onChange={(_, value) => {
              setProduct(value)
              setUnit(null)
              setSerial('')
              setError(null)
            }}
            groupBy={(p) => CATEGORY_LABELS[p.category] ?? p.category}
            getOptionLabel={(p) => `${p.sku} — ${p.name}`}
            isOptionEqualToValue={(a, b) => a.id === b.id}
            getOptionDisabled={(p) => p.claimable === 0}
            renderOption={({ key: _key, ...props }, p) => (
              <li key={p.id} {...props}>
                <Stack direction="row" spacing={1.5} sx={{ width: '100%', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', minWidth: 0 }}>
                    <ProductImage product={p} size={36} />
                    <span>
                      <strong>{p.sku}</strong> {p.name}
                    </span>
                  </Stack>
                  <Chip
                    size="small"
                    variant={p.claimable ? 'filled' : 'outlined'}
                    color={p.claimable ? 'success' : 'default'}
                    label={p.registered === 0 ? 'Not registered' : p.claimable ? `${p.claimable} registered` : 'No unit under warranty'}
                    sx={{ flexShrink: 0 }}
                  />
                </Stack>
              </li>
            )}
            renderInput={(params) => (
              <TextField
                {...params}
                label="Product"
                required
                error={touched && !product}
                helperText={product ? `${product.claimable} registered ${product.claimable === 1 ? 'unit' : 'units'} under warranty with no open claim` : 'Only products with a registered unit can be chosen'}
              />
            )}
          />

          <Autocomplete
            options={units.items}
            value={unit}
            onChange={(_, value) => {
              setUnit(value)
              setError(null)
            }}
            inputValue={serial}
            onInputChange={(_, value, reason) => {
              if (reason !== 'reset') setSerial(value)
            }}
            filterOptions={(options) => options} // filtered on the server
            disabled={!product}
            loading={unitsLoading}
            noOptionsText={serial.trim() ? `No ${product?.sku ?? ''} unit under warranty matches "${serial.trim()}"` : 'No unit under warranty'}
            getOptionLabel={(u) => u.serialNumber}
            isOptionEqualToValue={(a, b) => a.id === b.id}
            renderOption={({ key: _key, ...props }, u) => (
              <li key={u.id} {...props}>
                <Stack sx={{ width: '100%' }}>
                  <Typography sx={{ fontWeight: 700, fontSize: 15 }}>{u.serialNumber}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    Installed {formatDate(u.installDate)} · warranty until {formatDate(u.warrantyUntil)}
                  </Typography>
                </Stack>
              </li>
            )}
            renderInput={(params) => (
              <TextField
                {...params}
                label="Serial number"
                required
                error={touched && !unit}
                placeholder={product ? 'Pick or type to search, e.g. SN5000411' : 'Choose the product first'}
                helperText={unit ? `Installed ${formatDate(unit.installDate)} · warranty until ${formatDate(unit.warrantyUntil)}` : ' '}
              />
            )}
          />

          <TextField
            label="What went wrong?"
            required
            multiline
            minRows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            error={touched && description.trim().length < MIN_DESCRIPTION}
            helperText={`${description.trim().length} / 500`}
            slotProps={{ htmlInput: { maxLength: 500 } }}
          />

          <ClaimPhotoPicker photos={photos} setPhotos={setPhotos} showError={touched} disabled={saving} />

          {touched && problems.length > 0 && <Alert severity="warning">{problems[0]}</Alert>}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button variant="contained" onClick={save} loading={saving}>
          Submit claim
        </Button>
      </DialogActions>
    </Dialog>
  )
}
