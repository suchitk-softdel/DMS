import AddAPhotoOutlined from '@mui/icons-material/AddAPhotoOutlined'
import CloseRounded from '@mui/icons-material/CloseRounded'
import ErrorOutlineRounded from '@mui/icons-material/ErrorOutlineRounded'
import Box from '@mui/material/Box'
import CircularProgress from '@mui/material/CircularProgress'
import IconButton from '@mui/material/IconButton'
import Stack from '@mui/material/Stack'
import Tooltip from '@mui/material/Tooltip'
import Typography from '@mui/material/Typography'
import { useEffect, useRef, useState } from 'react'
import { uploadClaimPhoto } from '@/services/dataService'

// Proof for a warranty claim: 1 to 5 photos (JPG or PNG, up to 5 MB each).
// Each photo uploads as soon as it is picked; the claim is sent with their ids.
//   photos: [{ key, preview, status: 'uploading' | 'done' | 'error', id?, error? }]
//   setPhotos: state setter from the dialog (takes a value or an updater)
const MAX_PHOTOS = 5
const MAX_BYTES = 5 * 1024 * 1024
const TYPES = ['image/jpeg', 'image/png']
const TILE = 88
let nextKey = 0

export default function ClaimPhotoPicker({ photos, setPhotos, showError = false, disabled = false }) {
  const inputRef = useRef(null)
  const [message, setMessage] = useState(null)
  const [dragging, setDragging] = useState(false)

  // Free the preview images when the dialog closes.
  const latest = useRef(photos)
  useEffect(() => {
    latest.current = photos
  }, [photos])
  useEffect(() => () => latest.current.forEach((p) => URL.revokeObjectURL(p.preview)), [])

  const add = (fileList) => {
    setMessage(null)
    const room = MAX_PHOTOS - photos.length
    const accepted = []
    for (const file of fileList) {
      if (!TYPES.includes(file.type)) {
        setMessage(`${file.name}: only JPG and PNG images can be added.`)
        continue
      }
      if (file.size > MAX_BYTES) {
        setMessage(`${file.name} is larger than 5 MB.`)
        continue
      }
      if (accepted.length >= room) {
        setMessage(`You can add at most ${MAX_PHOTOS} photos.`)
        break
      }
      accepted.push({ key: `photo-${(nextKey += 1)}`, file, preview: URL.createObjectURL(file), status: 'uploading' })
    }
    if (!accepted.length) return
    setPhotos((prev) => [...prev, ...accepted])
    for (const item of accepted) {
      uploadClaimPhoto(item.file)
        .then(({ id }) => setPhotos((prev) => prev.map((p) => (p.key === item.key ? { ...p, status: 'done', id } : p))))
        .catch((e) => setPhotos((prev) => prev.map((p) => (p.key === item.key ? { ...p, status: 'error', error: e.message } : p))))
    }
  }

  const remove = (key) => {
    setPhotos((prev) => {
      const gone = prev.find((p) => p.key === key)
      if (gone) URL.revokeObjectURL(gone.preview)
      return prev.filter((p) => p.key !== key)
    })
    setMessage(null)
  }

  const empty = photos.length === 0
  return (
    <Box>
      <Typography sx={{ fontWeight: 600, color: showError && empty ? 'error.main' : 'text.primary' }}>Add attachment *</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.25 }}>
        1 to {MAX_PHOTOS} photos of the fault or the serial number label · JPG or PNG, up to 5 MB each
      </Typography>

      <Stack
        direction="row"
        useFlexGap
        sx={{ flexWrap: 'wrap', gap: 1.25, p: 1, mx: -1, borderRadius: 2, outline: dragging ? '2px dashed' : 'none', outlineColor: 'primary.main' }}
        onDragOver={(e) => {
          e.preventDefault()
          if (!disabled) setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          if (!disabled) add([...e.dataTransfer.files])
        }}
      >
        {photos.map((p) => (
          <Box
            key={p.key}
            sx={{
              position: 'relative',
              width: TILE,
              height: TILE,
              borderRadius: 2,
              overflow: 'hidden',
              border: 2,
              borderColor: p.status === 'error' ? 'error.main' : 'divider',
              bgcolor: 'background.default',
            }}
          >
            <Box component="img" src={p.preview} alt="Claim photo" sx={{ width: '100%', height: '100%', objectFit: 'cover', opacity: p.status === 'uploading' ? 0.45 : 1 }} />
            {p.status === 'uploading' && (
              <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}>
                <CircularProgress size={26} aria-label="Uploading" />
              </Box>
            )}
            {p.status === 'error' && (
              <Tooltip title={p.error ?? 'Upload failed'}>
                <ErrorOutlineRounded sx={{ position: 'absolute', left: 6, bottom: 6, color: 'error.main', bgcolor: 'background.paper', borderRadius: '50%' }} />
              </Tooltip>
            )}
            <IconButton
              size="small"
              aria-label="Remove photo"
              onClick={() => remove(p.key)}
              disabled={disabled}
              sx={{ position: 'absolute', top: 4, right: 4, bgcolor: 'rgba(0,0,0,0.55)', color: '#fff', '&:hover': { bgcolor: 'rgba(0,0,0,0.75)' }, p: 0.25 }}
            >
              <CloseRounded sx={{ fontSize: 16 }} />
            </IconButton>
          </Box>
        ))}

        {photos.length < MAX_PHOTOS && (
          <Box
            component="button"
            type="button"
            disabled={disabled}
            onClick={() => inputRef.current?.click()}
            sx={{
              width: TILE,
              height: TILE,
              borderRadius: 2,
              border: '2px dashed',
              borderColor: showError && empty ? 'error.main' : 'divider',
              bgcolor: 'transparent',
              color: 'text.secondary',
              cursor: 'pointer',
              display: 'grid',
              placeItems: 'center',
              alignContent: 'center',
              gap: 0.5,
              font: 'inherit',
              '&:hover': { borderColor: 'primary.main', color: 'primary.main' },
              '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 },
            }}
          >
            <AddAPhotoOutlined />
            <Typography component="span" sx={{ fontSize: 12.5, fontWeight: 600 }}>
              Add photo
            </Typography>
          </Box>
        )}
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png"
          multiple
          hidden
          onChange={(e) => {
            add([...e.target.files])
            e.target.value = ''
          }}
        />
      </Stack>

      {message && (
        <Typography variant="body2" color="error.main" sx={{ mt: 0.5 }}>
          {message}
        </Typography>
      )}
    </Box>
  )
}
