# Relworx Subscription Payments via Fixie

Relworx is the only active subscription checkout provider and is never named in customer-facing UI. Pesapal checkout is disabled by default (`PESAPAL_CHECKOUT_ENABLED=false`); its code, callbacks, IPN handling, and payment history remain in place for existing payments and can be re-enabled by setting the flag to `true`. Relworx credentials and the Fixie proxy URL are backend-only secrets; never put them in frontend variables or source control.

## Railway variables

Set these on the Railway backend service:

- `BILLING_DEFAULT_PROVIDER=relworx`
- `RELWORX_API_KEY`: API key from the Relworx business account.
- `RELWORX_ACCOUNT_NO`: Relworx business account number.
- `RELWORX_WEBHOOK_KEY`: webhook authentication key from that Relworx business account.
- `RELWORX_WEBHOOK_URL`: the exact public Railway API URL ending in `/api/tenants/billing-reminder/relworx/webhook`.
- `FIXIE_URL`: the full Fixie proxy URL, stored as a Railway secret. `FIXIE_PROXY_URL` or `RELWORX_PROXY_URL` are accepted aliases. Format: `http://FIXIE_USERNAME:ROTATED_FIXIE_PASSWORD@FIXIE_HOST:PORT`. All Relworx API calls (payment requests and status checks) are routed through this proxy so Relworx sees the Fixie static outbound IP.
- `RELWORX_BASE_URL=https://payments.relworx.com/api` (optional; this is the default).

The webhook URL must exactly match the URL registered with Relworx, including its path and trailing-slash choice. Configure the Relworx business account to use the webhook endpoint above, and add both outbound IP addresses shown by the Fixie proxy to Relworx's authorized-IP list. Rotate any proxy URL or token that was pasted into chat or otherwise exposed before storing it in Railway.

## Payment handling

Checkout creates a pending payment request. The subscription is extended only after the backend verifies the signed webhook and independently checks the Relworx request status, internal/customer references, amount, and currency. If any required secret is missing, the request fails closed and no payment is simulated or marked paid. Pesapal checkout remains selectable only when `PESAPAL_CHECKOUT_ENABLED=true` and keeps its existing callback/IPN integration.

## Admin payouts (withdrawals)

Platform admins can withdraw collected funds from the Relworx wallet to a mobile money number from the SaaS admin **Payouts** page (`/saas/payouts`). Endpoints (platform admin only):

- `GET /api/admin/billing/wallet-balance?currency=UGX` — live wallet balance via `check-wallet-balance`.
- `GET /api/admin/billing/withdrawals` — payout history (latest 100).
- `POST /api/admin/billing/withdrawals` — body `{ amount, msisdn, currency?, networkProvider?, notes? }`; creates a `billing_withdrawals` record and calls `mobile-money/send-payment`.
- `POST /api/admin/billing/withdrawals/:id/check-status` — polls `check-request-status` and settles pending payouts.

The same signed webhook also settles pending withdrawals when the provider reports their status, matched by the payout `reference`.

## Deployment check

Deploy the backend after setting all required Railway variables. Confirm that the Relworx business account is enabled for UGX collections and that Fixie outbound IPs are authorized. Then test with an approved test number/account before directing all customers to live payments. Do not test by entering or committing credentials in the repository.
