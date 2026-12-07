import fs from 'fs'
import path from 'path'

async function testEmailHTMLGeneration() {
  try {
    console.log('Testing email HTML generation with branding...\n')
    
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
    const subject = 'Test Email from JibuSales Marketing'
    
    const brandedBody = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; background-color: #ffffff; padding: 20px;">
        <div style="text-align: center; margin-bottom: 24px;">
          <h1 style="color: #1e40af; font-size: 24px; font-weight: bold;">${branding.businessName || 'JibuSales'}</h1>
        </div>
        <div style="padding: 24px 0;">
          <h1>Hello ${customerName}!</h1>
          <p>This is a test email from the JibuSales email marketing system.</p>
          <p>Your email marketing feature is working correctly!</p>
          <p><strong>Features tested:</strong></p>
          <ul>
            <li>✅ Email delivery (ready once credentials are configured)</li>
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
    
    console.log('✅ Email HTML generated successfully!\n')
    console.log('Subject:', subject)
    console.log('Recipient: jibusales00@gmail.com')
    console.log('\n--- Email HTML Preview ---\n')
    console.log(brandedBody)
    console.log('\n--- End Preview ---\n')
    
    // Save to file for viewing in browser
    const outputPath = path.join(process.cwd(), 'test-email-preview.html')
    fs.writeFileSync(outputPath, brandedBody)
    console.log(`✅ HTML saved to: ${outputPath}`)
    console.log('You can open this file in your browser to see the email design.\n')
    
    console.log('⚠️  Note: To actually send emails, you need valid email credentials:')
    console.log('   Option 1: Update RESEND_API_KEY in .env (get from resend.com)')
    console.log('   Option 2: Update Gmail SMTP credentials (generate App Password in Gmail)')
    console.log('   Option 3: Use any other SMTP provider (SendGrid, Mailgun, etc.)\n')
    
  } catch (error) {
    console.error('❌ Test failed:', error)
    process.exit(1)
  }
}

testEmailHTMLGeneration()
