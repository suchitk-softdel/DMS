import AddRounded from '@mui/icons-material/AddRounded'
import DeleteOutlineRounded from '@mui/icons-material/DeleteOutlineRounded'
import Alert from '@mui/material/Alert'
import Autocomplete from '@mui/material/Autocomplete'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Divider from '@mui/material/Divider'
import IconButton from '@mui/material/IconButton'
import InputAdornment from '@mui/material/InputAdornment'
import MenuItem from '@mui/material/MenuItem'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import useMediaQuery from '@mui/material/useMediaQuery'
import { useTheme } from '@mui/material/styles'
import { useEffect, useState } from 'react'
import { CATEGORY_LABELS } from '@/components/orders/orderLabels'
import { CUSTOMER_TYPE_LABELS } from '@/components/proposals/proposalLabels'
import { formatCurrency } from '@/lib/format'
import { createProposal, getProposalProducts, updateProposal } from '@/services/dataService'
import ProductImage from '@/components/ui/ProductImage'

const money = (value) => formatCurrency(value, { decimals: 2 })
const MAX_LINES = 30
// Suggested selling price for a new line: base price + 20%, rounded to a dollar.
const suggestedPrice = (product) => String(Math.ceil(product.basePrice * 1.2))
const newLine = () => ({
  key: Math.random().toString(36).slice(2),
  product: null,
  quantity: '1',
  price: '',
})

// Units the dealer can still offer: stock minus units promised on accepted
// proposals (worked out by the backend as `free`).
const available = (product) => Math.max(0, product.free)

// One label for a product: "4 available" or "Out of stock".
export function StockChip({ product, wanted = 0 }) {
  const count = available(product)
  if (count === 0) return <Chip size="small" variant="outlined" label="Out of stock" />
  return <Chip size="small" color={wanted > count ? 'warning' : 'success'} label={`${count} available`} />
}

/**
 * New proposal, or changes to a draft (proposal given). The dealer records
 * the customer and their requirement, then picks products with quantity and
 * selling price. Each product shows how many units are available (stock minus
 * units promised on accepted proposals) or "Out of stock". Products without
 * enough can still be offered: the dealer orders them from the manufacturer
 * before installing.
 *
 * onSaved(proposal) after saving. Render it only while open.
 */
export default function ProposalEditor({ proposal = null, onClose, onSaved }) {
  const theme = useTheme()
  const fullScreen = useMediaQuery(theme.breakpoints.down('md'))
  const editing = Boolean(proposal)

  const [products, setProducts] = useState([])
  const [newCustomer, setNewCustomer] = useState({
    name: '',
    type: 'residential',
    city: '',
    phone: '',
  })
  const [requirement, setRequirement] = useState(proposal?.requirement ?? '')
  const [lines, setLines] = useState(() =>
    proposal
      ? proposal.items.map((item) => ({
          key: String(item.id),
          productId: item.product.id,
          product: null,
          quantity: String(item.quantity),
          price: String(item.unitPrice),
        }))
      : [newLine()],
  )
  const [touched, setTouched] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    let cancelled = false
    getProposalProducts()
      .then((list) => {
        if (cancelled) return
        setProducts(list)
        // Draft lines: attach the full product (with stock) once loaded.
        setLines((current) =>
          current.map((line) =>
            line.productId
              ? {
                  ...line,
                  product: list.find((p) => p.productId === line.productId) ?? null,
                }
              : line,
          ),
        )
      })
      .catch((e) => !cancelled && setError(e.message))
    return () => {
      cancelled = true
    }
  }, [])

  const setLine = (key, patch) => setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)))
  const usedIds = new Set(lines.map((l) => l.product?.productId).filter(Boolean))

  const lineProblem = (line) => {
    if (!line.product) return 'Choose a product.'
    const qty = Number(line.quantity)
    if (!Number.isInteger(qty) || qty < 1 || qty > 500) return 'Quantity: a whole number from 1 to 500.'
    const price = Number(line.price)
    if (line.price === '' || !(price > line.product.basePrice)) return `Price must be higher than the base price (${money(line.product.basePrice)}).`
    return null
  }
  const total = lines.reduce((sum, l) => (lineProblem(l) ? sum : sum + Number(l.quantity) * Number(l.price)), 0)
  const shortLines = lines.filter((l) => l.product && Number(l.quantity) > available(l.product))

  const problems = [
    !editing && (!newCustomer.name.trim() || !newCustomer.city.trim()) && "Enter the customer's name and city.",
    requirement.trim().length < 3 && 'Describe what the customer needs.',
    lines.length === 0 && 'Add at least one product.',
    lines.map(lineProblem).find(Boolean),
  ].filter(Boolean)

  const save = async () => {
    setTouched(true)
    if (problems.length) return
    setSaving(true)
    setError(null)
    const items = lines.map((l) => ({
      productId: l.product.productId,
      quantity: Number(l.quantity),
      unitPrice: Math.round(Number(l.price) * 100) / 100,
    }))
    try {
      const saved = editing
        ? await updateProposal(proposal.id, {
            requirement: requirement.trim(),
            items,
          })
        : await createProposal({
            // A name and city that already exist are the same customer (no duplicate).
            customer: {
              name: newCustomer.name.trim(),
              type: newCustomer.type,
              city: newCustomer.city.trim(),
              phone: newCustomer.phone.trim() || undefined,
            },
            requirement: requirement.trim(),
            items,
          })
      onSaved(saved)
    } catch (e) {
      setError(e.message)
      setSaving(false)
    }
  }

  return (
    <Dialog open onClose={saving ? undefined : onClose} fullScreen={fullScreen} maxWidth="md" fullWidth aria-labelledby="proposal-editor-title">
      <DialogTitle id="proposal-editor-title" sx={{ fontWeight: 700 }}>
        {editing ? `Edit ${proposal.id} (revision ${proposal.revision})` : 'New proposal'}
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={3}>
          {editing && proposal.changeRequest && (
            <Alert severity="warning">
              <strong>Customer asked for changes:</strong> {proposal.changeRequest}
            </Alert>
          )}

          {/* 1. Customer */}
          <Box>
            <Typography sx={{ fontWeight: 700, mb: 1.5 }}>1. Customer</Typography>
            {editing ? (
              <Typography>
                {proposal.customer.name} · {proposal.customer.city}
                {proposal.customer.phone ? ` · ${proposal.customer.phone}` : ''}
              </Typography>
            ) : (
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField
                  sx={{ flex: 2 }}
                  label="Name"
                  required
                  value={newCustomer.name}
                  onChange={(e) => setNewCustomer((c) => ({ ...c, name: e.target.value }))}
                  error={touched && !newCustomer.name.trim()}
                  slotProps={{ htmlInput: { maxLength: 120 } }}
                />
                <TextField sx={{ flex: 1, minWidth: 140 }} select label="Type" value={newCustomer.type} onChange={(e) => setNewCustomer((c) => ({ ...c, type: e.target.value }))}>
                  {Object.entries(CUSTOMER_TYPE_LABELS).map(([value, label]) => (
                    <MenuItem key={value} value={value}>
                      {label}
                    </MenuItem>
                  ))}
                </TextField>
                <TextField
                  sx={{ flex: 1 }}
                  label="City"
                  required
                  value={newCustomer.city}
                  onChange={(e) => setNewCustomer((c) => ({ ...c, city: e.target.value }))}
                  error={touched && !newCustomer.city.trim()}
                  slotProps={{ htmlInput: { maxLength: 80 } }}
                />
                <TextField
                  sx={{ flex: 1 }}
                  label="Phone"
                  value={newCustomer.phone}
                  onChange={(e) => setNewCustomer((c) => ({ ...c, phone: e.target.value }))}
                  slotProps={{ htmlInput: { maxLength: 30 } }}
                />
              </Stack>
            )}
          </Box>

          {/* 2. Requirement */}
          <Box>
            <Typography sx={{ fontWeight: 700, mb: 1.5 }}>2. Customer requirement</Typography>
            <TextField
              fullWidth
              multiline
              minRows={2}
              required
              label="What does the customer need?"
              placeholder="e.g. Kit out 3 new service technicians: wireless manifold, clamp meter and vacuum pump"
              value={requirement}
              onChange={(e) => setRequirement(e.target.value)}
              error={touched && requirement.trim().length < 3}
              helperText={`${requirement.trim().length} / 1000`}
              slotProps={{ htmlInput: { maxLength: 1000 } }}
            />
          </Box>

          {/* 3. Products and pricing */}
          <Box>
            <Typography sx={{ fontWeight: 700, mb: 1.5 }}>3. Products and pricing</Typography>
            <Stack spacing={2} divider={<Divider flexItem />}>
              {lines.map((line) => {
                const problem = touched ? lineProblem(line) : null
                const qty = Number(line.quantity) || 0
                return (
                  <Stack key={line.key} spacing={1}>
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ alignItems: { sm: 'flex-start' } }}>
                      <Autocomplete
                        sx={{ flex: 3, minWidth: 0 }}
                        options={products}
                        value={line.product}
                        onChange={(_, value) =>
                          setLine(line.key, {
                            product: value,
                            price: value ? suggestedPrice(value) : '',
                          })
                        }
                        groupBy={(p) => CATEGORY_LABELS[p.category] ?? p.category}
                        getOptionLabel={(p) => `${p.sku} — ${p.name}`}
                        getOptionDisabled={(p) => usedIds.has(p.productId) && p.productId !== line.product?.productId}
                        isOptionEqualToValue={(a, b) => a.productId === b.productId}
                        renderOption={({ key: _key, ...props }, p) => (
                          <li key={p.productId} {...props}>
                            <Stack
                              direction="row"
                              spacing={1}
                              sx={{
                                width: '100%',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                              }}
                            >
                              <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', minWidth: 0 }}>
                                <ProductImage product={p} size={36} />
                                <span>
                                  <strong>{p.sku}</strong> {p.name}
                                </span>
                              </Stack>
                              <Box sx={{ flexShrink: 0 }}>
                                <StockChip product={p} />
                              </Box>
                            </Stack>
                          </li>
                        )}
                        renderInput={(params) => <TextField {...params} label="Product" size="small" required error={Boolean(problem) && !line.product} />}
                      />
                      <TextField
                        sx={{ width: { sm: 100 } }}
                        size="small"
                        label="Qty"
                        type="number"
                        value={line.quantity}
                        onChange={(e) => setLine(line.key, { quantity: e.target.value })}
                        slotProps={{ htmlInput: { min: 1, max: 500, step: 1 } }}
                      />
                      <TextField
                        sx={{ width: { sm: 150 } }}
                        size="small"
                        label="Price / unit"
                        type="number"
                        value={line.price}
                        onChange={(e) => setLine(line.key, { price: e.target.value })}
                        helperText={line.product ? `Base ${money(line.product.basePrice)}` : ' '}
                        slotProps={{
                          input: {
                            startAdornment: <InputAdornment position="start">$</InputAdornment>,
                          },
                          htmlInput: { min: 0, step: 0.01 },
                        }}
                      />
                      <Typography
                        sx={{
                          width: { sm: 110 },
                          textAlign: { sm: 'right' },
                          fontWeight: 600,
                          pt: { sm: 1 },
                        }}
                      >
                        {line.product && !lineProblem(line) ? money(qty * Number(line.price)) : '—'}
                      </Typography>
                      <IconButton aria-label="Remove product" onClick={() => setLines((c) => c.filter((l) => l.key !== line.key))} disabled={lines.length === 1}>
                        <DeleteOutlineRounded />
                      </IconButton>
                    </Stack>
                    {line.product && (
                      <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                        <StockChip product={line.product} wanted={qty} />
                        {qty > available(line.product) && (
                          <Typography variant="caption" sx={{ color: 'warning.dark' }}>
                            Order {qty - available(line.product)} from the manufacturer before installing.
                          </Typography>
                        )}
                      </Stack>
                    )}
                    {problem && (
                      <Typography variant="caption" color="error">
                        {problem}
                      </Typography>
                    )}
                  </Stack>
                )
              })}
            </Stack>
            <Button startIcon={<AddRounded />} onClick={() => setLines((c) => [...c, newLine()])} disabled={lines.length >= MAX_LINES} sx={{ mt: 1.5 }}>
              Add product
            </Button>
          </Box>

          <Stack
            direction="row"
            sx={{
              justifyContent: 'space-between',
              alignItems: 'center',
              bgcolor: 'action.hover',
              borderRadius: 2,
              px: 2,
              py: 1.5,
            }}
          >
            <Typography sx={{ fontWeight: 700 }}>Proposal total</Typography>
            <Typography sx={{ fontWeight: 700, fontSize: 20 }}>{money(total)}</Typography>
          </Stack>

          {shortLines.length > 0 && (
            <Alert severity="warning">
              Not enough stock for {shortLines.map((l) => l.product.sku).join(', ')}. You can still send the proposal; order the rest from the manufacturer (Orders) before marking
              it installed.
            </Alert>
          )}
          {touched && problems.length > 0 && <Alert severity="warning">{problems[0]}</Alert>}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button variant="contained" onClick={save} loading={saving}>
          {editing ? 'Save changes' : 'Save as draft'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
