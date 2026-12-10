import { useState } from 'react'
import Box from '@mui/material/Box'
import Inventory2Outlined from '@mui/icons-material/Inventory2Outlined'

/**
 * Small product photo for lists, pickers and drawers.
 * product: { sku, name, imageUrl } - imageUrl is a file in public/products
 *   (e.g. /products/SC680.png). With no imageUrl, or when the file can't be
 *   loaded, a grey box icon is shown instead, so the layout never breaks.
 * size: width and height in px (default 40).
 */
export default function ProductImage({ product, size = 40 }) {
  const [failed, setFailed] = useState(false)
  const src = product?.imageUrl
  const frame = {
    width: size,
    height: size,
    flexShrink: 0,
    borderRadius: 1,
    border: 1,
    borderColor: 'divider',
    bgcolor: '#fff',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  }

  if (!src || failed) {
    return (
      <Box aria-hidden sx={{ ...frame, bgcolor: 'action.hover', color: 'text.disabled' }}>
        <Inventory2Outlined sx={{ fontSize: Math.round(size * 0.55) }} />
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
        sx={{ width: '100%', height: '100%', objectFit: 'contain', p: '2px' }}
      />
    </Box>
  )
}
