import ManageSearchOutlined from '@mui/icons-material/ManageSearchOutlined'
import PaymentsOutlined from '@mui/icons-material/PaymentsOutlined'
import PendingActionsOutlined from '@mui/icons-material/PendingActionsOutlined'
import SearchIcon from '@mui/icons-material/Search'
import VerifiedRounded from '@mui/icons-material/VerifiedRounded'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Card from '@mui/material/Card'
import InputAdornment from '@mui/material/InputAdornment'
import LinearProgress from '@mui/material/LinearProgress'
import MenuItem from '@mui/material/MenuItem'
import Stack from '@mui/material/Stack'
import Table from '@mui/material/Table'
import TableBody from '@mui/material/TableBody'
import TableCell from '@mui/material/TableCell'
import TableContainer from '@mui/material/TableContainer'
import TableHead from '@mui/material/TableHead'
import TablePagination from '@mui/material/TablePagination'
import TableRow from '@mui/material/TableRow'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import { useEffect, useState } from 'react'
import EmptyState from '@/components/patterns/EmptyState'
import KpiGrid from '@/components/patterns/KpiGrid'
import NameWithInitial from '@/components/ui/NameWithInitial'
import PageHeader from '@/components/ui/PageHeader'
import StatusChip from '@/components/ui/StatusChip'
import ClaimReviewDrawer from '@/components/warranty/ClaimReviewDrawer'
import { CLAIM_STAGE_LABELS } from '@/components/warranty/claimLabels'
import { formatCurrency, formatDate } from '@/lib/format'
import { describeLiveEvent, useLiveEvents } from '@/lib/live'
import { useToast } from '@/lib/toast'
import { useAsyncData } from '@/lib/useAsyncData'
import { getClaimDeskSummary, getNetworkClaims } from '@/services/dataService'
import { usePermissions } from '@/lib/rbac'
import ProductImage from '@/components/ui/ProductImage'

// Warranty Management (manufacturer login): the warranty claims of every
// dealer in the network, and the decision on each one:
// Submitted -> Under review -> Approved or Rejected (with a reason) -> Reimbursed.
// Claim Insights shows the patterns; this page is where claims are decided.

const STAGES = ['submitted', 'underReview', 'approved', 'reimbursed', 'rejected']
const WAITING = new Set(['submitted', 'underReview'])
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

function buildKpis(summary, stage, showStage) {
  const { counts, aging, agingDays, toReimburse, approvalRate, decided } = summary
  return [
    {
      key: 'submitted',
      label: 'New claims',
      value: counts.submitted,
      accent: 'warning.main',
      icon: PendingActionsOutlined,
      trend: aging ? { text: `${aging} waiting over ${agingDays} days`, tone: 'negative' } : { text: 'Waiting for review' },
      onClick: () => showStage('submitted'),
      selected: stage === 'submitted',
    },
    {
      key: 'underReview',
      label: 'Under review',
      value: counts.underReview,
      accent: 'info.main',
      icon: ManageSearchOutlined,
      trend: { text: 'Approve or reject' },
      onClick: () => showStage('underReview'),
      selected: stage === 'underReview',
    },
    {
      key: 'approved',
      label: 'To reimburse',
      value: formatCurrency(toReimburse.value, { compact: true }),
      accent: 'secondary.main',
      icon: PaymentsOutlined,
      trend: { text: `${plural(toReimburse.count, 'approved claim')} to pay` },
      onClick: () => showStage('approved'),
      selected: stage === 'approved',
    },
    {
      key: 'rate',
      label: 'Approval rate',
      value: approvalRate === null ? '—' : `${Math.round(approvalRate * 100)}%`,
      accent: 'success.main',
      icon: VerifiedRounded,
      trend: { text: `${counts.rejected} rejected of ${plural(decided, 'decided claim')}` },
    },
  ]
}

export default function WarrantyManagement() {
  const toast = useToast()
  const { user } = usePermissions()
  const [stage, setStage] = useState('submitted')
  const [dealerId, setDealerId] = useState('all')
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [rowsPerPage, setRowsPerPage] = useState(25)
  const [list, setList] = useState({ key: null, items: [], total: 0, error: null })
  const [refresh, setRefresh] = useState(0)
  const [openClaimId, setOpenClaimId] = useState(null)

  const { data: summary, error: summaryError, reload: reloadSummary } = useAsyncData(getClaimDeskSummary)

  // A dealer filing a claim, or another desk user deciding one, updates the page at once.
  useLiveEvents((event) => {
    if (!event.action.startsWith('claim.')) return
    setRefresh((n) => n + 1)
    reloadSummary()
    if (event.by !== user?.id) {
      const message = describeLiveEvent(event)
      if (message) toast(message, 'info')
    }
  })

  // Search a moment after typing stops.
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim())
      setPage(0)
    }, 300)
    return () => clearTimeout(timer)
  }, [searchInput])

  const queryKey = JSON.stringify({
    stage,
    dealerId: dealerId === 'all' ? undefined : dealerId,
    search: search || undefined,
    limit: rowsPerPage,
    offset: page * rowsPerPage,
    refresh,
  })
  const loading = list.key !== queryKey

  useEffect(() => {
    let cancelled = false
    const request = JSON.parse(queryKey)
    delete request.refresh
    getNetworkClaims(request)
      .then((result) => !cancelled && setList({ key: queryKey, ...result, error: null }))
      .catch((error) => !cancelled && setList((previous) => ({ ...previous, key: queryKey, error })))
    return () => {
      cancelled = true
    }
  }, [queryKey])

  const showStage = (value) => {
    setStage(value)
    setPage(0)
  }
  const onMoved = (claim) => {
    toast(
      claim.stage === 'underReview'
        ? `${claim.id} is now under review.`
        : claim.stage === 'approved'
          ? `${claim.id} approved. ${claim.dealer.name} will be told.`
          : claim.stage === 'rejected'
            ? `${claim.id} rejected. ${claim.dealer.name} will see the reason.`
            : `${claim.id} marked reimbursed.`,
    )
    setRefresh((n) => n + 1)
    reloadSummary()
  }

  const waitingList = WAITING.has(stage)
  const agingDays = summary?.agingDays ?? 10

  return (
    <>
      <PageHeader title="Warranty Management" subtitle="Review and decide the warranty claims from your dealers" />

      <Stack spacing={3}>
        {summaryError && <Alert severity="error">{summaryError.message}</Alert>}
        <KpiGrid items={summary ? buildKpis(summary, stage, showStage) : []} loading={!summary && !summaryError} skeletonCount={4} columns={4} spacing={2.5} />

        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ alignItems: { md: 'center' }, flexWrap: 'wrap', rowGap: 2 }}>
          <TextField select size="small" label="Show" value={stage} onChange={(e) => showStage(e.target.value)} sx={{ minWidth: 220 }}>
            {STAGES.map((s) => (
              <MenuItem key={s} value={s}>
                {summary ? `${CLAIM_STAGE_LABELS[s]} (${summary.counts[s]})` : CLAIM_STAGE_LABELS[s]}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            size="small"
            label="Dealer"
            value={dealerId}
            onChange={(e) => {
              setDealerId(e.target.value)
              setPage(0)
            }}
            sx={{ minWidth: 260 }}
          >
            <MenuItem value="all">All dealers</MenuItem>
            {(summary?.dealers ?? []).map((d) => (
              <MenuItem key={d.id} value={d.id}>
                {d.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            size="small"
            placeholder="Search claim, serial number or dealer"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            sx={{ flexGrow: 1, minWidth: 220, maxWidth: { md: 380 } }}
            slotProps={{
              htmlInput: { 'aria-label': 'Search claim, serial number or dealer' },
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchIcon fontSize="small" />
                  </InputAdornment>
                ),
              },
            }}
          />
        </Stack>

        <Card sx={{ position: 'relative' }}>
          {loading && <LinearProgress sx={{ position: 'absolute', top: 0, left: 0, right: 0 }} aria-label="Loading claims" />}
          {list.error ? (
            <Box sx={{ p: 3 }}>
              <Alert severity="error" action={<Button onClick={() => setRefresh((n) => n + 1)}>Retry</Button>}>
                {list.error.message}
              </Alert>
            </Box>
          ) : (
            <>
              <TableContainer>
                <Table sx={{ minWidth: 820, tableLayout: 'fixed' }}>
                  <TableHead>
                    <TableRow>
                      <TableCell sx={{ width: '16%' }}>Claim</TableCell>
                      <TableCell sx={{ width: '27%' }}>Dealer</TableCell>
                      <TableCell sx={{ width: '15%' }}>Serial number</TableCell>
                      <TableCell sx={{ width: '13%' }}>Filed</TableCell>
                      <TableCell align="right" sx={{ width: '12%' }}>
                        Amount
                      </TableCell>
                      <TableCell sx={{ width: '17%', pl: 4 }}>{waitingList ? 'Days waiting' : 'Stage'}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {list.items.map((c) => {
                      const late = WAITING.has(c.stage) && c.ageDays > agingDays
                      return (
                        <TableRow
                          key={c.id}
                          hover
                          tabIndex={0}
                          onClick={() => setOpenClaimId(c.id)}
                          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setOpenClaimId(c.id))}
                          sx={{ cursor: 'pointer' }}
                        >
                          <TableCell>
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                              <ProductImage product={c.product} size={36} />
                              <Box sx={{ minWidth: 0 }}>
                                <Typography sx={{ fontWeight: 600 }}>{c.id}</Typography>
                                <Typography variant="body2" color="text.secondary" noWrap title={c.product.name}>
                                  {c.product.sku}
                                </Typography>
                              </Box>
                            </Box>
                          </TableCell>
                          <TableCell>
                            <NameWithInitial name={c.dealer.name} secondary={`${c.dealer.city}, ${c.dealer.state}`} />
                          </TableCell>
                          <TableCell>{c.serialNumber}</TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(c.filedAt)}</TableCell>
                          <TableCell align="right" sx={{ fontWeight: 600 }}>
                            {formatCurrency(c.amount)}
                          </TableCell>
                          <TableCell sx={{ pl: 4 }}>
                            {waitingList ? (
                              <Typography sx={{ fontWeight: 700, color: late ? 'error.main' : 'text.primary' }}>{plural(c.ageDays, 'day')}</Typography>
                            ) : (
                              <Box>
                                <StatusChip status={c.stage} label={CLAIM_STAGE_LABELS[c.stage]} sx={{ fontWeight: 600 }} />
                                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                                  {formatDate(c.stageChangedAt)}
                                </Typography>
                              </Box>
                            )}
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
              {!loading && list.items.length === 0 && (
                <EmptyState
                  title={waitingList ? 'Nothing waiting' : 'No claims here'}
                  message={search ? 'No claims match your search.' : waitingList ? 'Every claim at this stage has been handled.' : 'Try another dealer or stage.'}
                />
              )}
              <TablePagination
                component="div"
                count={list.total}
                page={page}
                onPageChange={(_, p) => setPage(p)}
                rowsPerPage={rowsPerPage}
                onRowsPerPageChange={(e) => {
                  setRowsPerPage(Number(e.target.value))
                  setPage(0)
                }}
                rowsPerPageOptions={[10, 25, 50, 100]}
              />
            </>
          )}
        </Card>
      </Stack>

      <ClaimReviewDrawer key={openClaimId ?? 'closed'} claimId={openClaimId} onClose={() => setOpenClaimId(null)} onMoved={onMoved} />
    </>
  )
}
