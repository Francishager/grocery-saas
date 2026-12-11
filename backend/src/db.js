import { PrismaClient } from '@prisma/client'
import 'dotenv/config'
import { extendTenantQueryGuard } from './utils/tenantQueryGuard.js'

const globalForPrisma = globalThis
const resolvedDatabaseUrl =
  process.env.DATABASE_URL ||
  process.env.DATABASE_PUBLIC_URL ||
  process.env.POSTGRES_PRISMA_URL ||
  process.env.POSTGRES_URL

if (resolvedDatabaseUrl && !process.env.DATABASE_URL) {
  process.env.DATABASE_URL = resolvedDatabaseUrl
}

const basePrisma = globalForPrisma.prismaBase ?? new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error'],
  })

if (!globalForPrisma.prismaBase) globalForPrisma.prismaBase = basePrisma

export const prisma = globalForPrisma.prisma ?? extendTenantQueryGuard(basePrisma)
globalForPrisma.prisma = prisma

export default prisma
