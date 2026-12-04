import { formatCurrency, formatDate } from '@/lib/format'

const money = (value) => formatCurrency(value, { decimals: 2 })
const escape = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

/**
 * Opens the proposal as a printable page in a new tab and starts printing, so
 * the dealer can print it or save it as a PDF to share with the customer.
 * dealerName: shown as the sender.
 */
export function printProposal(proposal, dealerName = '') {
  const rows = proposal.items
    .map(
      (item) => `<tr>
        <td><strong>${escape(item.product.sku)}</strong><br><span class="muted">${escape(item.product.name)}</span></td>
        <td class="num">${item.quantity}</td>
        <td class="num">${money(item.unitPrice)}</td>
        <td class="num">${money(item.amount)}</td>
      </tr>`,
    )
    .join('')
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>Proposal ${escape(proposal.id)}</title>
<style>
  body { font-family: Arial, Helvetica, sans-serif; color: #1f2937; margin: 40px; font-size: 14px; }
  h1 { margin: 0; font-size: 26px; color: #0f3d4c; }
  .muted { color: #6b7280; }
  .head { display: flex; justify-content: space-between; border-bottom: 3px solid #0f766e; padding-bottom: 16px; margin-bottom: 24px; }
  .box { background: #f3f4f6; border-radius: 8px; padding: 12px 16px; margin-bottom: 20px; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th { text-align: left; background: #0f3d4c; color: #fff; padding: 8px; font-size: 13px; }
  td { padding: 8px; border-bottom: 1px solid #e5e7eb; vertical-align: top; }
  .num { text-align: right; white-space: nowrap; }
  .total td { font-weight: bold; font-size: 16px; border-bottom: 0; }
  .sign { display: flex; gap: 48px; margin-top: 56px; }
  .sign div { flex: 1; border-top: 1px solid #9ca3af; padding-top: 6px; }
</style></head><body>
  <div class="head">
    <div><h1>Proposal</h1><div class="muted">${escape(proposal.id)} · revision ${proposal.revision}</div></div>
    <div style="text-align:right"><strong>${escape(dealerName)}</strong><br>
      <span class="muted">Date: ${formatDate(proposal.sentAt ?? proposal.updatedAt)}</span>
      ${proposal.validUntil ? `<br><span class="muted">Valid until: ${formatDate(proposal.validUntil)}</span>` : ''}
    </div>
  </div>
  <div class="box"><strong>Prepared for:</strong> ${escape(proposal.customer.name)}, ${escape(proposal.customer.city)}${proposal.customer.phone ? ` · ${escape(proposal.customer.phone)}` : ''}</div>
  <div><strong>Your requirement</strong><p>${escape(proposal.requirement).replace(/\n/g, '<br>')}</p></div>
  <table>
    <thead><tr><th>Product</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Amount</th></tr></thead>
    <tbody>${rows}<tr class="total"><td colspan="3">Total</td><td class="num">${money(proposal.total)}</td></tr></tbody>
  </table>
  <p class="muted">Prices include supply of the products listed. Equipment carries the manufacturer's warranty from the install date.</p>
  <div class="sign"><div>Customer signature</div><div>Date</div></div>
  <script>window.onload = () => window.print()</script>
</body></html>`
  const win = window.open('', '_blank')
  if (!win) return false
  win.document.write(html)
  win.document.close()
  return true
}
