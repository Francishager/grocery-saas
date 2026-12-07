import dotenv from 'dotenv'
import { sendMail } from '../../mailer.js'

// Load environment variables
dotenv.config()

async function testEmailSend() {
  try {
    console.log('Starting email test...')
    console.log('Using SMTP2GO configuration')
    console.log('Provider:', process.env.EMAIL_PROVIDER)
    console.log('From:', process.env.SMTP2GO_FROM)
    
    // Build branded email with business branding
    const branding = {
      useCustomBranding: true,
      businessName: 'JibuSales',
      contactEmail: 'support@jibusales.app',
      contactPhone: '+256 700 000 000',
      website: 'https://jibusales.app',
      address: 'Kampala, Uganda',
    }
    
    const customerName = 'Test User'
    const subject = 'Test Email from JibuSales Marketing - SMTP2GO'
    
    const brandedBody = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; background-color: #ffffff; padding: 20px;">
        <div style="text-align: center; margin-bottom: 24px;">
          <h1 style="color: #1e40af; font-size: 24px; font-weight: bold;">${branding.businessName || 'JibuSales'}</h1>
        </div>
        <div style="padding: 24px 0;">
          <h1>Hello ${customerName}!</h1>
          <p>This is a test email from the JibuSales email marketing system.</p>
          <p>Your email marketing feature is working correctly with SMTP2GO!</p>
          <p><strong>Features tested:</strong></p>
          <ul>
            <li>✅ Email delivery via SMTP2GO</li>
            <li>✅ Business branding</li>
            <li>✅ Professional HTML template</li>
            <li>✅ Contact information footer</li>
            <li>✅ Personalization with {{name}} placeholder</li>
          </ul>
          <p>Best regards,<br>JibuSales Team</p>
        </div>
        <div style="margin-top: 24px; padding-top: 16px; border-top: 1px solid #e5e7eb; color: #666; font-size: 12px; line-height: 1.5;">
          <p><strong>Contact Us:</strong></p>
          ${branding.contactEmail ? `<p>Email: <a href="mailto:${branding.contactEmail}" style="color: #666; text-decoration: none;">${branding.contactEmail}</a></p>` : ''}
          ${branding.contactPhone ? `<p>Phone: ${branding.contactPhone}</p>` : ''}
          ${branding.website ? `<p>Website: <a href="${branding.website}" style="color: #666; text-decoration: none;">${branding.website}</a></p>` : ''}
          ${branding.address ? `<p>Address: ${branding.address}</p>` : ''}
        </div>
      </div>
    `
    
    // Send the email
    console.log('Sending email to jibusales00@gmail.com via SMTP2GO...')
    const result = await sendMail(
      'jibusales00@gmail.com',
      subject,
      brandedBody
    )
    
    console.log('✅ Email sent successfully to jibusales00@gmail.com!')
    console.log('Message ID:', result?.messageId)
    console.log('Please check your inbox (and spam folder).')
    
  } catch (error) {
    console.error('❌ Email test failed:', error)
    process.exit(1)
  }
}

testEmailSend()
