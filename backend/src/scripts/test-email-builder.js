import dotenv from 'dotenv'

dotenv.config()

async function testEmailBuilder() {
  try {
    console.log('Testing New Email Builder Setup...\n')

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

    // Simulate an email created with the new Email Builder
    const branding = {
      useCustomBranding: true,
      businessName: 'JibuSales',
      contactEmail: 'support@jibusales.app',
      contactPhone: '+256 700 000 000',
      website: 'https://jibusales.app',
      address: 'Kampala, Uganda',
    }

    const customerName = 'Test User'
    const subject = 'Update from JibuSales - New Email Features'

    // This HTML represents what the Email Builder generates
    // Optimized for Primary inbox placement
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; background-color: #ffffff;">
        <!-- Header Section -->
        <div style="background-color: #1e40af; color: #ffffff; font-size: 24px; padding: 20px; text-align: center; font-weight: bold;">
          <h1>JibuSales Update</h1>
        </div>

        <!-- Hero Image Section -->
        <div style="text-align: center; padding: 20px;">
          <img src="https://images.unsplash.com/photo-1556742049-0cfed4f6a45d?w=600&h=300&fit=crop" alt="Update" style="max-width: 100%; height: auto; border-radius: 8px;" />
        </div>

        <!-- Text Content Section -->
        <div style="color: #333333; font-size: 16px; padding: 20px; text-align: left;">
          <h2>Hello ${customerName},</h2>
          <p>I wanted to share some exciting updates about JibuSales. We've recently enhanced our email system with new features.</p>
          <p><strong>What's new:</strong></p>
          <ul>
            <li>✅ Custom headers with images</li>
            <li>✅ Rich text content sections</li>
            <li>✅ Image uploads from Cloudinary</li>
            <li>✅ Video embeds (YouTube, etc.)</li>
            <li>✅ Clickable buttons and CTAs</li>
            <li>✅ Custom styling (colors, fonts, sizes)</li>
            <li>✅ Professional email templates</li>
          </ul>
          <p>These improvements allow you to create more personalized and professional communications with your customers.</p>
        </div>

        <!-- Button Section -->
        <div style="text-align: center; padding: 20px;">
          <a href="https://jibusales.app" style="background-color: #3b82f6; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 4px; display: inline-block; font-weight: bold;">
            View JibuSales
          </a>
        </div>

        <!-- Divider -->
        <div style="padding: 10px;">
          <hr style="border: none; border-top: 1px solid #e5e7eb;" />
        </div>

        <!-- Footer Section -->
        <div style="margin-top: 24px; padding-top: 16px; border-top: 1px solid #e5e7eb; color: #666; font-size: 12px; line-height: 1.5; text-align: center;">
          <p><strong>Contact Us:</strong></p>
          <p>Email: <a href="mailto:${branding.contactEmail}" style="color: #666; text-decoration: none;">${branding.contactEmail}</a></p>
          <p>Phone: ${branding.contactPhone}</p>
          <p>Website: <a href="${branding.website}" style="color: #666; text-decoration: none;">${branding.website}</a></p>
          <p>Address: ${branding.address}</p>
          <p style="margin-top: 16px; color: #9ca3af;">© 2026 ${branding.businessName}. All rights reserved.</p>
        </div>
      </div>
    `

    const apiUrl = 'https://eu-api.smtp2go.com/v3/email/send'

    const payload = {
      api_key: apiKey,
      to: 'jibusales00@gmail.com',
      sender: from,
      sender_name: 'JibuSales', // More recognizable from name
      subject: subject,
      html_body: html,
      headers: {
        'List-Unsubscribe': '<mailto:support@jibusales.app?subject=unsubscribe>',
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        'Precedence': 'bulk',
        'Reply-To': 'support@jibusales.app',
        'X-Priority': '3',
        'X-Mailer': 'JibuSales Email System'
      }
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
      console.log('This email showcases the new Email Builder capabilities!')
    } else {
      console.log('\n❌ Email failed to send')
      console.log('Error:', data.error || data.message)
    }

  } catch (error) {
    console.error('❌ Test failed:', error)
    process.exit(1)
  }
}

testEmailBuilder()
