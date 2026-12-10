import CheckCircleOutlineRounded from '@mui/icons-material/CheckCircleOutlineRounded'
import CloseIcon from '@mui/icons-material/Close'
import EditOutlined from '@mui/icons-material/EditOutlined'
import EditNoteRounded from '@mui/icons-material/EditNoteRounded'
import HighlightOffRounded from '@mui/icons-material/HighlightOffRounded'
import PrintOutlined from '@mui/icons-material/PrintOutlined'
import SendRounded from '@mui/icons-material/SendRounded'
import VerifiedUserOutlined from '@mui/icons-material/VerifiedUserOutlined'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Drawer from '@mui/material/Drawer'
import IconButton from '@mui/material/IconButton'
import Stack from '@mui/material/Stack'
import Step from '@mui/material/Step'
import StepLabel from '@mui/material/StepLabel'
import Stepper from '@mui/material/Stepper'
import Table from '@mui/material/Table'
import TableBody from '@mui/material/TableBody'
import TableCell from '@mui/material/TableCell'
import TableHead from '@mui/material/TableHead'
import TableRow from '@mui/material/TableRow'
import Typography from '@mui/material/Typography'
import { useEffect, useState } from 'react'
import { useSelector } from 'react-redux'
import { useNavigate } from 'react-router-dom'
import ReasonDialog from '@/components/orders/ReasonDialog'
import AsyncContent from '@/components/patterns/AsyncContent'
import InstallDialog from '@/components/proposals/InstallDialog'
import { printProposal } from '@/components/proposals/printProposal'
import ProposalEditor from '@/components/proposals/ProposalEditor'
import { CUSTOMER_TYPE_LABELS, daysLeft, PROPOSAL_STEPS, proposalStatusLabel } from '@/components/proposals/proposalLabels'
import StatusChip from '@/components/ui/StatusChip'
import { MODULE_PATHS, MODULES } from '@/constants/modules'
import { formatCurrency, formatDate } from '@/lib/format'
import { useToast } from '@/lib/toast'
import { getProposal, proposalAction } from '@/services/dataService'
import { selectCurrentUser } from '@/store/slices/authSlice'
import ProductImage from '@/components/ui/ProductImage'

const money = (value) => formatCurrency(value, { decimals: 2 })

// The reason dialogs: rejected, changes requested and cancel.
const ASK = {
  rejected: {
    title: 'Customer rejected the proposal',
    message: 'Record the reason the customer gave. The proposal is closed.',
    reasons: ['Price too high', 'Went with another dealer', 'Project postponed'],
    confirm: 'Mark rejected',
    color: 'error',
    field: 'Reason',
  },
  changes: {
    title: 'Customer asked for changes',
    message: 'Write what the customer wants changed. The proposal goes back to draft so you can update it and send it again.',
    reasons: ['Wants a cheaper model', 'Change the quantity', 'Asks for a discount'],
    confirm: 'Back to draft',
    color: 'primary',
    field: 'What to change',
  },
  cancel: {
    title: 'Cancel this proposal?',
    message: 'Nothing was taken off stock, so nothing changes there.',
    reasons: ['Customer not reachable', 'Customer moved', 'Duplicate proposal'],
    confirm: 'Cancel proposal',
    color: 'error',
    field: 'Reason',
  },
}

/**
 * Side panel with one customer proposal: customer, requirement, lines,
 * progress and the buttons for its next step.
 *   draft    - Edit, Send to customer
 *   sent     - record the customer's answer: Accepted, Changes requested, Rejected
 *   accepted - Mark installed (stock goes down, warranty registered)
 * Draft, sent and accepted can be cancelled; every proposal can be printed.
 *
 * proposalId: the proposal to show, or null to close. onChanged(proposal) after
 * a change. Give it `key={proposalId}`.
 */
export default function ProposalDrawer({ proposalId, onClose, onChanged }) {
  const toast = useToast()
  const navigate = useNavigate()
  const user = useSelector(selectCurrentUser)
  const [state, setState] = useState({ proposal: null, loading: Boolean(proposalId), error: null })
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState(null)
  const [asking, setAsking] = useState(null) // key of ASK
  const [editing, setEditing] = useState(false)
  const [installing, setInstalling] = useState(false)

  useEffect(() => {
    if (!proposalId) return undefined
    let cancelled = false
    getProposal(proposalId)
      .then((proposal) => !cancelled && setState({ proposal, loading: false, error: null }))
      .catch((error) => !cancelled && setState({ proposal: null, loading: false, error }))
    return () => {
      cancelled = true
    }
  }, [proposalId])

  const { proposal } = state
  const changed = (updated, message) => {
    setState({ proposal: updated, loading: false, error: null })
    onChanged(updated)
    if (message) toast(message)
  }

  const act = async (action, body, message) => {
    setBusy(true)
    setActionError(null)
    try {
      const updated = await proposalAction(proposal.id, action, body)
      setAsking(null)
      changed(updated, message(updated))
    } catch (e) {
      setActionError(e.message)
    } finally {
      setBusy(false)
    }
  }

  const answer = (reason) => {
    if (asking === 'cancel') return act('cancel', { reason }, (p) => `${p.id} cancelled.`)
    return act('decision', { decision: asking, note: reason }, (p) => (asking === 'changes' ? `${p.id} is back to draft (revision ${p.revision}). Update it and send it again.` : `${p.id} marked rejected.`))
  }

  const print = () => {
    if (!printProposal(proposal, user?.organization?.name)) toast('Allow pop-ups for this site to print the proposal.')
  }

  const ended = proposal && ['rejected', 'expired', 'cancelled'].includes(proposal.status)
  const stepIndex = proposal ? PROPOSAL_STEPS.indexOf(proposal.status) : -1
  const serialsOf = (itemId) => (proposal?.registrations ?? []).filter((r) => r.proposalItemId === itemId)

  return (
    <Drawer anchor="right" open={Boolean(proposalId)} onClose={busy ? undefined : onClose} slotProps={{ paper: { sx: { width: { xs: '100%', sm: 600 } } } }}>
      <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', px: 3, py: 2, borderBottom: 1, borderColor: 'divider' }}>
        <Box>
          <Typography variant="body2" color="text.secondary">
            {proposal ? `Proposal · revision ${proposal.revision}` : 'Loading'}
          </Typography>
          <Typography component="h2" sx={{ fontSize: 24, fontWeight: 700 }}>
            {proposalId}
          </Typography>
        </Box>
        <Stack direction="row" spacing={1}>
          {proposal && (
            <IconButton aria-label="Print or save as PDF" onClick={print} title="Print or save as PDF">
              <PrintOutlined />
            </IconButton>
          )}
          <IconButton aria-label="Close" onClick={onClose} disabled={busy}>
            <CloseIcon />
          </IconButton>
        </Stack>
      </Stack>

      <Box sx={{ p: 3, overflowY: 'auto', flexGrow: 1 }}>
        <AsyncContent loading={state.loading} error={state.error}>
          {proposal && (
            <Stack spacing={3}>
              <Stack direction="row" spacing={2} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                <StatusChip status={proposal.status} label={proposalStatusLabel(proposal.status)} size="medium" />
                <Typography color="text.secondary">
                  Created {formatDate(proposal.createdAt)}
                  {proposal.createdBy ? ` by ${proposal.createdBy.name}` : ''}
                </Typography>
              </Stack>

              {ended ? (
                <Alert severity={proposal.status === 'expired' ? 'warning' : 'error'}>
                  {proposal.status === 'rejected' && (
                    <>
                      <strong>Customer rejected it</strong>
                      {proposal.decidedAt ? ` on ${formatDate(proposal.decidedAt)}` : ''}. Reason: {proposal.rejectionReason}
                    </>
                  )}
                  {proposal.status === 'expired' && (
                    <>
                      <strong>Expired</strong>: no answer from the customer by {formatDate(proposal.validUntil)}.
                    </>
                  )}
                  {proposal.status === 'cancelled' && (
                    <>
                      <strong>Cancelled.</strong> Reason: {proposal.cancelReason}
                    </>
                  )}
                </Alert>
              ) : (
                <Stepper activeStep={stepIndex} alternativeLabel>
                  {PROPOSAL_STEPS.map((s, i) => (
                    <Step key={s} completed={i <= stepIndex}>
                      <StepLabel>{proposalStatusLabel(s)}</StepLabel>
                    </Step>
                  ))}
                </Stepper>
              )}

              {proposal.status === 'draft' && proposal.changeRequest && (
                <Alert severity="warning">
                  <strong>Customer asked for changes:</strong> {proposal.changeRequest}. Edit the proposal, then send it again.
                </Alert>
              )}
              {proposal.status === 'draft' && !proposal.changeRequest && (
                <Alert severity="info">Check the products and prices, then send it to the customer (print or save as PDF to share).</Alert>
              )}
              {proposal.status === 'sent' && (
                <Alert severity="info">
                  Sent on {formatDate(proposal.sentAt)}, valid until <strong>{formatDate(proposal.validUntil)}</strong> ({daysLeft(proposal.validUntil)} days left). Record the
                  customer&apos;s answer below.
                </Alert>
              )}
              {proposal.status === 'accepted' && (
                <Alert severity="success">
                  <strong>Customer accepted</strong> on {formatDate(proposal.decidedAt)}. The units are promised; your stock goes down when you mark the job installed.
                </Alert>
              )}
              {proposal.status === 'installed' && (
                <Alert severity="success" icon={<VerifiedUserOutlined />}>
                  <strong>Installed on {formatDate(proposal.installedAt)}.</strong> Stock updated, sale recorded and {proposal.registrations.length}{' '}
                  {proposal.registrations.length === 1 ? 'unit' : 'units'} registered for warranty.
                </Alert>
              )}

              <Box sx={{ bgcolor: 'action.hover', borderRadius: 2, p: 2 }}>
                <Typography variant="body2" color="text.secondary">
                  Customer
                </Typography>
                <Typography sx={{ fontWeight: 700 }}>{proposal.customer.name}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {CUSTOMER_TYPE_LABELS[proposal.customer.type] ?? proposal.customer.type} · {proposal.customer.city}
                  {proposal.customer.phone ? ` · ${proposal.customer.phone}` : ''}
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
                  Requirement
                </Typography>
                <Typography sx={{ whiteSpace: 'pre-wrap' }}>{proposal.requirement}</Typography>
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
                    {proposal.items.map((item) => (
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
                          {serialsOf(item.id).length > 0 && (
                            <Typography variant="caption" color="text.secondary">
                              Serials: {serialsOf(item.id).map((r) => r.serialNumber).join(', ')}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell align="right">{item.quantity}</TableCell>
                        <TableCell align="right">{money(item.unitPrice)}</TableCell>
                        <TableCell align="right">{money(item.amount)}</TableCell>
                      </TableRow>
                    ))}
                    <TableRow>
                      <TableCell colSpan={3} sx={{ fontWeight: 700, borderBottom: 0 }}>
                        Total
                      </TableCell>
                      <TableCell align="right" sx={{ fontWeight: 700, fontSize: 18, borderBottom: 0 }}>
                        {money(proposal.total)}
                      </TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </Box>

              {proposal.status === 'installed' && proposal.registrations.length > 0 && (
                <Button variant="outlined" startIcon={<VerifiedUserOutlined />} onClick={() => navigate(MODULE_PATHS[MODULES.WARRANTY])} sx={{ alignSelf: 'flex-start' }}>
                  Open Warranty
                </Button>
              )}
              {actionError && !asking && <Alert severity="error">{actionError}</Alert>}
            </Stack>
          )}
        </AsyncContent>
      </Box>

      {proposal && ['draft', 'sent', 'accepted'].includes(proposal.status) && (
        <Stack direction="row" spacing={1.5} useFlexGap sx={{ px: 3, py: 2, borderTop: 1, borderColor: 'divider', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          <Button color="error" onClick={() => setAsking('cancel')} disabled={busy} sx={{ mr: 'auto' }}>
            Cancel proposal
          </Button>
          {proposal.status === 'draft' && (
            <>
              <Button variant="outlined" startIcon={<EditOutlined />} onClick={() => setEditing(true)} disabled={busy}>
                Edit
              </Button>
              <Button
                variant="contained"
                startIcon={<SendRounded />}
                onClick={() => act('send', {}, (p) => `${p.id} sent to ${p.customer.name}. Valid until ${formatDate(p.validUntil)}.`)}
                loading={busy}
              >
                Send to customer
              </Button>
            </>
          )}
          {proposal.status === 'sent' && (
            <>
              <Button variant="outlined" color="error" startIcon={<HighlightOffRounded />} onClick={() => setAsking('rejected')} disabled={busy}>
                Rejected
              </Button>
              <Button variant="outlined" startIcon={<EditNoteRounded />} onClick={() => setAsking('changes')} disabled={busy}>
                Changes requested
              </Button>
              <Button
                variant="contained"
                color="success"
                startIcon={<CheckCircleOutlineRounded />}
                onClick={() => act('decision', { decision: 'accepted' }, (p) => `${p.customer.name} accepted ${p.id}.`)}
                loading={busy}
              >
                Accepted
              </Button>
            </>
          )}
          {proposal.status === 'accepted' && (
            <Button variant="contained" startIcon={<VerifiedUserOutlined />} onClick={() => setInstalling(true)} disabled={busy}>
              Mark installed
            </Button>
          )}
        </Stack>
      )}

      {asking && (
        <ReasonDialog
          key={asking}
          open
          title={ASK[asking].title}
          message={ASK[asking].message}
          reasons={ASK[asking].reasons}
          confirmLabel={ASK[asking].confirm}
          confirmColor={ASK[asking].color}
          fieldLabel={ASK[asking].field}
          busy={busy}
          error={actionError}
          onConfirm={answer}
          onCancel={() => {
            setAsking(null)
            setActionError(null)
          }}
        />
      )}
      {editing && (
        <ProposalEditor
          proposal={proposal}
          onClose={() => setEditing(false)}
          onSaved={(updated) => {
            setEditing(false)
            changed(updated, `${updated.id} saved.`)
          }}
        />
      )}
      {installing && (
        <InstallDialog
          proposal={proposal}
          onClose={() => setInstalling(false)}
          onInstalled={(updated) => {
            setInstalling(false)
            changed(updated, `${updated.id} installed. ${updated.registrations.length} ${updated.registrations.length === 1 ? 'unit' : 'units'} registered for warranty.`)
          }}
        />
      )}
    </Drawer>
  )
}
