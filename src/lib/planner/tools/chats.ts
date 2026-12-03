import { prisma } from '@/lib/prisma'
import { fail, ok, text, type PlannerTool } from '../types'

// One of the traveler's earlier Plan with AI conversations, in full: the planner otherwise only has each earlier chat's
// notes ("I can only see my notes from it").
const MAX_CHARS = 30000

export const readChat: PlannerTool = {
  name: 'read_chat',
  description: 'Reads one of the traveler\'s earlier conversations with you in full (their messages, your replies and the places you suggested), by its id from <earlier_chats_about_this_trip>. Use it when they refer to something discussed there that its notes don\'t cover.',
  inputSchema: { type: 'object', additionalProperties: false, required: ['chat_id'], properties: { chat_id: { type: 'string' } } },
  async run(input, { userId }) {
    const chat = await prisma.planChat.findFirst({ where: { id: text(input.chat_id, 40), userId }, select: { updatedAt: true, turns: true } })
    if (!chat) return fail('No earlier chat with that id.')
    const lines = (Array.isArray(chat.turns) ? chat.turns as { role?: string; text?: string; recommendations?: { name: string; destination?: string }[] }[] : []).flatMap(turn =>
      turn.role === 'user' && turn.text ? [`Traveler: ${turn.text}`]
        : turn.role === 'assistant' && turn.text ? [`You: ${turn.text}${turn.recommendations?.length ? `\n(Suggested: ${turn.recommendations.map(rec => rec.name).join(', ')})` : ''}`] : [])
    // The end of a long conversation matters most: keep the latest turns that fit.
    let kept = '', size = 0
    for (const line of lines.reverse()) { if (size + line.length > MAX_CHARS) break; kept = `${line}\n\n${kept}`; size += line.length }
    return ok(`Conversation last updated ${chat.updatedAt.toISOString().slice(0, 10)}:\n\n${kept.trim() || '(empty)'}`)
  },
}
