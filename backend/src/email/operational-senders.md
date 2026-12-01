# Operational sender selection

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

With a configured map, missing branch/position entries fail before any SMTP attempt. An invalid map prevents startup without logging its contents. All seven supported positions may be configured explicitly; there is no guessed sender for an unlisted position or historical branch alias. The login email and signature contacts are not used to infer a sender, so an existing personal supervisor address can coexist with a corporate role mailbox.

Blank configuration retains the current `SMTP_FROM` behavior. Authentication, 2FA and credential messages continue using `SMTP_FROM` even with operational mapping enabled. This setting changes neither the SMTP connection credentials nor a user's access permissions or password.

Rollout requires the infrastructure owner to authorize every configured From mailbox on the SMTP server, supply the approved map, and verify real delivery. No production mapping is enabled by this change. The transport/integration issue remains blocked until those steps are completed; JSON-transport tests are not real delivery evidence.
