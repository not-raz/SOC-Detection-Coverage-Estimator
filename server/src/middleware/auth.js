/** JWT bearer auth. Small on purpose: one issuer, one verifier. */
import jwt from 'jsonwebtoken'
import { config } from '../config.js'

export function signToken(user) {
  return jwt.sign({ sub: user.id, username: user.username }, config.auth.jwtSecret, {
    expiresIn: config.auth.expiresIn,
  })
}

export function requireAuth(req, res, next) {
  const header = req.headers.authorization ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : null
  if (!token) {
    return res.status(401).json({ error: 'missing bearer token' })
  }
  try {
    const payload = jwt.verify(token, config.auth.jwtSecret)
    req.user = { id: payload.sub, username: payload.username }
    next()
  } catch {
    res.status(401).json({ error: 'invalid or expired token' })
  }
}
