import { auth } from '@/auth'
import { redirect } from 'next/navigation'
import NewPlanForm from './NewPlanForm'
import { prisma } from '@/lib/prisma'
import { inboxAddress } from '@/lib/inbox'

export default async function PlansPage({ searchParams }: { searchParams: Promise<{ savePlace?: string; saveStory?: string; from?: string; import?: string }> }) {
  const { savePlace, saveStory, from, import: openImport } = await searchParams
  // Post → Another trip lands here too: the same new-trip step and planner, in the past tense, minus Plan with AI.
  const posting = from === 'post'
  const userId = (await auth())?.user?.id
  if (!userId) redirect('/login?callbackUrl=%2Fplan')
  // Their Postcard address, offered in the import panel as another way in.
  const inboxToken = (await prisma.user.findUnique({ where: { id: userId }, select: { inboxToken: true } }))?.inboxToken
  return <div className="mx-auto max-w-2xl px-4 py-7 text-ink">
    <section aria-labelledby="start-planning-heading" className="bg-transparent">
      <header className="mb-5 px-1">
        <h1 id="start-planning-heading" className="type-display max-w-sm">{posting ? 'Tell us about your trip' : 'Your next trip starts here'}</h1>
        <p className="mt-2 text-sm text-muted">{posting ? 'Add the places you went, then post it when you’re ready.' : 'Collect places now. Add details later.'}</p>
      </header>
      <NewPlanForm inboxAddress={inboxToken ? inboxAddress(inboxToken) : null} saveStory={typeof saveStory === 'string' && saveStory.length <= 200 ? saveStory : undefined} savePlace={typeof savePlace === 'string' && savePlace.length <= 200 ? savePlace : undefined} past={posting} initialImport={openImport === '1'} />
    </section>
  </div>
}
