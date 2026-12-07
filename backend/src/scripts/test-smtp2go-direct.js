import dotenv from 'dotenv'

dotenv.config()

async function testSMTP2GO() {
  try {
    console.log('Testing SMTP2GO API directly...\n')
    
    const apiKey = process.env.SMTP2GO_API_KEY
    const from = process.env.SMTP2GO_FROM
    
    if (!apiKey) {
      console.error('SMTP2GO_API_KEY not found')
      process.exit(1)
    }
    
    if (!from) {
      console.error('SMTP2GO_FROM not found')
      process.exit(1)
    }
    
    console.log('API Key:', apiKey.substring(0, 20) + '...')
    console.log('From:', from)
    console.log('To: jibusales00@gmail.com\n')
    
    const branding = {
      useCustomBranding: true,
      businessName: 'JibuSales',
      contactEmail: 'support@jibusales.app',
      contactPhone: '+256 700 000 000',
      website: 'https://jibusales.app',
      address: 'Kampala, Uganda',
    }
    
    const customerName = 'Test User'
    const subject = 'Test Email from JibuSales Marketing'
    
    const html = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; background-color: #ffffff; padding: 20px;">
        <!-- Logo Section -->
        <div style="text-align: center; margin-bottom: 24px; padding: 20px; background: linear-gradient(135deg, #1e40af 0%, #3b82f6 100%); border-radius: 8px;">
          <div style="font-size: 32px; font-weight: bold; color: white; letter-spacing: 2px;">JS</div>
          <h1 style="color: white; font-size: 24px; font-weight: bold; margin: 10px 0 0 0;">${branding.businessName || 'JibuSales'}</h1>
        </div>

        <div style="padding: 24px 0;">
          <h1 style="color: #1e40af; font-size: 28px; margin-bottom: 16px;">Hello ${customerName}!</h1>
          <p style="font-size: 16px; line-height: 1.6; color: #374151;">This is a test email from the JibuSales email marketing system. Check out how your marketing emails will look to your business users!</p>

          <!-- Promotional Banner/Flyer -->
          <div style="margin: 32px 0;">
            <a href="https://jibusales.app" style="text-decoration: none; display: block;">
              <div style="background: linear-gradient(135deg, #f59e0b 0%, #d97706 100%); padding: 40px 20px; border-radius: 12px; text-align: center; box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1);">
                <h2 style="color: white; font-size: 24px; margin: 0 0 12px 0;">🎉 Special Offer!</h2>
                <p style="color: white; font-size: 18px; margin: 0;">Click here to view our promotional flyer</p>
                <div style="margin-top: 16px; padding: 12px 24px; background: white; color: #d97706; font-weight: bold; border-radius: 6px; display: inline-block;">View Flyer →</div>
              </div>
            </a>
          </div>

          <!-- Product Image Showcase -->
          <div style="margin: 32px 0;">
            <h3 style="color: #1e40af; font-size: 20px; margin-bottom: 16px;">Featured Products</h3>
            <a href="https://jibusales.app/products" style="text-decoration: none; display: block;">
              <div style="background-color: #f3f4f6; padding: 30px; border-radius: 12px; text-align: center; border: 2px dashed #cbd5e1;">
                <div style="font-size: 48px; margin-bottom: 12px;">📦</div>
                <p style="color: #6b7280; font-size: 16px; margin: 0;">Click to view product catalog</p>
              </div>
            </a>
          </div>

          <!-- Video Section -->
          <div style="margin: 32px 0;">
            <h3 style="color: #1e40af; font-size: 20px; margin-bottom: 16px;">Watch Our Demo</h3>
            <a href="https://jibusales.app/demo" style="text-decoration: none; display: block;">
              <div style="background-color: #1e40af; padding: 40px 20px; border-radius: 12px; text-align: center; position: relative;">
                <div style="font-size: 64px; margin-bottom: 12px;">▶️</div>
                <p style="color: white; font-size: 18px; margin: 0;">Click to watch video demo</p>
                <p style="color: #93c5fd; font-size: 14px; margin-top: 8px;">Duration: 2 minutes</p>
              </div>
            </a>
          </div>

          <p style="font-size: 16px; line-height: 1.6; color: #374151; margin-top: 32px;"><strong>Features tested:</strong></p>
          <ul style="color: #374151; line-height: 1.8;">
            <li>✅ Email delivery via SMTP2GO</li>
            <li>✅ Business branding with logo</li>
            <li>✅ Professional HTML template</li>
            <li>✅ Clickable promotional flyers</li>
            <li>✅ Product image showcases</li>
            <li>✅ Video demo links</li>
            <li>✅ Contact information footer</li>
          </ul>
          <p style="margin-top: 24px; color: #374151;">Best regards,<br><strong>JibuSales Team</strong></p>
        </div>

        <!-- Footer -->
        <div style="margin-top: 32px; padding-top: 20px; border-top: 2px solid #e5e7eb; color: #666; font-size: 12px; line-height: 1.6;">
          <p style="margin: 0 0 12px 0;"><strong>Contact Us:</strong></p>
          ${branding.contactEmail ? `<p style="margin: 4px 0;">Email: <a href="mailto:${branding.contactEmail}" style="color: #1e40af; text-decoration: none; font-weight: 500;">${branding.contactEmail}</a></p>` : ''}
          ${branding.contactPhone ? `<p style="margin: 4px 0;">Phone: ${branding.contactPhone}</p>` : ''}
          ${branding.website ? `<p style="margin: 4px 0;">Website: <a href="${branding.website}" style="color: #1e40af; text-decoration: none; font-weight: 500;">${branding.website}</a></p>` : ''}
          ${branding.address ? `<p style="margin: 4px 0;">Address: ${branding.address}</p>` : ''}
          <p style="margin: 16px 0 0 0; color: #9ca3af; font-size: 11px;">© 2026 ${branding.businessName || 'JibuSales'}. All rights reserved.</p>
        </div>
      </div>
    `
    
    const apiUrl = 'https://eu-api.smtp2go.com/v3/email/send'
    
    const payload = {
      api_key: apiKey,
      to: 'jibusales00@gmail.com',
      sender: from,
      subject: subject,
      html_body: html,
    }
    
    console.log('Sending request to SMTP2GO API...')
    console.log('Payload:', JSON.stringify({ ...payload, api_key: '***' }, null, 2))
    
    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    })
    
    console.log('\nResponse status:', response.status)
    const data = await response.json()
    console.log('Response body:', JSON.stringify(data, null, 2))
    
    if (response.ok && data.data?.succeeded === 1) {
      console.log('\n✅ Email sent successfully!')
      console.log('Email ID:', data.data?.email_id)
      console.log('Request ID:', data.request_id)
      console.log('\nPlease check jibusales00@gmail.com inbox (and spam folder).')
    } else {
      console.log('\n❌ Email failed to send')
      console.log('Error:', data.error || data.message)
    }
    
  } catch (error) {
    console.error('❌ Test failed:', error)
    process.exit(1)
  }
}

testSMTP2GO()
