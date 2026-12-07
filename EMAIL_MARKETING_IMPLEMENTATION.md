# Email Marketing Campaign Implementation

## Overview

This implementation enables business users with CRM access to send email marketing campaigns to their customers. The system includes quota management, payment integration, and admin controls for setting free email quotas and pricing.

## Features Implemented

### 1. Backend API Routes (`backend/src/routes/emailMarketing.js`)

**Email Campaign Management:**
- `GET /api/email-marketing/quota` - Get tenant's email quota and remaining emails
- `GET /api/email-marketing/campaigns` - List all email campaigns
- `GET /api/email-marketing/campaigns/:id` - Get single campaign details
- `POST /api/email-marketing/campaigns` - Create new email campaign
- `PUT /api/email-marketing/campaigns/:id` - Update email campaign
- `DELETE /api/email-marketing/campaigns/:id` - Delete email campaign
- `GET /api/email-marketing/campaigns/:id/preview-recipients` - Preview campaign recipients
- `POST /api/email-marketing/campaigns/:id/send` - Send campaign immediately

**Email Templates:**
- `GET /api/email-marketing/templates` - List email templates
- `POST /api/email-marketing/templates` - Create email template

### 2. Admin Routes (`backend/src/routes/admin.js`)

**Email Quota Management:**
- `GET /api/admin/email-quotas` - List all tenant email quotas
- `PUT /api/admin/email-quotas/:tenantId` - Update tenant email quota
- `GET /api/admin/email-billing` - List email billing records
- `PUT /api/admin/email-pricing` - Update email pricing configuration
- `GET /api/admin/email-marketing-stats` - Get email marketing statistics

### 3. Database Schema (`backend/src/scripts/ensure-email-marketing-schema.js`)

**Tables:**
- `email_campaigns` - Campaign details and statistics
- `email_campaign_recipients` - Individual recipient tracking
- `email_quotas` - Tenant email quotas and usage
- `email_billing_records` - Billing records for paid emails
- `email_templates` - Reusable email templates

### 4. Frontend API (`frontend/src/lib/api.ts`)

Added `emailMarketingApi` with methods for:
- Quota management
- Campaign CRUD operations
- Recipient preview
- Campaign sending
- Template management

## How It Works

### Campaign Creation Flow

1. **User creates campaign draft:**
   - Selects audience segment (all, active, overdue, loyal, inactive)
   - Writes email subject and body
   - Optionally schedules for future delivery

2. **Preview recipients:**
   - System queries customers based on segment criteria
   - Shows estimated recipient count
   - Filters to customers with email addresses

3. **Send campaign:**
   - Checks email quota
   - If within free quota: sends immediately
   - If exceeds quota: requires payment (402 response with cost details)
   - Creates recipient records
   - Sends emails via configured mailer
   - Tracks delivery status (sent, delivered, opened, clicked, bounced)
   - Updates quota and creates billing record if applicable

### Quota System

**Default Configuration:**
- Free quota: 100 emails per month for new tenants
- Rate per email: 50 UGX (~$0.013 USD)
- Currency: UGX (configurable per tenant/region)

**Quota Renewal:**
- Admin can set renewal dates
- Quotas reset automatically on renewal date
- Admin can grant additional free emails

### Payment Integration

When a campaign exceeds the free quota:
1. System calculates cost: `(emails_needed - remaining_quota) × rate_per_email`
2. Returns 402 response with cost details
3. User must complete payment before sending
4. After payment, campaign can be sent
5. Billing record created for tracking

**Current Implementation:**
- Quota check and cost calculation implemented
- Payment gateway integration placeholder (ready for Pesapal/Relworx)
- Billing records created for tracking

## Admin Capabilities

### Quota Management

SaaS admins can:
- View all tenant email quotas
- Update individual tenant quotas
- Set free email allocations
- Configure quota renewal dates
- Add notes for quota adjustments

### Pricing Configuration

Admins can:
- Set rate per email (default: 50 UGX)
- Configure currency (default: UGX)
- View billing records
- Monitor revenue from email marketing

### Statistics Dashboard

Track:
- Total quotas allocated
- Total campaigns sent
- Total emails sent
- Total emails billed
- Total revenue
- Active tenants with email marketing

## Pricing Recommendations for African Market

### Market Analysis

Based on the African SaaS market context (Uganda, Kenya, Nigeria, Ghana, etc.):

**Key Considerations:**
1. **Lower average disposable income** compared to Western markets
2. **Mobile-first economy** with varying internet penetration
3. **Price sensitivity** especially for SMBs
4. **Currency fluctuations** and inflation risks
5. **Competitive landscape** with both local and international providers

### Recommended Pricing Strategy

#### Option 1: Tiered Quota Model (Recommended)

**Free Tier:**
- 100 emails/month included in base subscription
- Suitable for small businesses with < 500 customers
- Helps with onboarding and adoption

**Paid Tiers:**
- **Starter:** 500 emails/month - 10,000 UGX (~$2.70 USD)
- **Growth:** 2,000 emails/month - 30,000 UGX (~$8.10 USD)
- **Business:** 10,000 emails/month - 100,000 UGX (~$27 USD)
- **Enterprise:** Unlimited - Custom pricing

**Pay-as-you-go:**
- 50 UGX per email (~$0.013 USD)
- For businesses with variable needs

#### Option 2: Usage-Based Model

**Base Rate:**
- 30-50 UGX per email (~$0.008-0.013 USD)
- Lower rate for higher volumes
- Volume discounts:
  - 1,000+ emails: 40 UGX/email
  - 5,000+ emails: 35 UGX/email
  - 10,000+ emails: 30 UGX/email

#### Option 3: Subscription Add-on

**Email Marketing Add-on:**
- Basic: 20,000 UGX/month (~$5.40 USD) for 1,000 emails
- Pro: 50,000 UGX/month (~$13.50 USD) for 5,000 emails
- Business: 100,000 UGX/month (~$27 USD) for 15,000 emails

### Country-Specific Recommendations

**Uganda (UGX):**
- Base rate: 50 UGX/email
- Monthly packages: 20,000-100,000 UGX
- Aligns with local spending power

**Kenya (KES):**
- Base rate: 1.5 KES/email (~$0.012 USD)
- Monthly packages: 600-3,000 KES
- Slightly higher due to stronger economy

**Nigeria (NGN):**
- Base rate: 10 NGN/email (~$0.012 USD)
- Monthly packages: 4,000-20,000 NGN
- Account for inflation and market size

**Ghana (GHS):**
- Base rate: 0.15 GHS/email (~$0.013 USD)
- Monthly packages: 60-300 GHS
- Similar to Uganda/Kenya pricing

### Competitive Benchmarking

**Competitor Analysis:**
- Mailchimp: $0.03-0.05 per email (USD)
- SendinBlue: $0.01-0.02 per email (USD)
- Local African providers: Variable, often higher

**Our Advantage:**
- Integrated with CRM (no data export needed)
- Local currency pricing
- Mobile money payment options
- Lower base rate (50 UGX vs $0.03 USD = ~8x cheaper)

### Revenue Projections

**Assumptions:**
- 100 active tenants
- Average 500 emails/month per tenant
- 30% upgrade to paid tiers
- 10% use pay-as-you-go

**Monthly Revenue:**
- Free tier: 0 UGX (included in base subscription)
- Paid tiers: 70 tenants × 40,000 UGX avg = 2,800,000 UGX (~$756 USD)
- Pay-as-you-go: 10 tenants × 25,000 UGX avg = 250,000 UGX (~$67 USD)
- **Total: ~3,050,000 UGX/month (~$823 USD)**

**Annual Revenue:**
- ~36,600,000 UGX (~$9,876 USD)
- Significant upside as tenant base grows

### Implementation Recommendations

**Phase 1 (Current):**
- Free quota system (100 emails/month)
- Pay-as-you-go at 50 UGX/email
- Basic admin controls

**Phase 2 (Next):**
- Implement tiered packages
- Add subscription billing for email marketing
- Volume discounts
- Monthly billing cycle

**Phase 3 (Future):**
- Advanced analytics (open rates, click rates)
- A/B testing
- Automated drip campaigns
- Integration with payment gateways (Pesapal, Relworx)
- Multi-currency support

## Next Steps

### Testing Required

1. **Campaign Creation:**
   - Test creating campaigns with different segments
   - Verify recipient preview accuracy
   - Test draft save and update

2. **Quota System:**
   - Test quota enforcement
   - Verify quota renewal logic
   - Test admin quota updates

3. **Email Sending:**
   - Test actual email delivery
   - Verify tracking (sent, delivered, bounced)
   - Test with various email providers

4. **Payment Flow:**
   - Test 402 response when quota exceeded
   - Integrate with payment gateway
   - Test billing record creation

5. **Admin Panel:**
   - Test quota management
   - Test pricing updates
   - Verify statistics accuracy

### Frontend Integration

**To complete the frontend:**
1. Update CRM marketing tab to use `emailMarketingApi`
2. Add email quota display component
3. Add purchase flow for additional emails
4. Create admin panel for quota management
5. Add campaign analytics dashboard

### Security Considerations

- Rate limiting to prevent abuse
- Email content validation (prevent spam)
- Opt-in consent tracking
- Unsubscribe functionality
- SPF/DKIM authentication for sender reputation

## Files Modified/Created

**Backend:**
- `backend/src/routes/emailMarketing.js` (new)
- `backend/src/routes/admin.js` (updated - added email marketing admin routes)
- `backend/src/app.js` (updated - registered email marketing routes)
- `backend/src/scripts/ensure-email-marketing-schema.js` (existing)

**Frontend:**
- `frontend/src/lib/api.ts` (updated - added emailMarketingApi)

**Documentation:**
- `EMAIL_MARKETING_IMPLEMENTATION.md` (this file)

## Conclusion

This implementation provides a solid foundation for email marketing campaigns with:
- ✅ Campaign CRUD operations
- ✅ Quota management system
- ✅ Payment integration framework
- ✅ Admin controls
- ✅ Billing tracking
- ✅ Scalable architecture

The pricing recommendations are tailored to the African market, with competitive rates that balance affordability with sustainable revenue. The tiered model allows for flexibility while encouraging upgrades from the free tier.
