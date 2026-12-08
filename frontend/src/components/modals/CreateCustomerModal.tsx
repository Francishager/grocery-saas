import { appConfirm } from '@/lib/appFeedback'
import React, { useEffect, useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { useToast } from '@/hooks/use-toast'
import { useFeatureAccess } from '@/services/featureAccessService'
import { apiFetch, branchesApi, customerGroupsApi, type BranchOption, type CustomerGroup } from '@/lib/api'
import { useJWTAuth } from '@/contexts/JWTAuthContext'
import { defaultBranchId } from '@/lib/branchSelection'

interface Customer {
  id: string
  name: string
  email?: string
  maskedEmail?: string
  phone?: string
  alternatePhone?: string
  maskedPhone?: string
  address?: string
  maskedAddress?: string
  maskedNotes?: string
  creditLimit: number
  balance: number
  openingBalance?: number
  openingBalanceType?: 'debit' | 'credit'
  openingBalanceDate?: string | null
  openingBalanceNote?: string
  status: 'active' | 'inactive' | 'blocked'
  trustScore: number
  notes?: string
  branchId?: string | null
  branch?: BranchOption | null
  groupId?: string | null
  groupName?: string | null
  emailConsent?: boolean | null
  emailConsentAt?: string | null
}

interface CreateCustomerModalProps {
  isOpen: boolean
  onClose: () => void
  onSuccess: (customer: Customer) => void
  initialData?: Partial<Customer>
}

const todayInputDate = () => new Date().toISOString().slice(0, 10)
const openingBalanceRoles = ['owner', 'admin', 'saas_admin', 'platform_admin', 'super_admin']

export default function CreateCustomerModal({ isOpen, onClose, onSuccess, initialData }: CreateCustomerModalProps) {
  const { isFeatureEnabled } = useFeatureAccess()
  const { user, hasPermission } = useJWTAuth()
  const { toast } = useToast()
  const canManageCustomers = hasPermission('canCreateCustomer') || hasPermission('canViewCustomer') || hasPermission('canCreateSale') || hasPermission('canViewSale')
  const canManageOpeningBalances = Boolean(
    user && (openingBalanceRoles.includes(user.role) || user.permissions?.includes('*'))
  )
  const canViewCustomerPhone = hasPermission('canViewCustomerPhone')
  const canViewCustomerEmail = hasPermission('canViewCustomerEmail')
  const canViewCustomerAddress = hasPermission('canViewCustomerAddress')
  const canSetCustomerCreditLimit = isFeatureEnabled('customers.credit_limits') && (
    initialData?.id ? hasPermission('canEditCustomerCreditLimit') : hasPermission('canCreateCustomerCreditLimit')
  )
  const canViewCustomerNotes = hasPermission('canViewCustomerNotes')
  const groupsEnabled = isFeatureEnabled('customers.groups')
  
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    phone: '',
    alternatePhone: '',
    address: '',
    creditLimit: 0,
    openingBalance: 0,
    openingBalanceType: 'debit' as 'debit' | 'credit',
    openingBalanceDate: todayInputDate(),
    openingBalanceNote: '',
    walletEnabled: false,
    notes: '',
    branchId: '',
    groupId: '',
    emailConsent: false,
    ...initialData
  })
  
  const [branches, setBranches] = useState<BranchOption[]>([])
  const [groups, setGroups] = useState<CustomerGroup[]>([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!isOpen) return

    setFormData({
      name: '',
      email: '',
      phone: '',
      alternatePhone: '',
      address: '',
      creditLimit: 0,
      notes: '',
      ...initialData,
      openingBalance: Math.abs(Number(initialData?.openingBalance ?? 0)),
      openingBalanceType: initialData?.openingBalanceType || (Number(initialData?.openingBalance || 0) < 0 ? 'credit' : 'debit'),
      openingBalanceDate: initialData?.openingBalanceDate ? String(initialData.openingBalanceDate).slice(0, 10) : todayInputDate(),
      openingBalanceNote: initialData?.openingBalanceNote || '',
      walletEnabled: false,
      branchId: initialData?.branchId || initialData?.branch?.id || defaultBranchId(user, branches),
      groupId: initialData?.groupId || '',
      emailConsent: initialData?.emailConsent === true,
    })
  }, [isOpen, initialData])

  useEffect(() => {
    if (!isOpen || !canManageCustomers) {
      setBranches([])
      return
    }

    branchesApi.active()
      .then((data) => {
        setBranches(data)
        setFormData((prev) => ({ ...prev, branchId: prev.branchId || defaultBranchId(user, data) }))
      })
      .catch((error) => {
        console.error('Failed to load branches:', error)
        toast({
          title: 'Branches unavailable',
          description: 'Refresh and try again before saving this customer.',
          variant: 'destructive'
        })
      })
  }, [isOpen, canManageCustomers, toast])

  useEffect(() => {
    if (!isOpen || !groupsEnabled || !canManageCustomers) {
      setGroups([])
      return
    }
    customerGroupsApi.list()
      .then((data) => setGroups((data?.groups || []).filter((group) => group.isActive !== false)))
      .catch(() => setGroups([]))
  }, [isOpen, groupsEnabled, canManageCustomers])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    
    if (!isFeatureEnabled('customers')) {
      toast({
        title: 'Feature Not Available',
        description: 'Customer management is not available in your current plan',
        variant: 'destructive'
      })
      return
    }

    setLoading(true)
    
    try {
      if (canManageCustomers && branches.length === 0) {
        throw new Error('Create an active branch before adding customers')
      }

      if (canManageCustomers && !formData.branchId) {
        throw new Error('Select the branch this customer belongs to')
      }

      const url = initialData?.id 
        ? `/api/receivables/customers/${initialData.id}`
        : '/api/receivables/customers'
      const openingBalanceChanged = Boolean(
        initialData?.id &&
        canManageOpeningBalances &&
        Number(formData.openingBalance || 0) !== Math.abs(Number(initialData?.openingBalance || 0))
      )
      if (openingBalanceChanged && !(await appConfirm('Changing this opening balance will adjust the current customer balance. Continue?'))) {
        setLoading(false)
        return
      }
      const payload = {
        name: formData.name,
        status: formData.status,
        branchId: formData.branchId || undefined,
        creditLimit: canSetCustomerCreditLimit ? Number(formData.creditLimit || 0) : undefined,
        phone: !initialData?.id || canViewCustomerPhone ? formData.phone : undefined,
        alternatePhone: !initialData?.id || canViewCustomerPhone ? formData.alternatePhone || null : undefined,
        email: !initialData?.id || canViewCustomerEmail ? formData.email : undefined,
        address: !initialData?.id || canViewCustomerAddress ? formData.address : undefined,
        notes: !initialData?.id || canViewCustomerNotes ? formData.notes : undefined,
        openingBalance: canManageOpeningBalances && !(initialData?.id && formData.openingBalanceType === 'credit') ? Number(formData.openingBalance || 0) : undefined,
        openingBalanceType: canManageOpeningBalances && !initialData?.id ? formData.openingBalanceType : undefined,
        openingBalanceDate: canManageOpeningBalances && !(initialData?.id && formData.openingBalanceType === 'credit') ? formData.openingBalanceDate || null : undefined,
        openingBalanceNote: canManageOpeningBalances ? formData.openingBalanceNote || '' : undefined,
        confirmOpeningBalanceChange: openingBalanceChanged || undefined,
        walletEnabled: !initialData?.id && isFeatureEnabled('customers.wallet') && hasPermission('canActivateCustomerWallet')
          ? Boolean(formData.walletEnabled || (formData.openingBalanceType === 'credit' && Number(formData.openingBalance || 0) > 0))
          : undefined,
        groupId: groupsEnabled ? (formData.groupId || null) : undefined,
        emailConsent: formData.emailConsent === true,
      }
      
      const response = await apiFetch(url, {
        method: initialData?.id ? 'PUT' : 'POST',
        body: JSON.stringify(payload)
      })

      if (!response.ok) {
        const error = await response.json()
        throw new Error(error.error || 'Failed to save customer')
      }

      const customer = await response.json()
      onSuccess(customer)
      onClose()
      
      toast({
        title: 'Success',
        description: `Customer ${initialData?.id ? 'updated' : 'created'} successfully`
      })
      
      // Reset form
      setFormData({
        name: '',
        email: '',
        phone: '',
        alternatePhone: '',
        address: '',
        creditLimit: 0,
        openingBalance: 0,
        openingBalanceType: 'debit',
        openingBalanceDate: todayInputDate(),
        openingBalanceNote: '',
        walletEnabled: false,
        notes: '',
        branchId: defaultBranchId(user, branches),
        groupId: '',
        emailConsent: false,
      })
    } catch (error) {
      toast({
        title: 'Error',
        description: error instanceof Error ? error.message : 'Failed to save customer',
        variant: 'destructive'
      })
    } finally {
      setLoading(false)
    }
  }

  const handleInputChange = (field: string, value: any) => {
    setFormData(prev => ({
      ...prev,
      [field]: value
    }))
  }

  if (!isFeatureEnabled('customers')) {
    return (
      <Dialog open={isOpen} onOpenChange={onClose}>
        <DialogContent className="sm:max-w-[425px]">
          <DialogHeader>
            <DialogTitle>Upgrade Required</DialogTitle>
            <DialogDescription>
              Customer management is not available in your current plan. Upgrade to access this feature.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={onClose}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="sm:max-w-[520px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{initialData?.id ? 'Edit Customer' : 'Add New Customer'}</DialogTitle>
          <DialogDescription>
            {initialData?.id ? 'Update customer information' : 'Add a new customer to your business'}
          </DialogDescription>
        </DialogHeader>
        
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="name">Name *</Label>
              <Input
                id="name"
                value={formData.name}
                onChange={(e) => handleInputChange('name', e.target.value)}
                placeholder="Enter customer name"
                required
              />
            </div>
            
            <div className="space-y-2">
              <Label htmlFor="phone">Phone</Label>
              {(!initialData?.id || canViewCustomerPhone) ? <Input
                id="phone"
                value={formData.phone}
                onChange={(e) => handleInputChange('phone', e.target.value)}
                placeholder="Enter phone number"
              /> : <Input id="phone" value="" readOnly placeholder={initialData.maskedPhone || '07xxxxxx'} aria-label="Phone number masked by your permissions" />}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              {(!initialData?.id || canViewCustomerEmail) ? <Input
                id="email"
                type="email"
                value={formData.email}
                onChange={(e) => handleInputChange('email', e.target.value)}
                placeholder="Enter email address"
              /> : <Input id="email" value="" readOnly placeholder={initialData.maskedEmail || 'x******@*****'} aria-label="Email masked by your permissions" />}
            </div>
            <div className="space-y-2">
              <Label htmlFor="alternatePhone">Second phone (optional)</Label>
              {(!initialData?.id || canViewCustomerPhone) ? <Input
                id="alternatePhone"
                type="tel"
                value={formData.alternatePhone || ''}
                onChange={(e) => handleInputChange('alternatePhone', e.target.value)}
                placeholder="Enter an alternate contact number"
              /> : <Input id="alternatePhone" value="" readOnly placeholder="Phone restricted" aria-label="Alternate phone masked by your permissions" />}
            </div>
          </div>

          <div className={`grid gap-4 ${canSetCustomerCreditLimit ? 'md:grid-cols-2' : ''}`}>
          {canSetCustomerCreditLimit && <div className="space-y-2">
              <Label htmlFor="creditLimit">Credit limit <span aria-hidden="true">*</span></Label>
              <Input
                id="creditLimit"
                type="number"
                required
                value={formData.creditLimit}
                onChange={(e) => handleInputChange('creditLimit', Number(e.target.value))}
                placeholder="0 for cash/deposit customers"
                min="0"
                step="0.01"
              />
              <p className="text-xs text-muted-foreground">Enter 0 when this customer is not authorized to buy on credit.</p>
            </div>}

          <div className="space-y-2">
            <Label htmlFor="address">Address</Label>
            {(!initialData?.id || canViewCustomerAddress) ? <Textarea
              id="address"
              value={formData.address}
              onChange={(e) => handleInputChange('address', e.target.value)}
              placeholder="Enter customer address"
              rows={2}
            /> : <Textarea id="address" value="" readOnly placeholder={initialData.maskedAddress || '******'} aria-label="Address masked by your permissions" rows={2} />}
          </div>
          </div>

          {canManageOpeningBalances && (
            <div className="rounded-md border p-3 space-y-3">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="space-y-2">
                  <Label htmlFor="openingBalance">Opening balance amount</Label>
                  <Input
                    id="openingBalance"
                    type="number"
                    value={formData.openingBalance}
                    onChange={(e) => handleInputChange('openingBalance', Number(e.target.value))}
                    min="0"
                    step="0.01"
                    placeholder="0"
                    disabled={Boolean(initialData?.id && formData.openingBalanceType === 'credit')}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="openingBalanceType">Balance direction</Label>
                  <Select
                    value={formData.openingBalanceType}
                    onValueChange={(value: 'debit' | 'credit') => {
                      setFormData((prev) => ({ ...prev, openingBalanceType: value, walletEnabled: value === 'credit' ? true : prev.walletEnabled }))
                    }}
                    disabled={Boolean(initialData?.id)}
                  >
                    <SelectTrigger id="openingBalanceType"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="debit">Customer owes business (Debit)</SelectItem>
                      <SelectItem value="credit" disabled={!isFeatureEnabled('customers.wallet') || !hasPermission('canActivateCustomerWallet')}>
                        Customer savings held (Credit)
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="openingBalanceDate">Opening Balance Date</Label>
                  <Input
                    id="openingBalanceDate"
                    type="date"
                    value={formData.openingBalanceDate || ''}
                    onChange={(e) => handleInputChange('openingBalanceDate', e.target.value)}
                    disabled={Boolean(initialData?.id && formData.openingBalanceType === 'credit')}
                  />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                {formData.openingBalanceType === 'credit'
                  ? 'Credit means the business already holds this customer’s money before JibuSales. It becomes a wallet liability, not sales income or cash received today. Customer Wallet must be enabled; the wallet will be opened automatically.'
                  : 'Debit means the customer already owed the business before JibuSales. It increases receivables and does not mean cash was received.'}
              </p>
              {initialData?.id && formData.openingBalanceType === 'credit' && <p className="text-xs text-muted-foreground">This historical savings opening is fixed. Record later savings through wallet deposits or withdrawals so the cash and accounting history remain accurate.</p>}
              <div className="space-y-2">
                <Label htmlFor="openingBalanceNote">Opening Balance Note</Label>
                <Textarea
                  id="openingBalanceNote"
                  value={formData.openingBalanceNote || ''}
                  onChange={(e) => handleInputChange('openingBalanceNote', e.target.value)}
                  placeholder="Optional migration note"
                  rows={2}
                />
              </div>
            </div>
          )}

          {!initialData?.id && formData.openingBalanceType !== 'credit' && isFeatureEnabled('customers.wallet') && hasPermission('canActivateCustomerWallet') && (
            <label className="flex cursor-pointer items-start gap-3 rounded-md border p-3">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 accent-primary"
                checked={Boolean(formData.walletEnabled)}
                onChange={(event) => handleInputChange('walletEnabled', event.target.checked)}
              />
              <span>
                <span className="block text-sm font-medium">Open a customer wallet</span>
                <span className="mt-1 block text-xs text-muted-foreground">Accept deposits separately from invoice payments and track the customer’s available funds.</span>
              </span>
            </label>
          )}

          {groupsEnabled && canManageCustomers && (
            <div className="space-y-2">
              <Label htmlFor="customerGroup">Customer group</Label>
              <Select
                value={formData.groupId || 'none'}
                onValueChange={(value) => handleInputChange('groupId', value === 'none' ? '' : value)}
              >
                <SelectTrigger id="customerGroup">
                  <SelectValue placeholder="No group (standard pricing)" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No group (standard pricing)</SelectItem>
                  {groups.map((group) => (
                    <SelectItem key={group.id} value={group.id}>{group.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Group members can receive group-specific prices at sale time.</p>
            </div>
          )}

          {(isFeatureEnabled('customers.email_marketing') || isFeatureEnabled('crm')) && canManageCustomers && (
            <label className="flex cursor-pointer items-start gap-3 rounded-md border p-3">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 accent-primary"
                checked={formData.emailConsent === true}
                onChange={(event) => handleInputChange('emailConsent', event.target.checked)}
              />
              <span>
                <span className="block text-sm font-medium">Email marketing consent</span>
                <span className="mt-1 block text-xs text-muted-foreground">Customer agrees to receive marketing emails. Campaigns only go to customers who consented.</span>
              </span>
            </label>
          )}

          {canManageCustomers && (
            <div className="space-y-2">
              <Label htmlFor="customerBranch">Branch *</Label>
              <Select
                value={formData.branchId || ''}
                onValueChange={(value) => handleInputChange('branchId', value)}
                disabled={branches.length === 0 || loading}
              >
                <SelectTrigger id="customerBranch">
                  <SelectValue placeholder={branches.length === 0 ? 'No active branches' : 'Select branch'} />
                </SelectTrigger>
                <SelectContent>
                  {branches.map((branch) => (
                    <SelectItem key={branch.id} value={branch.id}>{branch.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {(!initialData?.id || canViewCustomerNotes) && <div className="space-y-2">
            <Label htmlFor="notes">Notes</Label>
            <Textarea
              id="notes"
              aiWritingField
              value={formData.notes}
              onChange={(e) => handleInputChange('notes', e.target.value)}
              placeholder="Enter any additional notes"
              rows={3}
            />
          </div>}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={loading}>
              {loading ? 'Saving...' : initialData?.id ? 'Update' : 'Create'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
