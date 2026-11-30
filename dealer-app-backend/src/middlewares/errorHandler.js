import { HttpError } from '../utils/httpError.js'

export function notFoundHandler(req, res) {
  res.status(404).json({ message: `No route for ${req.method} ${req.originalUrl}` })
}

// Express 5 forwards errors from async handlers here automatically.
export function errorHandler(error, req, res, _next) {
  if (error instanceof HttpError) {
    res.status(error.status).json({ message: error.message })
    return
  }
  // A body over its size limit (e.g. a claim photo over 5 MB).
  if (error.type === 'entity.too.large') {
    const photo = req.path.includes('claim-photos')
    res.status(413).json({ message: photo ? 'The file is too large. Each photo can be at most 5 MB.' : 'The request is too large.' })
    return
  }
  // Malformed JSON body.
  if (error.type === 'entity.parse.failed') {
    res.status(400).json({ message: 'Request body is not valid JSON.' })
    return
  }
  console.error(error)
  res.status(500).json({ message: 'Something went wrong. Please try again.' })
}
