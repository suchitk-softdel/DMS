import AddRounded from '@mui/icons-material/AddRounded'
import RequestQuoteOutlined from '@mui/icons-material/RequestQuoteOutlined'
import SearchRounded from '@mui/icons-material/SearchRounded'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import InputAdornment from '@mui/material/InputAdornment'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import AsyncContent from '@/components/patterns/AsyncContent'
import KpiGrid from '@/components/patterns/KpiGrid'
import SectionCard from '@/components/patterns/SectionCard'
import ProposalDrawer from '@/components/proposals/ProposalDrawer'
import ProposalEditor from '@/components/proposals/ProposalEditor'
import { daysLeft, proposalStatusLabel } from '@/components/proposals/proposalLabels'
import DataTable from '@/components/ui/DataTable'
import PageHeader from '@/components/ui/PageHeader'
import StatusChip from '@/components/ui/StatusChip'
import { formatCurrency, formatDate } from '@/lib/format'
import { useToast } from '@/lib/toast'
import { useAsyncData } from '@/lib/useAsyncData'
import { getProposals } from '@/services/dataService'

// Customer proposals: the customer shares a requirement (by phone or a visit),
// the dealer records it, picks products and prices and shares the proposal.
// The dealer then records the customer's answer (accepted, changes requested
// or rejected; no answer in 30 days = expired). An accepted job is marked
// installed with the serial numbers: stock goes down and the warranty is
// registered. See the backend's proposalService.js.

const money = (value) => formatCurrency(value, { decimals: 0 })

const FILTERS = [
  { value: '', label: 'All' },
  { value: 'draft', label: 'Draft' },
  { value: 'sent', label: 'Sent' },
  { value: 'accepted', label: 'Accepted' },
  { value: 'installed', label: 'Installed' },
  { value: 'closed', label: 'Closed' },
]

export default function Proposals() {
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  const [filter, setFilter] = useState('')
  const [search, setSearch] = useState('')
  const [term, setTerm] = useState('')
  const [creating, setCreating] = useState(false)
  const openId = params.get('proposal')

  // Search after the user stops typing.
  useEffect(() => {
    const timer = setTimeout(() => setTerm(search.trim()), 300)
    return () => clearTimeout(timer)
  }, [search])

  const load = useCallback(() => getProposals({ status: filter || undefined, search: term || undefined }), [filter, term])
  const { data, loading, error, reload, refresh } = useAsyncData(load)

  const open = (id) => setParams(id ? { proposal: id } : {}, { replace: true })

  const counts = data?.counts ?? {}
  const value = data?.value ?? {}
  const tiles = [
    { key: 'draft', label: 'Draft', value: counts.draft ?? 0, trend: { text: 'Not sent yet' } },
    { key: 'sent', label: 'Sent', value: counts.sent ?? 0, trend: { text: 'Waiting for answer' } },
    { key: 'accepted', label: 'Accepted', value: counts.accepted ?? 0, trend: { text: 'Ready to install' } },
    { key: 'installed', label: 'Installed', value: counts.installed ?? 0, trend: { text: `${money(value.installed ?? 0)} sold` } },
  ]

  const columns = [
    { field: 'id', headerName: 'Proposal', render: (p) => <Typography sx={{ fontWeight: 700, fontSize: 14 }}>{p.id}</Typography> },
    {
      field: 'customer',
      headerName: 'Customer',
      render: (p) => (
        <>
          <Typography sx={{ fontWeight: 600, fontSize: 14 }}>{p.customer.name}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {p.requirement}
          </Typography>
        </>
      ),
    },
    { field: 'units', headerName: 'Units', align: 'right' },
    { field: 'total', headerName: 'Total', align: 'right', render: (p) => formatCurrency(p.total, { decimals: 2 }) },
    {
      field: 'status',
      headerName: 'Status',
      render: (p) => (
        <Stack spacing={0.5} sx={{ alignItems: 'flex-start' }}>
          <StatusChip status={p.status} label={proposalStatusLabel(p.status)} sx={{ minWidth: 90, fontWeight: 600 }} />
          {p.status === 'sent' && p.validUntil && (
            <Typography variant="caption" color={daysLeft(p.validUntil) <= 5 ? 'warning.dark' : 'text.secondary'}>
              {daysLeft(p.validUntil)} days left
            </Typography>
          )}
          {p.status === 'draft' && p.changeRequest && (
            <Typography variant="caption" color="warning.dark">
              Changes requested
            </Typography>
          )}
        </Stack>
      ),
    },
    { field: 'updatedAt', headerName: 'Updated', render: (p) => formatDate(p.updatedAt) },
  ]

  return (
    <>
      <PageHeader
        title="Proposals"
        subtitle="Offer your customers products and prices, record their answer and mark the job installed"
        actions={
          <Button variant="contained" startIcon={<AddRounded />} onClick={() => setCreating(true)}>
            New proposal
          </Button>
        }
      />
      <Stack spacing={3}>
        <KpiGrid items={tiles} columns={4} loading={loading && !data} />

        <SectionCard
          title="Your proposals"
          subtitle={`Click a proposal to see it and move it to its next step. A sent proposal is valid for ${data?.validDays ?? 30} days.`}
          actions={
            <TextField
              size="small"
              placeholder="Search number, customer or need"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchRounded fontSize="small" /></InputAdornment> }, htmlInput: { 'aria-label': 'Search proposals' } }}
              sx={{ mt: 1, width: { xs: 200, sm: 280 } }}
            />
          }
        >
          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', mb: 2 }}>
            {FILTERS.map((f) => {
              const count = f.value ? counts[f.value] : Object.entries(counts).filter(([k]) => k !== 'closed').reduce((sum, [, n]) => sum + n, 0)
              return (
                <Chip
                  key={f.value || 'all'}
                  label={data ? `${f.label} (${count ?? 0})` : f.label}
                  onClick={() => setFilter(f.value)}
                  color={filter === f.value ? 'primary' : 'default'}
                  variant={filter === f.value ? 'filled' : 'outlined'}
                />
              )
            })}
          </Stack>
          <AsyncContent loading={loading && !data} error={error} onRetry={reload}>
            {data &&
              (data.proposals.length === 0 && !filter && !term ? (
                <Stack spacing={1.5} sx={{ alignItems: 'center', py: 5, color: 'text.secondary', textAlign: 'center' }}>
                  <RequestQuoteOutlined sx={{ fontSize: 40 }} />
                  <Typography>No proposals yet. When a customer shares a requirement, create a proposal for it.</Typography>
                  <Button variant="contained" startIcon={<AddRounded />} onClick={() => setCreating(true)}>
                    New proposal
                  </Button>
                </Stack>
              ) : (
                <Box>
                  <DataTable dense columns={columns} rows={data.proposals} onRowClick={(p) => open(p.id)} emptyMessage="No proposals match." />
                </Box>
              ))}
          </AsyncContent>
        </SectionCard>
      </Stack>

      {creating && (
        <ProposalEditor
          onClose={() => setCreating(false)}
          onSaved={(proposal) => {
            setCreating(false)
            toast(`${proposal.id} saved as draft for ${proposal.customer.name}.`)
            refresh()
            open(proposal.id)
          }}
        />
      )}
      <ProposalDrawer key={openId} proposalId={openId} onClose={() => open(null)} onChanged={refresh} />
    </>
  )
}
