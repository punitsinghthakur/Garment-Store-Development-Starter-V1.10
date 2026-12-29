# ADR 0002: Accounts, sessions and access (M01)

Date: 2026-12-29 · Status: proposed, for review at the M01 gate · Features: F01 F02 F21 F29

1. **Stay with better-sqlite3 and SQL migrations; no Prisma.** The specification allows Prisma only "where compatible".
   ADR 0001 shows the conflict. SQL also gives strict tables, checks and triggers directly.
2. **Two locks on every request.** First the device (this PC's launch token, or a paired phone's token), then the
   signed-in person. A route is desktop-only and owner-only unless it says otherwise.
3. **Sessions last 12 hours** and work only on the device where the sign-in happened. Closing the desktop app ends the
   sign-in on that window. Restore, password reset, disabling a user and removing a device end the sessions concerned.
4. **Passwords and PINs** are stored as salted scrypt hashes (N=32768, r=8, p=1). Five wrong passwords lock that user
   name for 5 minutes on that device only, so a phone cannot lock the owner out of the PC.
5. **Owner-only powers:** role permissions, profit visibility, restore, and managing owner or admin accounts. Nobody can
   demote or disable themselves, so one active owner always remains.
6. **Dealer PIN** is set per owner/admin now. Using it to open dealer details is M06 (F28).
7. **Profit visibility** has one rule, `canSeeProfit`, that later reports, exports and notifications must call.
8. **The audit log is append-only** in the database. Failed sign-ins with an unknown name do not record what was typed,
   because it may be a password.

9. **Owner recovery code** (approved by the owner on 2026-12-29). Setup shows a random 20-symbol code (100 bits) once and
   stores only its hash. It resets that owner's password at the shop PC, never from a phone; five wrong tries lock it for
   5 minutes. Using it ends that owner's sessions and issues a new code. A lost code can be replaced in My account with
   the password. Restoring a backup also brings back the password and code of that time. If both password and code are
   lost, another owner can reset the password; with no other owner there is no way back in.

## Deferred, not dropped
Opening stock (needs products and stock: M02/M03), opening balances (journals: M03), backup location (M10),
attendance, salary and staff performance (M13), React Router and React Hook Form (when M02 screens need them).
