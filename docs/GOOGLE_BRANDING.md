# Google's sign-in screen: Strata's name and logo

Groundwork for [the Drive plan](DRIVE_PLAN.md). Nothing here switches Google sign-in on. Google's rules were read on 29 December 2026:
[branding](https://support.google.com/cloud/answer/15549049), [brand check](https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification),
[requirements](https://support.google.com/cloud/answer/13464321), [test and production](https://support.google.com/cloud/answer/15549945),
[Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth).

## Done on 29 December 2026

Google verified the name and logo, and they are published. The project is **Strata**, ID `strata-519210`, without billing, in the owner's Google account;
the app is External and In production. mohak.codes is proven by a TXT record in Cloudflare, which has to stay.

- Changing the name, logo, links or domains there means another check.
- No client, secret, Drive API or scope exists yet. How to make them, in this same project: [NEEDS_OWNER.md](NEEDS_OWNER.md), 5b.
- The dashboard's sign-in uses another project, "Mohak Mandwani". Leave it alone.

## What people will see

- Before Google's brand check: only the domain, no name and no logo.
- After it: **Strata** and its logo, with links to the privacy policy and terms. The support address shows when the name is pressed.
- Supabase's address appears only if Google sends people back to Supabase. The plan sends them back to strata.mohak.codes, so it must stay that way.

## Settled, marked *(check)* in the plan

- `drive.file` is non-sensitive. It needs the brand check and no security review.
- The brand check is mostly automatic and takes minutes. If a person has to look, 2 to 3 working days.
- An app left in Testing loses Drive access after 7 days, so it has to be In production.

## Order

1. **The site** (built, on the branch `google-ready`): `/about`, `/privacy`, `/terms`, and a home page that says what Strata is and links to them
   without scripts. A home page without the app's name in its text is a common reason for failing.
2. **Search Console**: add `mohak.codes` as a *Domain* property and put its TXT record into Cloudflare. Use the Google account that will own the project.
3. **Google Cloud**: a new project, then Google Auth Platform with the answers below, audience *External*.
4. **Publish app**, then **Verify branding**, and publish the branding when it is ready.

Leave for later: the web client and its secret. Google deletes clients that go unused for 6 months, and the secret has no use before the
feature exists. Also the Drive API and the `drive.file` scope: Google wants scopes that match what the app really does. Neither changes the name or
the logo. Changing the name, logo or links later means another brand check.

## Answers for the form

| | |
|---|---|
| App name | Strata |
| User support email | Has to be the signed-in Google address or a Google Group. **Everyone can see it on the sign-in screen** |
| Logo | [google/logo-120.png](google/logo-120.png), 120 x 120 |
| Home page | https://strata.mohak.codes/about |
| Privacy policy | https://strata.mohak.codes/privacy |
| Terms | https://strata.mohak.codes/terms |
| Authorized domain | mohak.codes |
| Developer contact | hey@mohak.codes |

## Since Drive is built

- A song loaded from Drive must not reach `lib/state/titles.ts`. Google limits what its data may be used for, and `/privacy` says it is left out.
- `/about` and `/privacy` say "not switched on yet" until the site is built with Google's two settings, and describe what is built after that.
  A change to what Strata asks Google for, keeps or sends has to be a change there too.
- Google's button follows https://developers.google.com/identity/branding-guidelines: its own picture (`public/google-g.png`), white, "Continue with Google".
