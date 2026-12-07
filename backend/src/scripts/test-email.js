import 'dotenv/config'
import { sendMail } from '../../mailer.js'

const testEmail = async () => {
  try {
    const to = 'jibusales00@gmail.com'
    const from = null // Use default sender (noreply@jibusales.app) - keeps it in background
    const subject = 'Transform Your Business with JibuSales - Complete Management Solution'
    const businessName = 'JibuSales'
    const logoUrl = 'https://res.cloudinary.com/dhgcin3oh/image/upload/v1734567890/jibusales-logo.png'
    const contactEmail = 'noreply@jibusales.app'
    const contactPhone = '+256 700 123 456'
    const website = 'https://jibusales.app'
    const customerName = 'Valued Customer'

    const html = `
      <!DOCTYPE html>
      <html lang="en">
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <meta http-equiv="X-UA-Compatible" content="IE=edge">
        <title>Transform Your Business with JibuSales</title>
        <style type="text/css">
          @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap');
          body { margin: 0; padding: 0; font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background-color: #f8fafc; -webkit-font-smoothing: antialiased; }
          .container { max-width: 600px; margin: 0 auto; background-color: #ffffff; }
          .header { background: linear-gradient(135deg, #3b82f6 0%, #1d4ed8 100%); padding: 30px 20px; text-align: center; }
          .logo { max-width: 180px; height: auto; margin-bottom: 15px; }
          .hero { padding: 50px 30px; text-align: center; background-color: #ffffff; }
          .hero h1 { color: #1e293b; font-size: 28px; font-weight: 700; margin: 0 0 15px 0; line-height: 1.3; }
          .hero p { color: #64748b; font-size: 16px; line-height: 1.7; margin: 0 0 30px 0; }
          .cta-button { display: inline-block; background: linear-gradient(135deg, #3b82f6 0%, #1d4ed8 100%); color: #ffffff; padding: 16px 40px; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 16px; box-shadow: 0 4px 6px rgba(59, 130, 246, 0.3); }
          .cta-button:hover { transform: translateY(-2px); box-shadow: 0 6px 12px rgba(59, 130, 246, 0.4); }
          .features { padding: 40px 30px; background-color: #f8fafc; }
          .feature-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; }
          .feature { background-color: #ffffff; padding: 25px; border-radius: 12px; border: 1px solid #e2e8f0; }
          .feature-icon { font-size: 32px; margin-bottom: 15px; }
          .feature h3 { color: #1e293b; font-size: 18px; font-weight: 600; margin: 0 0 10px 0; }
          .feature p { color: #64748b; font-size: 14px; line-height: 1.6; margin: 0; }
          .testimonial { padding: 40px 30px; background-color: #ffffff; text-align: center; }
          .testimonial-quote { font-size: 18px; color: #334155; font-style: italic; line-height: 1.6; margin: 0 0 20px 0; }
          .testimonial-author { color: #64748b; font-size: 14px; font-weight: 500; }
          .stats { padding: 40px 30px; background: linear-gradient(135deg, #3b82f6 0%, #1d4ed8 100%); text-align: center; }
          .stats-grid { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 20px; }
          .stat-item { color: #ffffff; }
          .stat-number { font-size: 36px; font-weight: 700; margin-bottom: 5px; }
          .stat-label { font-size: 14px; opacity: 0.9; }
          .footer { background-color: #1e293b; padding: 40px 30px; text-align: center; }
          .footer-logo { color: #ffffff; font-size: 24px; font-weight: 700; margin-bottom: 20px; }
          .footer-links { color: #94a3b8; font-size: 14px; line-height: 2; margin-bottom: 20px; }
          .footer-links a { color: #94a3b8; text-decoration: none; }
          .footer-links a:hover { color: #ffffff; }
          .footer-copyright { color: #64748b; font-size: 12px; margin-top: 20px; }
          .divider { height: 1px; background-color: #e2e8f0; margin: 0; }
          @media only screen and (max-width: 600px) {
            .feature-grid { grid-template-columns: 1fr; }
            .stats-grid { grid-template-columns: 1fr; }
            .hero h1 { font-size: 24px; }
          }
        </style>
      </head>
      <body>
        <div class="container">
          <!-- Header with Logo -->
          <div class="header">
            <img src="${logoUrl}" alt="${businessName} Logo" class="logo" style="display: block; margin: 0 auto 15px; max-width: 180px; height: auto;">
            <p style="color: #ffffff; font-size: 14px; margin: 0; opacity: 0.9;">Complete Business Management Solution</p>
          </div>

          <!-- Hero Section -->
          <div class="hero">
            <h1>Streamline Your Business Operations</h1>
            <p>Join thousands of businesses already using JibuSales to manage inventory, sales, customers, and more - all in one powerful platform.</p>
            <a href="${website}" class="cta-button">Start Free Trial</a>
            <p style="color: #94a3b8; font-size: 13px; margin-top: 15px;">No credit card required • 14-day free trial</p>
          </div>

          <!-- Features Section -->
          <div class="features">
            <div class="feature-grid">
              <div class="feature">
                <div class="feature-icon">📦</div>
                <h3>Inventory Management</h3>
                <p>Track stock levels, manage suppliers, and automate reordering with real-time insights.</p>
              </div>
              <div class="feature">
                <div class="feature-icon">💰</div>
                <h3>Sales & POS</h3>
                <p>Process sales quickly, accept multiple payment methods, and generate professional receipts.</p>
              </div>
              <div class="feature">
                <div class="feature-icon">👥</div>
                <h3>Customer CRM</h3>
                <p>Build lasting relationships with customer profiles, loyalty programs, and targeted marketing.</p>
              </div>
              <div class="feature">
                <div class="feature-icon">📊</div>
                <h3>Analytics & Reports</h3>
                <p>Make data-driven decisions with comprehensive reports on sales, inventory, and performance.</p>
              </div>
            </div>
          </div>

          <!-- Testimonial -->
          <div class="testimonial">
            <p class="testimonial-quote">"JibuSales transformed how we manage our retail business. Inventory tracking is now effortless, and our sales have increased by 40%."</p>
            <p class="testimonial-author">— Sarah M., Retail Store Owner</p>
          </div>

          <!-- Stats Section -->
          <div class="stats">
            <div class="stats-grid">
              <div class="stat-item">
                <div class="stat-number">5,000+</div>
                <div class="stat-label">Active Businesses</div>
              </div>
              <div class="stat-item">
                <div class="stat-number">2M+</div>
                <div class="stat-label">Transactions Processed</div>
              </div>
              <div class="stat-item">
                <div class="stat-number">98%</div>
                <div class="stat-label">Customer Satisfaction</div>
              </div>
            </div>
          </div>

          <!-- CTA Section -->
          <div style="padding: 50px 30px; text-align: center; background-color: #ffffff;">
            <h2 style="color: #1e293b; font-size: 24px; font-weight: 700; margin: 0 0 15px 0;">Ready to Grow Your Business?</h2>
            <p style="color: #64748b; font-size: 16px; line-height: 1.6; margin: 0 0 30px 0;">Start your free trial today and see the difference JibuSales can make.</p>
            <a href="${website}" class="cta-button">Get Started Now</a>
          </div>

          <!-- Footer -->
          <div class="footer">
            <div class="footer-logo">${businessName}</div>
            <div class="footer-links">
              <a href="${website}">Website</a> ·
              <a href="${website}/features">Features</a> ·
              <a href="${website}/pricing">Pricing</a> ·
              <a href="${website}/contact">Contact</a>
            </div>
            <div style="color: #94a3b8; font-size: 14px; line-height: 1.8; margin-bottom: 20px;">
              <a href="mailto:${contactEmail}" style="color: #94a3b8; text-decoration: none;">${contactEmail}</a> ·
              ${contactPhone}
            </div>
            <div class="footer-copyright">
              © ${new Date().getFullYear()} ${businessName}. All rights reserved.<br>
              <a href="${website}/unsubscribe" style="color: #64748b; text-decoration: none;">Unsubscribe</a> ·
              <a href="${website}/privacy" style="color: #64748b; text-decoration: none;">Privacy Policy</a>
            </div>
          </div>
        </div>
      </body>
      </html>
    `

    console.log('Sending professional marketing email with default sender...')
    console.log(`To: ${to}`)
    console.log(`From: noreply@jibusales.app (default)`)
    console.log(`Subject: ${subject}`)

    const result = await sendMail(to, subject, html, from)

    console.log('✅ Professional marketing email sent successfully!')
    console.log('Message ID:', result.messageId)
    process.exit(0)
  } catch (error) {
    console.error('❌ Failed to send test email:', error.message)
    console.error('Full error:', error)
    process.exit(1)
  }
}

testEmail()
