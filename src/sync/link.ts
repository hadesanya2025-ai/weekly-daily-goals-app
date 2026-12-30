// Sign-in by pasted email link. The installed iPhone app cannot receive the emailed link (it opens
// in Safari, whose storage is separate), so the user copies the link and pastes it into the app,
// which opens it itself. The PKCE verifier saved when the link was requested is in this app's
// storage, so the redirect back here completes the sign-in.

/** Returns the link to open, or an error message. Only Supabase verify links for this project pass. */
export function checkSignInLink(pasted: string, supabaseUrl: string): { url: string } | { error: string } {
  const text = pasted.trim();
  let link: URL;
  try {
    link = new URL(text);
  } catch {
    return { error: 'That is not a link. Copy the whole "Log In" link from the email.' };
  }
  let project: URL;
  try {
    project = new URL(supabaseUrl);
  } catch {
    return { error: 'Sync is not set up.' };
  }
  if (link.protocol !== 'https:' || link.host !== project.host || !link.pathname.startsWith('/auth/v1/verify')) {
    return { error: 'That link is not from your sign-in email. Copy the "Log In" link in the latest email.' };
  }
  return { url: link.toString() };
}
