import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const frontend = await readFile(new URL('../src/pages/CRMPage.tsx', import.meta.url), 'utf8')
const backend = await readFile(new URL('../../backend/routes/rentals.js', import.meta.url), 'utf8')

test('CRM lead ownership is editable only through the existing CRM edit permission', () => {
  assert.match(frontend, /canEdit && <Field label="Opportunity owner">/)
  assert.match(frontend, /assignedTo: form\.assignedTo \|\| null/)
  assert.match(frontend, /teamMembers\.find\(member => member\.id === lead\.assignedTo\)/)
})

test('CRM assignees are active business users and branch-bound on reads and writes', () => {
  assert.match(backend, /tenantId: scope\.tenantId, isActive: true/)
  assert.match(backend, /branches: \{ some: \{ branchId: scope\.branchId \} \}/)
  assert.match(backend, /Choose an active team member assigned to this branch\./)
  assert.match(backend, /\["title", "prospectName", "customerId", "contactName", "contactPhone", "contactEmail", "stage", "source", "estimatedValue", "notes", "assignedTo", "nextAction", "nextActionAt"\]/)
})

test('CRM stage age uses persisted stage history with a legacy timestamp fallback', () => {
  assert.match(frontend, /In stage since \{dateLabel\(lead\.stageHistory\?\.\[lead\.stageHistory\.length - 1\]\?\.at \|\| lead\.updatedAt \|\| lead\.createdAt\)\}/)
})

test('CRM Marketing tab imports its settings action icon so the tab can render', () => {
  assert.match(frontend, /import \{[^}]*\bSettings2\b[^}]*\} from 'lucide-react'/)
  assert.match(frontend, /<Settings2 className=/)
})
