import CloseIcon from '@mui/icons-material/Close'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Drawer from '@mui/material/Drawer'
import IconButton from '@mui/material/IconButton'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { useEffect, useState } from 'react'
import ReasonDialog from '@/components/orders/ReasonDialog'
import AsyncContent from '@/components/patterns/AsyncContent'
import StatusChip from '@/components/ui/StatusChip'
import { CLAIM_STAGE_LABELS } from '@/components/warranty/claimLabels'
import { formatCurrency, formatDate } from '@/lib/format'
import { claimPhotoUrl, getNetworkClaim, moveNetworkClaim } from '@/services/dataService'
import ProductImage from '@/components/ui/ProductImage'

const CLAIM_REJECTION_REASONS = ['Warranty expired', 'Damage not covered', 'Installation fault', 'Not enough information', 'Duplicate claim']

// The action for each next stage (CLAIM_TRANSITIONS on the backend).
const ACTIONS = {
  underReview: { label: 'Start review', variant: 'contained' },
  approved: { label: 'Approve', variant: 'contained', color: 'success' },
  rejected: { label: 'Reject', variant: 'outlined', color: 'error' },
  reimbursed: { label: 'Mark reimbursed', variant: 'contained' },
}

function Field({ label, children }) {
  return (
    <Box>
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
      <Typography component="div" sx={{ fontWeight: 600 }}>{children}</Typography>
    </Box>
  )
}

/**
 * Manufacturer's view of one warranty claim, with the next step:
 * Start review -> Approve or Reject (a reason is required and shown to the
 * dealer) -> Mark reimbursed. Give it `key={claimId}` so each claim starts fresh.
 * onMoved(claim) after a step.
 */
export default function ClaimReviewDrawer({ claimId, onClose, onMoved }) {
  const [state, setState] = useState({ claim: null, loading: Boolean(claimId), error: null })
  const [busy, setBusy] = useState(null)
  const [actionError, setActionError] = useState(null)
  const [rejecting, setRejecting] = useState(false)

  useEffect(() => {
    if (!claimId) return undefined
    let cancelled = false
    getNetworkClaim(claimId)
      .then((claim) => !cancelled && setState({ claim, loading: false, error: null }))
      .catch((error) => !cancelled && setState({ claim: null, loading: false, error }))
    return () => {
      cancelled = true
    }
  }, [claimId])

  const { claim } = state

  const move = async (to, reason) => {
    setBusy(to)
    setActionError(null)
    try {
      const updated = await moveNetworkClaim(claim.id, to, reason)
      setState({ claim: updated, loading: false, error: null })
      setRejecting(false)
      onMoved(updated)
    } catch (e) {
      setActionError(e.message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <Drawer anchor="right" open={Boolean(claimId)} onClose={busy ? undefined : onClose} slotProps={{ paper: { sx: { width: { xs: '100%', sm: 560 } } } }}>
      <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', px: 3, py: 2, borderBottom: 1, borderColor: 'divider' }}>
        <Box>
          <Typography variant="body2" color="text.secondary">
            {claim ? `Warranty claim from ${claim.dealer.name}` : 'Loading'}
          </Typography>
          <Typography component="h2" sx={{ fontSize: 24, fontWeight: 700 }}>
            {claimId}
          </Typography>
        </Box>
        <IconButton aria-label="Close" onClick={onClose} disabled={Boolean(busy)}>
          <CloseIcon />
        </IconButton>
      </Stack>

      <Box sx={{ p: 3, overflowY: 'auto', flexGrow: 1 }}>
        <AsyncContent loading={state.loading} error={state.error}>
          {claim && (
            <Stack spacing={3}>
              <Stack direction="row" spacing={2} sx={{ alignItems: 'center', flexWrap: 'wrap', rowGap: 1 }}>
                <StatusChip status={claim.stage} label={CLAIM_STAGE_LABELS[claim.stage]} size="medium" />
                <Typography color="text.secondary">
                  Filed {formatDate(claim.filedAt)} · {claim.ageDays} {claim.ageDays === 1 ? 'day' : 'days'} in this stage
                </Typography>
              </Stack>

              {claim.stage === 'rejected' && <Alert severity="error">Rejected. Reason: {claim.rejectionReason ?? 'not recorded'}</Alert>}
              {claim.stage === 'reimbursed' && <Alert severity="success">Reimbursed on {formatDate(claim.resolvedAt ?? claim.stageChangedAt)}.</Alert>}
              {claim.coveredWhenFiled === false && <Alert severity="warning">This unit's warranty had already ended when the claim was filed.</Alert>}

              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
                <Field label="Dealer">
                  {claim.dealer.name} · {claim.dealer.city}, {claim.dealer.state}
                </Field>
                <Field label="Claim amount">{formatCurrency(claim.amount)}</Field>
                <Field label="Product">
                  <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
                    <ProductImage product={claim.product} size={48} />
                    <span>
                      {claim.product.sku} · {claim.product.name}
                    </span>
                  </Stack>
                </Field>
                <Field label="Serial number">{claim.serialNumber}</Field>
                <Field label="Installed">{claim.installDate ? formatDate(claim.installDate) : '—'}</Field>
                <Field label="Warranty until">{claim.warrantyUntil ? formatDate(claim.warrantyUntil) : '—'}</Field>
              </Box>

              <Box>
                <Typography variant="body2" color="text.secondary">
                  What went wrong
                </Typography>
                <Typography sx={{ whiteSpace: 'pre-wrap' }}>{claim.description}</Typography>
              </Box>

              <Box>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                  Photos (proof) · click to open full size
                </Typography>
                {claim.photos?.length ? (
                  <Stack direction="row" useFlexGap sx={{ flexWrap: 'wrap', gap: 1.25 }}>
                    {claim.photos.map((photo, i) => (
                      <Box
                        key={photo.id}
                        component="a"
                        href={claimPhotoUrl(photo.id, { manufacturer: true })}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Open photo ${i + 1} of ${claim.photos.length}`}
                        sx={{ width: 104, height: 104, borderRadius: 2, overflow: 'hidden', border: 1, borderColor: 'divider', display: 'block', '&:hover': { borderColor: 'primary.main' } }}
                      >
                        <Box component="img" src={claimPhotoUrl(photo.id, { manufacturer: true })} alt={`Claim photo ${i + 1}`} loading="lazy" sx={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      </Box>
                    ))}
                  </Stack>
                ) : (
                  <Typography color="text.secondary">No photos. Claims filed before photo upload have none.</Typography>
                )}
              </Box>

              {actionError && <Alert severity="error">{actionError}</Alert>}
            </Stack>
          )}
        </AsyncContent>
      </Box>

      {claim && claim.nextStages.length > 0 && (
        <Stack direction="row" spacing={1.5} sx={{ px: 3, py: 2, borderTop: 1, borderColor: 'divider', justifyContent: 'flex-end' }}>
          {[...claim.nextStages].reverse().map((to) => (
            <Button
              key={to}
              variant={ACTIONS[to].variant}
              color={ACTIONS[to].color ?? 'primary'}
              loading={busy === to}
              disabled={Boolean(busy) && busy !== to}
              onClick={() => (to === 'rejected' ? setRejecting(true) : move(to))}
            >
              {ACTIONS[to].label}
            </Button>
          ))}
        </Stack>
      )}

      <ReasonDialog
        key={rejecting ? 'open' : 'closed'}
        open={rejecting}
        title={`Reject ${claimId}`}
        message="The dealer will see this reason."
        reasons={CLAIM_REJECTION_REASONS}
        confirmLabel="Reject claim"
        busy={busy === 'rejected'}
        error={actionError}
        onConfirm={(reason) => move('rejected', reason)}
        onCancel={() => setRejecting(false)}
      />
    </Drawer>
  )
}
