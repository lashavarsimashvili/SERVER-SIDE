import mongoose from 'mongoose'
const { Schema, model } = mongoose
const ref = { type: Schema.Types.ObjectId, ref: 'User', required: true }
export const User = model(
  'User',
  new Schema(
    {
      name: String,
      email: { type: String, unique: true, required: true },
      password: { type: String, select: false },
      role: { type: String, enum: ['user', 'admin'], default: 'user' },
      blocked: { type: Boolean, default: false },
      version: { type: Number, default: 0 },
      saved: [String],
      done: [String],
      vine: { name: String, region: String, variety: String, area: Number },
    },
    { timestamps: true },
  ),
)
const common = {
  owner: ref,
  photo: { type: Buffer, select: false },
  hasPhoto: Boolean,
  region: String,
  title: String,
  category: String,
  body: String,
}
export const Question = model(
  'Question',
  new Schema(
    {
      ...common,
      likes: [{ type: Schema.Types.ObjectId, ref: 'User' }],
      replies: [
        {
          owner: ref,
          text: String,
          likes: [{ type: Schema.Types.ObjectId, ref: 'User' }],
          createdAt: { type: Date, default: Date.now },
        },
      ],
    },
    { timestamps: true },
  ),
)
export const Listing = model(
  'Listing',
  new Schema(
    { ...common, price: Number, contact: String },
    { timestamps: true },
  ),
)
export function account(u) {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    saved: u.saved,
    done: u.done,
    vine: u.vine?.name ? u.vine : null,
  }
}
export function present(d, viewer) {
  const common = {
    id: d.id,
    owner: d.owner.id,
    user: d.owner.name,
    title: d.title,
    category: d.category,
    region: d.region,
    body: d.body,
    createdAt: d.createdAt,
    photo: d.hasPhoto
      ? '/api/' +
        (d instanceof Listing ? 'listings' : 'questions') +
        '/' +
        d.id +
        '/image?v=' +
        d.updatedAt.getTime()
      : '',
  }
  return d instanceof Listing
    ? { ...common, price: d.price, contact: d.contact }
    : {
        ...common,
        likes: d.likes.length,
        liked: !!viewer && d.likes.includes(viewer._id),
        // Stable sort keeps the original posting order for tied replies.
        replies: d.replies
          .map((r) => ({
            id: r.id,
            user: r.owner.name,
            owner: r.owner.id,
            text: r.text,
            likes: r.likes.length,
            liked: !!viewer && r.likes.includes(viewer._id),
          }))
          .sort((a, b) => b.likes - a.likes),
      }
}
