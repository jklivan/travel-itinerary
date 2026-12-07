// Names that are really ads: a web address or link in place of a name ("100k TL bonus… https://t.ly/EoZNP", #250).
// Refused at sign-up (actions/auth, auth) and listed on the admin page for deleting.
const LINK = /https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|co|ly|xyz|ru|tr|bet|win|link|site|online|top|info|biz|me|gg|cc|vip|club)\b(\/|$|\s)|\b(t|bit|tinyurl)\.\w+\//i
export const looksLikeSpamName = (name: string) => LINK.test(name)

// What the admin page searches for (the database can't run the pattern above, so it narrows with these first).
export const SPAM_NAME_HINTS = ['http', 'www.', '.ly/', '.com', 'bonus']
