# UK GDPR

What the app holds, for how long, and what the school has to do. The public text is the
[privacy notice](../infra/deployment/site/privacy.html), also shown in the app. This page is written
by the developers, not a lawyer: have a data protection adviser check it and the notice.

## 1. What is held

| Data | Where | Why | Kept |
| --- | --- | --- | --- |
| Name, mobile number, role | Database | Account (contract) | Until erased |
| Profile photo (optional) | File storage | So people recognise each other (consent: they add it) | Until removed or erased. Location data is stripped from it |
| Groups, classes | Database | The course (contract) | Until erased, then without a name |
| Attendance, joining and leaving times, corrections | Database | The course (contract) | Until erased, then without a name |
| Blocks and removals in a class | Database | Safe classes (legitimate interests) | As above; typed reasons are erased |
| Phone model, app version, sessions | Database | Security (legitimate interests) | Ended sessions 90 days |
| Security events (hashed addresses) | Database | Security (legitimate interests) | 365 days |
| Admin activity log | Database | Accountability (legitimate interests) | Kept. Names and typed reasons are cleared on erasure |
| Notifications | Database | The course (contract) | 365 days |
| Backups | File storage | Recovery | 30 days |
| Live sound, pictures, chat | Not stored | – | Never recorded |

## 2. Keeping times: to agree

Admins can change four of these in *Platform settings → Data retention*. The values are proposals until
the school agrees them.

| | Now | Allowed | Agreed |
| --- | --- | --- | --- |
| Notifications | 365 days | 30–1,825 | ☐ |
| Ended sign-ins | 90 days | 30–730 | ☐ |
| Security events | 365 days | 90–1,825 | ☐ |
| Rejected applicants | 180 days | 30–730 | ☐ |
| Attendance | As long as the account | Not adjustable | ☐ |
| Accounts of people who have left | Until an admin erases them | By hand | ☐ How long after leaving? |
| Backups | 30 days | `BACKUP_RETENTION_DAYS` | ☐ |

If a value changes, change the privacy notice too (app and web page).

## 3. Agreements with each provider

Each one handles people's data for the school, so each needs a signed data processing agreement.
Most are accepted online in the account settings. The account must belong to the school.

| Provider | Holds | Where | Agreement | Done |
| --- | --- | --- | --- | --- |
| Neon | The database | London | Terms / DPA on their site | ☐ |
| OVHcloud | Both servers: everything passes through, and live sound, pictures and names in class. Not kept | Germany | Part of the contract; download the DPA from the account | ☐ |
| Cloudflare | Photos, backups | EU | Dashboard → *Configurations* → DPA | ☐ |
| Twilio | Number, code | US, with UK addendum | Part of the terms | ☐ |
| Google Firebase | Notification text (with the class name, group and times), device token | US, with UK addendum | Firebase console → *Privacy* | ☐ |
| Sentry | Error reports without personal details | EU | *Settings → Legal & Compliance* | ☐ |

Live classes run on the school's own server, so LiveKit the company receives nothing. If we ever fall
back to LiveKit Cloud (ADR-010), it needs a row here, its own agreement, and a line in both notices.

## 4. Requests from people

Answer within **one month**. Check it is really them first: ring back on the number on the account.

- **"What do you have about me?"** Admin app → *People* → the person → **Export data**. The file has
  everything above, attendance included. Send it safely, not by group chat.
- **"Correct it."** Name: they can do it in the app. Attendance: an admin corrects the time, with a reason.
- **"Delete it."** Students delete their own account: *Profile → Settings → Delete account* (people waiting
  for approval have it on the waiting screen). For someone without the app, or for staff: *Deactivate*, then
  **Erase personal data**. It can't be undone, and is gone from backups 30 days later.
- **"Stop using it."** Usually means closing the account. Ask the adviser if not.

Keep a note of each request, and the dates you got and answered it.

A data breach: [RUNBOOKS.md §3](RUNBOOKS.md#3-personal-data-may-have-leaked).

## 5. Before launch

- [ ] Fill in the `[brackets]` in the notice: legal name, address, privacy email, ICO number.
- [ ] Put the same contact in the app's notice and in Settings → Help.
- [ ] Pay the ICO data protection fee (almost every business using personal data owes it).
- [ ] Agree §2 and sign §3.
- [x] Every student is **18 or over** (owner, 2026-12-16). The app doesn't ask for an age, so don't approve anyone
      younger. UK learners can start theory at 16 or 17: if any are under 18,
      the ICO Children's code applies, the store age answers change, and an adviser must look at live
      video with minors.
- [ ] Have the notice reviewed.
