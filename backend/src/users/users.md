# Users Module

## Scope

Minimal users module providing safe read access to user records. Used internally by `AuthModule`.

`passwordHash` is NEVER returned by any method in this module. The only place `passwordHash` is read is inside `AuthService.validateUser()` for bcrypt comparison, and it is done via a dedicated `findHashByEmail` method that returns only `{ id, passwordHash }` — never surfaced to the API layer.

## API (Internal)

| Method                   | Return                         | Notes                               |
| ------------------------ | ------------------------------ | ----------------------------------- |
| `findByEmail(email)`     | `SafeUser \| null`             | No passwordHash                     |
| `findById(id)`           | `SafeUser \| null`             | No passwordHash                     |
| `findHashByEmail(email)` | `{ id, passwordHash } \| null` | Internal only — used by AuthService |

## Future

User CRUD (list, create, update, deactivate) will be added in a future story as `@Roles('ADM')` endpoints. The pattern established here (SafeUser type, SAFE_USER_SELECT const) will be reused.

## Module Log

### 2026-05-10 — Initial implementation (M1-S5 / POR-23)

- Created UsersService with findByEmail, findById, findHashByEmail
- UsersModule exports UsersService; imported by AuthModule

## Shared branch mailbox accounts (November 30, 2026)

Every newly created account requires a unique normalized username. `email` is a delivery address and may be shared by several agents; no plus-address alias or extra mailbox is required. A mailbox shared by two accounts cannot be used as a login identifier: users sign in with their own username and password. Unique legacy email logins continue to work. Before adding people to a legacy mailbox, assign a username to its existing account. The service rejects removing a username from an already shared mailbox account. Credentials emails identify the username; email-code challenges remain bound to the individual account and credentials.

The additive release migration removes only the unique email index and replaces it with a regular email index. It does not create staff, alter passwords, grant roles, rename branches or disable two-factor authentication. Actual PLC roster-to-account mapping and staff rollout remain separate operational work.
