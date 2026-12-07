'use client'

import { useState, useTransition } from 'react'
import { deleteSpamAccount } from '@/actions/safety'

// Admin: accounts whose name is really a link (spam bots, #250), each with Delete (lib/spamNames, actions/safety).
export default function SpamAccounts({ accounts }: { accounts: { id: string; name: string; joined: string }[] }) {
  const [gone, setGone] = useState<string[]>([])
  const [error, setError] = useState('')
  const [pending, startTransition] = useTransition()
  const shown = accounts.filter(account => !gone.includes(account.id))
  return <section className="panel mb-6 p-5">
    <h2 className="type-label text-ink">Spam accounts</h2>
    <p className="mt-1 text-sm text-muted">Accounts whose name is a link or web address. Delete removes the account and everything in it, and takes it off the email list.</p>
    {shown.length ? <ul className="mt-3 divide-y divide-line-soft">{shown.map(account => <li key={account.id} className="flex items-center gap-3 py-2">
      <span className="min-w-0 flex-1"><a href={`/user/${account.id}`} className="block truncate text-sm text-ink">{account.name}</a><span className="block text-xs text-muted">Joined {account.joined}</span></span>
      <button type="button" disabled={pending} onClick={() => startTransition(async () => { setError(''); const result = await deleteSpamAccount(account.id); if (result.error) setError(result.error); else setGone(current => [...current, account.id]) })} className="btn btn-danger btn-sm">Delete</button>
    </li>)}</ul> : <p className="mt-3 text-sm text-muted">None right now.</p>}
    {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
  </section>
}
