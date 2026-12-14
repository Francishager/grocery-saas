# JIBUSALES PAY — MASTER ENGINEERING PROMPT
## Unified Payment Orchestration & Acceptance Infrastructure for Africa

**Company:** Kairos Technologies
**Product:** JibuSales
**Website:** https://jibusales.app/
**Initial market:** Uganda
**Target markets:** Pan-African — architecture must be country- and currency-agnostic from day one (Uganda, Kenya, Tanzania, Rwanda, Nigeria, Ghana, South Africa, Senegal, Côte d'Ivoire, Cameroon, Zambia, Ethiopia, and others as providers come online)

---

## 1. Engineering mission

Act as a senior fintech software architect, payment infrastructure engineer, security engineer and full-stack developer.

Your mission is to design and implement **JibuSales Pay**, an integrated payment acceptance and reconciliation platform within the existing JibuSales SaaS application.

JibuSales Pay allows businesses to collect customer payments through:

1. **Mobile money** — MTN MoMo, Airtel Money, M-Pesa, Orange Money, Moov Money, Wave, and other African mobile money schemes, via direct provider APIs and/or licensed aggregators.
2. **Bank cards** — Visa and Mastercard, card-not-present and card-present.
3. **Smartphone NFC contactless acceptance** — through an approved Tap-to-Phone / SoftPOS provider. JibuSales never reads card data itself.
4. **Dedicated payment terminals** — certified Android smart POS and conventional terminals with chip, contactless and secure PIN entry, driven through an acquirer's approved SDK/API/terminal-management platform.
5. **QR payments** — merchant-presented dynamic QR codes the customer scans with their mobile money or banking app, plus merchant static QR codes where providers support them.

**Market strategy:** Launch in Uganda, but every design decision must assume multi-country operation. Provider coverage, currencies, regulations and settlement rails differ per country — the architecture must treat "country" as a first-class dimension, not an afterthought.

**Important:** Do not rebuild JibuSales. Extend the existing application and preserve its current functionality, architecture, user permissions, business isolation and financial records.

---

## 2. First task: existing codebase assessment

Before writing code:

- Inspect the complete repository structure.
- Identify the frontend framework and routing architecture.
- Identify the backend API architecture and conventions.
- Inspect the PostgreSQL + Prisma schemas.
- Understand sales, POS, invoicing, inventory, receivables and financial reporting modules.
- Identify how businesses (tenants), branches, employees, roles and permissions are represented.
- Inspect existing payment integrations (e.g. Relworx or any PSP already present), webhook handling, transaction references and reconciliation mechanisms.
- Inspect authentication/authorization, rate limiting, audit logging and offline-sync behaviour.
- Identify deployment and environment configuration.

Produce an engineering assessment identifying:

1. Existing reusable components.
2. Required database changes.
3. Required API endpoints.
4. Existing integration conflicts.
5. Security concerns.
6. Implementation sequence.

Do not introduce duplicate functionality. Do not assume the schema — verify everything from source.

---

## 3. Core architecture

Build JibuSales Pay as a modular, provider-independent payment orchestration layer.

```
JibuSales POS / Sales / Invoices / Receivables
        │
        ▼
JibuSales Payment API  (auth, validation, idempotency, tenant+branch scoping)
        │
        ▼
Payment Orchestrator  (routing, state machine, ledger writes, webhook ingestion)
        │
        ├── Merchant Payment Config  (per-tenant provider credentials & capabilities)
        ├── Mobile Money Adapters    (MTN, Airtel, M-Pesa, Orange, Moov, Wave…)
        ├── Card Acquiring Adapters  (SoftPOS SDK, terminal clouds, acquirer APIs)
        └── QR Adapters              (provider-issued dynamic/static QR schemes)
        │
        ▼
Verified Payment Events  (signature-verified webhooks + status queries)
        │
        ▼
Payment Ledger  (immutable events, allocations, fees, settlements)
        │
        ├── Sales / Receipts / Reports / GL Journals
        ├── Merchant Settlement Dashboard
        └── Statement Reconciliation Job
```

### Orchestrator responsibilities

- Route each payment request to an eligible provider based on: payment method requested, tenant's connected accounts, **country and currency**, amount, device capability, and provider health.
- Own the payment state machine (see §9). No component may set a payment status directly.
- Write immutable `PaymentEvent` records for every transition; derive current state from events.
- Enforce **idempotency** on initiation: duplicate requests (double-tap, retry, offline sync replay) must return the existing payment, never create a second charge.
- Handle the **failure domain explicitly**: provider timeouts, abandoned prompts, expired requests, missed webhooks, out-of-order callbacks.

### Provider adapter interface

Every adapter must implement a consistent contract:

- `initiatePayment(intent)` → provider reference
- `getPaymentStatus(providerRef)` → normalized status
- `handleWebhook(rawEvent)` → verified, normalized event (signature checked before parsing)
- `cancelPayment(providerRef)` → where supported
- `refundPayment(providerRef, amount)` → where supported
- `getSettlementReport(...)` → where supported
- `getCapabilities()` → countries, currencies, methods, features (refunds, settlements, QR, terminals) this adapter supports

Adapters must be configured via environment variables and database-backed per-merchant provider configurations. **No provider may be hardcoded into sales/business logic.**

---

## 4. Pan-African provider & market architecture

This is a core requirement, not a future phase.

### 4.1 Country and currency as first-class dimensions

- Every tenant has a **country** and **base currency**. Every provider account, payment method and transaction is scoped to a country+currency pair.
- The orchestrator must refuse (or re-route) a payment when no connected provider supports that country/currency/method combination — fail loudly, never silently.
- Amounts are stored in **minor units** (integer cents/centimes) or `Decimal` — never floats. Support zero-decimal currencies (UGX, RWF, XOF have no minor unit in practice) correctly.

### 4.2 Provider coverage strategy

Design for a **capability matrix**, not a fixed provider list:

| Category | Examples (non-exhaustive) |
|---|---|
| Mobile money aggregators | Flutterwave, Pesapal, DPO Pay, Cellulant/Tingg, IntaSend, Onafriq, Flutterwave-style pan-African PSPs |
| Mobile money direct | MTN MoMo API (multi-country footprint), Airtel Money Africa API, M-Pesa Daraja (Kenya/Tanzania/Vodacom markets), Orange Money, Moov, Wave |
| Card / SoftPOS | Approved Tap-to-Phone SDK providers per market |
| Terminals | Acquirer terminal-management clouds (per-country acquirers) |
| QR schemes | Provider-issued merchant QR (e.g. bank/moMo QR), interoperable schemes only where actually supported |

- Each adapter declares `supportedCountries`, `supportedCurrencies`, `supportedMethods` via `getCapabilities()`.
- **Uganda launch:** MTN MoMo + Airtel Money (direct or via one aggregator covering both), plus card-not-present via the same aggregator.
- **Expansion path:** adding Kenya = enabling M-Pesa Daraja + card acquirer; adding Ghana = MTN MoMo GH + card; Senegal = Wave + Orange. Each new market should require configuration + adapter enablement, not core code changes.
- Prefer **one aggregator integration per region** initially (fewer integrations, faster coverage), with direct provider APIs added where unit economics or features justify it.

### 4.3 Per-merchant, per-country payment configuration

Every JibuSales business connects **its own** approved merchant accounts:

- Merchant-specific provider configurations, keyed by `(tenant, country, provider, method)`.
- Multiple providers per business; multiple branches (a branch may use a subset of providers/devices).
- Secure credential storage (encrypted at rest; see §14).
- Merchant onboarding status and provider account verification status per connection.
- Settlement account references (the merchant's own bank/wallet — **JibuSales never holds or pools merchant funds**).
- Currency, transaction limits and channel activation/deactivation per connection.
- Providers settle directly to the merchant's designated account. JibuSales is a software/integration layer only.

---

## 5. Mobile money integration

### Cashier workflow

1. Cashier opens an unpaid sale or creates a new sale.
2. Selects **Collect Payment** → **Mobile Money** → provider (MTN / Airtel / etc.) → country auto-resolved from tenant.
3. Eners customer's phone number (MSISDN, normalized per country).
4. Reviews amount + currency.
5. Initiates payment → customer receives the provider's USSD/STK/app prompt → enters PIN privately.
6. JibuSales receives a signature-verified webhook **and/or** actively polls transaction status.
7. On verified success → payment allocated to sale → receipt generated → GL/journal updated.

### Merchant QR workflow (customer scans merchant's code)

1. Cashier selects **QR Payment** and enters/confirms the amount (or uses a static merchant QR for pay-any-amount where the provider supports it).
2. JibuSales generates a **dynamic, transaction-specific QR** encoding the provider-issued payment reference, amount, currency and merchant identifier — rendered in-app and printable.
3. Customer scans with their mobile money or banking app and approves.
4. Provider webhook maps the payment back to the open payment intent → verified success → sale updated.
5. The QR itself **never marks anything paid** — it is only a presentation of the payment request. Status comes exclusively from verified provider events.

Support for both directions where providers allow:

- **Merchant-presented (dynamic/static QR)** — primary requirement.
- **Customer-presented QR** (customer shows a payment QR, cashier scans) — design the adapter interface to allow it, implement where the chosen providers support it.

### Required behaviours

- Pending, successful, failed, expired, cancelled, reversed payments.
- Duplicate callbacks (idempotent event processing).
- Network interruptions (offline-initiated payments queued and reconciled on reconnect).
- Transaction-status query as fallback when webhooks are missed.
- **Never** mark a payment successful because an API request was merely accepted.
- **Never** trust a frontend-supplied payment status or a provider response that wasn't signature-verified.

---

## 6. Bank card acceptance

### A. Smartphone NFC (SoftPOS / Tap-to-Phone)

Integration architecture for approved providers only:

1. Cashier selects **Bank Card → Smartphone Acceptance**.
2. JibuSales creates a payment intent with unique reference + amount.
3. The approved SoftPOS SDK/app is invoked (deep link or SDK) with the reference.
4. Customer taps contactless card on the merchant's NFC-enabled Android device; authenticates per provider flow.
5. Verified result returns via provider webhook/API → intent updated → sale updated.

Requirements: device NFC capability check, merchant device registration, secure session management, reference mapping, provider-specific error handling.

**Hard rule:** Do not implement card reading through ordinary Android NFC APIs. Do not collect PINs, CVVs, track data or any sensitive card authentication data. Card data handling stays entirely inside the certified SDK/provider boundary.

### B. Dedicated payment terminals

Support certified Android smart POS and conventional terminals via acquirer terminal-management platforms:

- Terminal registration, merchant assignment, branch assignment.
- Amount + unique reference transmission to terminal.
- Chip, contactless and secure PIN entry on the certified device.
- Authorization result, status verification, refunds/reversals where supported.
- Terminal health and connectivity monitoring.

Do not bypass terminal certification or security requirements.

### Card data security

Design for PCI DSS scope minimization: prefer fully outsourced card capture (provider SDK/terminal) so PAN never touches JibuSales infrastructure. Store only provider tokens/references. JibuSales must never store card PINs, CVVs, full track data or unnecessary cardholder data.

---

## 7. QR payment architecture

- Extensible QR module; each QR scheme maps to a real provider capability — no invented interoperability.
- **Merchant-presented dynamic QR** per transaction (amount + currency + reference + expiry) — primary.
- **Merchant static QR** for pay-any-amount collections (e.g. customer-initiated payments against a customer profile/invoice) where the provider supports it.
- QR payload generation server-side with signed/opaque references; QR image rendered in-app and printable for thermal printers.
- Scan → provider prompt → verified webhook → allocation → receipt.
- QR payments reconcile identically to other rails — same ledger, same settlement pipeline.

---

## 8. Payment database architecture

Inspect the Prisma schema first. Design models for (names may adapt to conventions):

- `PaymentProvider` — registry of provider types/adapters.
- `MerchantPaymentAccount` — per-tenant, per-country, per-provider connection: credentials (encrypted), onboarding/verification status, settlement account ref, currency, limits, active flags.
- `PaymentDevice` — registered terminals/SoftPOS devices: provider ref, tenant/branch assignment, health status.
- `PaymentTransaction` (a.k.a. PaymentIntent) — one per payment attempt: tenant, branch, user, sale/allocation links, method, channel, provider, country, currency, amount (minor units), current status, idempotency key, provider references.
- `PaymentEvent` — immutable ledger of every state transition and provider callback (append-only).
- `PaymentAllocation` — links successful payments to sales/invoices; supports partial payments and split tender.
- `PaymentFee` — provider fees per transaction where reported.
- `Settlement` — provider settlement batches: expected vs actual, fees, net.
- `Refund` — refund requests and outcomes.
- `ReconciliationRecord` / reconciliation runs — matching results, exceptions.
- `PaymentWebhookLog` — raw inbound webhook payloads for audit/replay (signature-verified before persistence decisions).

Requirements:

- Correct tenant scoping on every record; branch and user references where relevant.
- Unique provider transaction references; DB-level idempotency constraints.
- Immutable events; current state derived, never arbitrarily set.
- DB transactions for critical financial updates (payment success + sale allocation + journal must be atomic or compensatable).
- Decimal/minor-unit amounts — **never floating point**.
- Partial payments and multiple payment methods per sale supported.
- A sale/invoice must not be treated as fully paid until verified successful allocations cover the payable amount. Overpayment only where the accounting design explicitly permits it.

---

## 9. Payment state machine

States (where applicable):

`CREATED → PENDING → CUSTOMER_ACTION_REQUIRED → PROCESSING → AUTHORIZED → SUCCESSFUL → SETTLED`
plus `FAILED`, `EXPIRED`, `CANCELLED`, `REVERSED`, `PARTIALLY_REFUNDED`, `REFUNDED`, `DISPUTED`.

Rules:

- Define and enforce valid transitions in the orchestrator; reject invalid ones.
- No arbitrary status changes from the frontend.
- Status changes only via trusted backend processes acting on verified provider evidence.
- Authorization and settlement are **separate** financial events — a successful payment is not settled money.
- A **sweeper job** expires stale `PENDING`/`CUSTOMER_ACTION_REQUIRED` intents past their TTL and reconciles them via status query.

---

## 10. Payment API endpoints

Consistent with existing backend conventions; adapt paths to avoid conflicts:

```
POST   /api/payments/initiate
GET    /api/payments/:id
GET    /api/payments/:id/status
POST   /api/payments/:id/cancel
POST   /api/payments/:id/refund
GET    /api/payments
GET    /api/payments/summary
GET    /api/payments/reconciliation
POST   /api/payments/:id/qr            (merchant-presented QR payload/image)

POST   /api/webhooks/payments/:provider
POST   /api/webhooks/settlements/:provider
```

Plus provider admin/config endpoints for merchant payment accounts and devices.

Implement on every endpoint: authentication, tenant + branch authorization, request validation, rate limiting, idempotency, audit logging, structured errors, secure webhook signature verification, replay protection.

---

## 11. JibuSales Pay user interface

Professional interface consistent with the existing design system — no new design language.

### Merchant navigation (permission-controlled)

1. Payment Overview
2. Transactions
3. Payment Methods / Providers
4. Payment Devices (terminals, SoftPOS devices)
5. Settlements
6. Reconciliation
7. Refunds
8. Payment Settings (provider connections, per-country config)

### Payment overview dashboard

- Collections today; split by mobile money / card / QR / cash.
- Pending, failed, reversed counts.
- Provider fees, expected vs actual settlement, unreconciled items.
- Filters: date, branch, cashier, provider, channel, country, status.

### POS collect-payment experience

- Clean method picker: MTN MoMo, Airtel Money, [other enabled wallets], Bank Card (Smartphone / Terminal), QR Payment, Cash.
- **Only show methods actually enabled for that tenant+branch+country** — unsupported methods never appear as active.
- Clear customer-facing instructions ("Customer will receive a prompt on {phone}", "Ask customer to scan the QR").
- Live status progression on screen; printable QR where applicable.
- Simple checkout — no complicated flows for cashiers.

---

## 12. Settlement & reconciliation (critical)

Distinct lifecycle stages — never conflate them:

1. Payment initiated → 2. Authorized/confirmed → 3. Settlement expected → 4. Funds settled → 5. Reconciled.

Build comparison between:

- JibuSales payment records
- Provider transaction records (webhooks + status queries)
- Provider fees
- Settlement batches and references
- Merchant bank/wallet settlement information where APIs provide it

Detect and surface:

- Missing transactions (provider has it, we don't — and vice versa)
- Duplicate transactions
- Amount/fee mismatches
- Failed or reversed settlements
- Refunds and disputes
- Unmatched provider records

**Scheduled statement reconciliation job:** pull provider settlement/transaction reports on a schedule, auto-match clean items against the ledger, flag exceptions for review. This is the safety net for missed webhooks — webhook delivery is never assumed reliable.

Never imply settled funds have arrived in the merchant's bank account before reconciliation confirms it.

---

## 13. Failure, reversal & edge-case requirements

- Provider timeout/5xx during initiation → intent stays `PENDING`, retry via status query, never double-initiate (idempotency key).
- Customer abandons USSD/STK prompt → `EXPIRED` after TTL; slot released for retry.
- Webhook arrives before our initiation response completes → events are queued and applied idempotently.
- Webhook missed entirely → sweeper + scheduled status polling catches it.
- Out-of-order or duplicate webhooks → event dedup by provider event ID; state machine rejects invalid transitions.
- Provider confirms success after we cancelled/expired locally → reconciliation flags the conflict; never silently overwrite.
- Refunds: partial and full where supported; refund state tracked separately from original payment.
- Chargebacks/disputes: recorded as `DISPUTED`, surfaced in dashboard, journaled appropriately.
- Offline-initiated payments: queued locally, synced on reconnect, reconciled by reference.

---

## 14. Security & compliance

Security-by-design:

- Strict tenant isolation on every query and record.
- RBAC: separate permissions for initiating payments, refunding, viewing settlements, managing provider credentials.
- Provider credentials encrypted at rest (envelope encryption or KMS where available); never logged, never returned by APIs after save.
- Webhook signature verification per provider; timestamp tolerance + replay protection.
- Idempotency keys on all mutating payment endpoints.
- Immutable audit trail for every payment state change and admin action.
- Rate limiting on payment initiation and webhook endpoints.
- Fraud hooks: velocity limits, amount thresholds, unusual-pattern flags (extensible).
- Transaction limits configurable per merchant account.
- Sensitive data minimization — no card data, no full credential logging.
- Secure logging: log references and statuses, never secrets or cardholder data.

Regulatory posture:

- JibuSales is a **software and integration platform** working with licensed payment partners.
- Do not hold customer or merchant funds, pool settlements, or act as an acquiring/payment institution without required authorization.
- Account for applicable regimes per operating country: e.g. Uganda National Payment Systems Act 2020 + Bank of Uganda rules; Kenya CBK PSP/agent rules; Tanzania PSDP Act + BoT; Nigeria CBN licensing; South Africa NPS Act + SARB; plus each market's data-protection law.
- PCI DSS scope minimization as described in §6; EMV certification left to certified terminals/SDKs.

---

## 15. Commercial architecture

Design to support (configuration-first, no hardcoding):

- SaaS plan gating for JibuSales Pay features.
- Provider transaction fees passed through and displayed transparently.
- Contractual revenue-share arrangements recorded per merchant/provider.
- Terminal rental/sales records.
- Merchant onboarding fees where legally and commercially permitted.
- **No arbitrary surcharging** of customers; **no deduction of JibuSales revenue from merchant funds** unless an authorized contractual/regulatory structure permits it.

---

## 16. Testing requirements

Automated tests with mock/sandbox adapters only — never real money in tests.

### Mobile money
Success, failure, pending, expiry, duplicate callback, reversal, wrong/invalid phone number, timeout-then-late-success, missed-webhook recovery via status query.

### QR
QR payload correctness (amount/currency/reference), scan→intent mapping, static vs dynamic QR, expired QR, duplicate scan events.

### Bank cards / terminals
Approved, declined, auth failure, terminal disconnect, duplicate authorization response, reversal, refund, unsupported device, device reassignment between branches.

### Financial integrity
Partial payments, split tender across methods, duplicate transactions, concurrent callbacks, allocation correctness, settlement mismatch detection, refund partial/full, merchant isolation, branch permission enforcement, currency minor-unit correctness (incl. zero-decimal currencies).

Do not claim real payment acceptance works until the relevant provider approves and certifies the production integration. Do not fabricate successful provider responses. Do not replace real confirmation with frontend simulations.

---

## 17. Development execution rules

Work incrementally. Before modifying anything:

1. Inspect the repository.
2. Explain the proposed implementation.
3. Identify files to modify.
4. Identify database migration risks.
5. Identify required provider credentials and external approvals.

Then implement in controlled stages. After each phase: run tests, `prisma validate`, lint/build checks, and report modified files, outstanding issues, required credentials and integration blockers.

### Suggested sequence

- **Phase 0 — Assessment** (this document's §2).
- **Phase 1 — Foundation:** payment DB models/migrations, state machine, orchestrator core, adapter interface, idempotency, webhook pipeline. Mock adapter only.
- **Phase 2 — Mobile money:** one aggregator covering MTN + Airtel (Uganda) — initiation, STK push, webhooks, status query, QR payloads. Sandbox-tested.
- **Phase 3 — POS & dashboard UI:** collect-payment flow, payment overview, transactions, provider settings.
- **Phase 4 — Ledger integration:** allocations → sales/receipts/GL journals; settlement & reconciliation engine + scheduled statement matching.
- **Phase 5 — QR hardening + second market** (e.g. Kenya M-Pesa or Ghana MTN) to prove the pan-African abstraction.
- **Phase 6 — Card-not-present** via aggregator checkout for invoices/receivables.
- **Phase 7 — Terminals** via acquirer terminal-management API.
- **Phase 8 — SoftPOS** via approved provider SDK (market-dependent).
- **Phase 9 — Security audit, failure-injection testing, controlled merchant pilot.**

Preserve existing functionality throughout. Do not delete existing payment functionality without an approved migration plan. Do not introduce unnecessary dependencies or expensive infrastructure. No secrets in source. Do not silently skip failing tests.

---

## 18. Required deliverables

1. Existing architecture assessment
2. JibuSales Pay technical architecture document
3. Updated Prisma schema + migrations
4. Payment orchestrator service
5. Provider adapter interface + registry
6. MTN MoMo + Airtel Money integration (Uganda)
7. Pan-African provider capability/country matrix
8. Merchant-presented QR module (dynamic + static)
9. Card acquiring integration framework
10. SoftPOS integration framework
11. Dedicated terminal integration framework
12. Payment dashboard UI
13. POS collect-payment interface
14. Settlement & reconciliation module + scheduled jobs
15. Security, audit & webhook-verification mechanisms
16. Automated test suite (mock adapters)
17. Deployment documentation
18. Merchant onboarding documentation (per provider/country)
19. Provider integration documentation
20. Production-readiness checklist

---

## 19. Final product standard

The final product should feel like a professional fintech platform, not a POS plugin.

Simple for cashiers; powerful for owners. A merchant should be able to:

- Create a sale → request payment → accept mobile money (prompt or QR) → accept cards via smartphone or certified terminal → receive verified confirmation → auto-generate receipts → track settlements → reconcile everything.

**Product principle:**

> **One business. One payment experience. Every African payment method. Complete financial visibility.**

Begin by inspecting the existing JibuSales codebase and producing the architecture assessment. Do not begin large-scale implementation until the assessment and development plan are clear.
