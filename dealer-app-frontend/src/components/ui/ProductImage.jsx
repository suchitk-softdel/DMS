import { useState } from 'react'
import Box from '@mui/material/Box'
import Inventory2Outlined from '@mui/icons-material/Inventory2Outlined'

/**
 * Product photo for lists, pickers, cards and drawers.
 * product: { sku, name, imageUrl } - imageUrl is a file in public/products
 *   (e.g. /products/SC680.png). With no imageUrl, or when the file can't be
 *   loaded, a grey box icon is shown instead, so the layout never breaks.
 * size: width and height in px (default 40).
 * fill: take the full width of the parent, `size` px high (for cards).
 */
export default function ProductImage({ product, size = 40, fill = false }) {
  const [failed, setFailed] = useState(false)
  const src = product?.imageUrl
  const frame = {
    width: fill ? '100%' : size,
    height: size,
    flexShrink: 0,
    borderRadius: fill ? '10px' : 1,
    border: fill ? 0 : 1,
    borderColor: 'divider',
    bgcolor: fill ? '#f7f8fa' : '#fff',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  }

  if (!src || failed) {
    return (
      <Box aria-hidden sx={{ ...frame, bgcolor: 'action.hover', color: 'text.disabled' }}>
        <Inventory2Outlined sx={{ fontSize: Math.round(Math.min(size, 120) * 0.45) }} />
      </Box>
    )
  }
  return (
    <Box sx={frame}>
      <Box
        component="img"
        src={src}
        alt={product.name ?? product.sku ?? ''}
        loading="lazy"
        onError={() => setFailed(true)}
        sx={{ width: '100%', height: '100%', objectFit: 'contain', p: fill ? 1.5 : '2px' }}
      />
    </Box>
  )
}
