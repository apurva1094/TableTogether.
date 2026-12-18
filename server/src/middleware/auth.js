import jwt from 'jsonwebtoken';
import { User } from '../models.js';

export async function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ message: 'Sign in required' });
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(payload.id).select('_id name email');
    if (!user) return res.status(401).json({ message: 'Account not found. Please sign in again.' });
    req.user = { id: String(user._id), name: user.name, email: user.email };
    next();
  } catch {
    return res.status(401).json({ message: 'Session expired. Please sign in again.' });
  }
}
