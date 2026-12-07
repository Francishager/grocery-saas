import prisma from '../db.js'

try {
  // The email sender schema is now managed by Prisma in schema.prisma
  // Run: npx prisma migrate dev --name add_email_sender_schema
  // Or for production: npx prisma migrate deploy

  // This script is kept for backward compatibility but no longer needed
  console.log('Email sender schema is now managed by Prisma migrations.')
  console.log('Run: npx prisma migrate dev --name add_email_sender_schema')
} catch (error) {
  console.error('Error checking email sender schema.', error.code || '')
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
