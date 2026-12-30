# Operational sender selection

## Two SMTP accounts on one server

Use the existing `SMTP_*` settings for the primary account. To activate branch routing, set all three values below through the deployment environment and leave `OPERATIONAL_EMAIL_SENDERS_JSON` blank.

- `BRANCH_SMTP_USER` is the second login.
- `BRANCH_SMTP_PASSWORD` is its password. Supply it only through protected production configuration.
- `BRANCH_SMTP_FROM_JSON` is an explicit map of record branch codes to approved senders, for example `{"ABC":"operations@example.test","DEF":"dispatch@example.test"}`.

Both accounts share the configured host, port and TLS mode. The second connection requires TLS. For a mapped branch, all authorized users send from the same address regardless of position. The server checks active users and record-branch access. Contacts, signatures and browser inputs cannot select a sender. Nodemailer uses the same address for From and the SMTP envelope. The application adds no Reply-To.

System messages, records without a branch and authorized branches outside this map use the primary login and `SMTP_FROM`. Routing happens before the single delivery attempt. If SMTP rejects a message or its status is uncertain, the service never retries through the other account.

Verify provider permissions for each address before enabling it. An SMTP check ending at RCPT cannot verify message headers or final delivery. To disable branch routing, remove all three branch settings and recreate the backend. Keep the primary settings unchanged.

## One SMTP account with position-specific senders

`OPERATIONAL_EMAIL_SENDERS_JSON` optionally maps exact branch codes and descriptive user positions to provider-approved From mailboxes. For example, using synthetic addresses:

```json
{
  "PLC": {
    "SHIPPING_AGENT": "agents@example.test",
    "SUPERVISOR": "supervisor@example.test",
    "BRANCH_MANAGER": "manager@example.test"
  }
}
```

Nomination messages/reports, independent group deliveries, SH documents, archived-message resends and service-request orders supply the authenticated sender ID and the record's branch internally. The resolver rereads the current active user, position and authorized primary/additional branches. It selects the record branch, including when that differs from the user's primary branch. Descriptive positions do not confer access; only explicit ADM/FLT access roles allow management scope. The browser cannot override From, account position or branch through email DTOs.

With a position-specific map, missing branch/position entries fail before any SMTP attempt. An invalid map prevents startup without logging its contents. All seven supported positions may be configured explicitly; there is no guessed sender for an unlisted position or historical branch alias. The login email and signature contacts are not used to infer a sender, so an existing personal supervisor address can coexist with a corporate role mailbox.

Blank configuration retains the current `SMTP_FROM` behavior. Authentication, 2FA and credential messages continue using `SMTP_FROM` even with operational mapping enabled. This setting changes neither the SMTP connection credentials nor a user's access permissions or password.

Rollout requires the infrastructure owner to authorize every configured From mailbox on the SMTP server, supply the approved map, and verify real delivery. JSON transport tests alone do not verify delivery.
