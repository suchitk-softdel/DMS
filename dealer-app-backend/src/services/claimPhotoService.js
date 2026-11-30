import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { ROOT_DIR } from '../config/env.js'
import { prisma } from '../db/prisma.js'
import { badRequest, HttpError } from '../utils/httpError.js'

// Proof for warranty claims: photos the dealer uploads before submitting the
// claim (1 to 5 images, JPG or PNG, up to 5 MB each). The file goes to disk
// under uploads/claims/<id>.<ext>; the ClaimPhoto row records the dealer and,
// once the claim is sent, the claim. Only that dealer and its manufacturer
// can see a photo.

export const MAX_PHOTOS = 5
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024

// UPLOAD_DIR lets tests write somewhere temporary.
const uploadDir = () => process.env.UPLOAD_DIR ?? path.join(ROOT_DIR, 'uploads', 'claims')

// The file's first bytes decide its type, not its name or the browser's word.
const TYPES = [
  { mimeType: 'image/jpeg', ext: 'jpg', magic: [0xff, 0xd8, 0xff] },
  { mimeType: 'image/png', ext: 'png', magic: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
]
const detectType = (data) => TYPES.find((t) => t.magic.every((byte, i) => data[i] === byte)) ?? null
const extOf = (mimeType) => (mimeType === 'image/png' ? 'png' : 'jpg')
const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

// data: the raw image (a Buffer). -> { id, mimeType, size }
export async function saveClaimPhoto(user, data) {
  if (!Buffer.isBuffer(data) || data.length === 0) throw badRequest('Upload a JPG or PNG image.')
  if (data.length > MAX_PHOTO_BYTES) throw new HttpError(413, 'Each photo can be at most 5 MB.')
  const type = detectType(data)
  if (!type) throw badRequest('Only JPG and PNG images can be uploaded.')

  const id = randomUUID()
  await mkdir(uploadDir(), { recursive: true })
  await writeFile(path.join(uploadDir(), `${id}.${type.ext}`), data)
  await prisma.claimPhoto.create({ data: { id, dealerId: user.dealerId, mimeType: type.mimeType, size: data.length, uploadedById: user.id } })
  return { id, mimeType: type.mimeType, size: data.length }
}

// Checks the photo ids sent with a new claim: 1 to 5, uploaded by this dealer,
// not used by another claim yet. Throws 400 otherwise.
export async function checkClaimPhotos(dealerId, photoIds) {
  const ids = [...new Set(photoIds)]
  if (ids.length < 1) throw badRequest('Add at least one photo as proof.')
  if (ids.length > MAX_PHOTOS) throw badRequest(`Add at most ${MAX_PHOTOS} photos.`)
  const found = await prisma.claimPhoto.count({ where: { id: { in: ids }, dealerId, claimId: null } })
  if (found !== ids.length) throw badRequest('A photo is missing or already used. Upload the photos again.')
  return ids
}

// The image of one photo, if this user may see it, else null.
// Dealer users: their own dealership's photos. Manufacturer users: photos of their dealers.
export async function readClaimPhoto(user, photoId) {
  if (!ID_PATTERN.test(photoId)) return null
  const photo = await prisma.claimPhoto.findUnique({
    where: { id: photoId },
    select: { id: true, mimeType: true, dealerId: true, dealer: { select: { manufacturerId: true } } },
  })
  if (!photo) return null
  const allowed = user.dealerId ? photo.dealerId === user.dealerId : Boolean(user.manufacturerId) && photo.dealer.manufacturerId === user.manufacturerId
  if (!allowed) return null
  const data = await readFile(path.join(uploadDir(), `${photo.id}.${extOf(photo.mimeType)}`)).catch(() => null)
  return data ? { data, mimeType: photo.mimeType } : null
}

// Sends a photo with headers that keep the browser from guessing another type.
export function sendPhoto(res, photo) {
  res.set({ 'Content-Type': photo.mimeType, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' })
  res.send(photo.data)
}
