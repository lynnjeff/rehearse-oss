# Rehearse

Rehearse is a mobile-first web app (a PWA) for live interview practice with an AI interviewer. You pick a target role and an interviewer attitude, then either talk live or go question by question. The phone times each answer, counts filler words, and keeps the pace. Afterward you get a written debrief and a progress chart.

Sign-in is a 6-digit email code, limited to one allowlisted address that you set.

**Built by directing Grok Bot agents.** The author is not a software engineer. The code was produced by AI agents (Grok Bot) that were directed, reviewed and shipped by a person. Read the code and test it for yourself before trusting it with real use.

This repository is source code only, not a hosted service. If you run a copy, you use your own Supabase, Vercel, Resend, and xAI accounts, and you pay for that usage yourself. Personal and other noncommercial use is free under the license below. For a commercial license, contact jeff@colienagroup.com.

## Stack

- [Next.js](https://nextjs.org) (App Router) and React, TypeScript
- [Supabase](https://supabase.com): Postgres, Auth (email 6-digit code), row level security. The schema lives in `supabase/migrations/`
- Hosting: built for [Vercel](https://vercel.com). Anything that runs Next.js can host it
- Email: [Resend](https://resend.com), for the sign-in code
- AI interviewer and written reviews: [xAI](https://x.ai) (Grok Voice, speech-to-text, text-to-speech, and Grok)

## Run it locally

You need Node.js 20 or newer, and `npm`. You also need a Supabase project (the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started) locally, or a hosted project).

```bash
git clone https://github.com/lynnjeff/rehearse-oss.git rehearse && cd rehearse
npm ci
cp .env.example .env.local
```

Fill in `.env.local`:

| Name | Who sees it | What it is |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Browser | Your Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Browser | The anon key. This one is meant to be public. Row Level Security is what protects the data. |
| `SUPABASE_SERVICE_ROLE_KEY` | Server only | Used to create the email code. Never put this in a `NEXT_PUBLIC_` name. |
| `RESEND_API_KEY` | Server only | Sends the 6-digit sign-in code |
| `RESEND_FROM` | Server only | The From address, for example `Rehearse <noreply@example.com>`. That domain has to be verified in Resend. |
| `XAI_API_KEY` | Server only | Optional until you want the AI coach. Without it the app still runs, and AI screens say the coach is not connected yet. |
| `ALLOWED_EMAIL` | Server only | The one address that can request a sign-in code. There is no default. Create that Auth user in Supabase yourself. The app will not create accounts, and sign-ups stay disabled. |

Apply every file in `supabase/migrations`, in order, with `supabase db push` or by pasting them into the SQL editor, `0001` first.

```bash
npm run dev
# or, closer to production:
npm run build && npm run start
```

Open [http://localhost:3000](http://localhost:3000).

The included GitHub Actions workflows run checks and can deploy to your own Vercel project if you add your own `VERCEL_TOKEN`, `VERCEL_ORG_ID`, and `VERCEL_PROJECT_ID` repository secrets. They are not connected to any existing project until you do that.

## License

[PolyForm Noncommercial License 1.0.0](LICENSE.md). See also [NOTICE](NOTICE).
