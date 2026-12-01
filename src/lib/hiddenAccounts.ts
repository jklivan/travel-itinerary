// Accounts used for testing the app: hidden from everyone but themselves (feeds, Explore, people lists, search,
// suggestions, likes, comments, alerts and their profile). No database import, so shared code can use it.
export const TEST_ACCOUNT_IDS = ['cmu7db5vj00000agm1jw9637i', 'cmwa0fohr000008kxwseve8zx', 'cmwf3wyid000007kzatnojdst', 'cmx4y2aab000002mhkmb79crz'] // the second: review@postcardtravel.app, for app directory reviewers; the third: claude-tests@postcardtravel.app, for Claude's checks on the preview (password in the Mac's Keychain, postcard-claude-tests); the fourth: google-review@postcardtravel.app, Google Play's reviewers (Keychain: postcard-google-review)

// The hidden accounts this viewer shouldn't see (all of them, unless they're one).
export const hiddenAccountsFor = (viewerId: string | null | undefined) => TEST_ACCOUNT_IDS.filter(id => id !== viewerId)
