# Client instruction fields and NI exports

Master Data → Clients separates the operational and administrative instructions.
The form labels match the corresponding NI headings. Existing fields retain their
values; migration `20261204133000_client_ni_instruction_mapping` only adds seven
nullable text columns to `clients`.

| Document heading                           | Client field                                    |
| ------------------------------------------ | ----------------------------------------------- |
| OPS CUSTOMER REQUIREMENTS                  | `instructions`                                  |
| OPS SPECIAL REQUIREMENTS                   | `operationalSpecialRequirements`                |
| OPS PORT COSTS TO BE BILLED                | `operationalPortCostsBilling`                   |
| OPS COMMERCIAL OPERATOR COST TO BE BILLED  | `operationalCommercialOperatorBilling`          |
| OPS TECHNICAL MANAGEMENT COST TO BE BILLED | `operationalTechnicalManagementBilling`         |
| ADM PORT COST                              | `administrativePortCostInstructions`            |
| ADM OWNER EXPENSES                         | `administrativeOwnerExpensesInstructions`       |
| ADM TECHNICAL MANAGEMENT                   | `administrativeTechnicalManagementInstructions` |
| ADM PORT COSTS TO BE BILLED                | `administrativePortCostsBilling`                |
| ADM OWNER EXPENSES TO BE BILLED            | `administrativeOwnerExpensesBilling`            |
| ADM TECHNICAL MANAGEMENT COST TO BE BILLED | `administrativeTechnicalManagementBilling`      |

Both exports use the selected instruction client, falling back to the selected
charterer only when no instruction client is selected. OPS never reads ADM fields.
Blank new OPS defaults retain the existing nomination-derived values. ADM billing
continues to prefer the saved voyage-specific billing snapshots; client defaults
fill categories without a snapshot. An incomplete saved snapshot remains visible
to diagnostics and is never silently replaced by another recipient.

The operational Word template uses a fixed 10,201-twip grid within an equally wide
printable area. Header and body edges match. PDF previews are still generated from
that Word document through the existing local converter. Recipient cells contain
only email addresses; stored group names, members and delivery routing are retained.

Nomination email actions appear below Nomination Details in operational order.
Cargo Update remains available through Operational Update's cargo mode. NI previews
and downloads remain available in the side rail.

This change does not activate branch SMTP senders, alter user permissions or send
email. The additive migration must be applied before deploying the new backend.
