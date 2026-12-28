import { appConfirm } from '@/lib/appFeedback'
import React, { useState, useEffect } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { useToast } from '@/hooks/use-toast'
import { apiFetch } from '@/lib/api'
import { HRTable, HRColumn } from '@/components/hr/HRTable'
import { Badge } from '@/components/ui/badge'
import { useJWTAuth } from '@/contexts/JWTAuthContext'
import QRCode from 'qrcode'
import { QrCode, Printer } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

interface AttendanceRecord {
  id: string
  employeeId: string
  employeeName: string
  date: string
  checkInTime?: string
  checkOutTime?: string
  lateMinutes: number
  overtimeMinutes: number
  method: string
  status: string
  isApproved: boolean
  approvedBy?: string
}

export default function AttendanceListPage() {
  const { toast } = useToast()
  const { hasPermission, user } = useJWTAuth()
  const [records, setRecords] = useState<AttendanceRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [filters, setFilters] = useState({
    employeeId: '',
    status: 'all',
    fromDate: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
    toDate: new Date().toISOString().split('T')[0],
  })

  const columns: HRColumn[] = [
    {
      key: 'employeeName',
      label: 'Employee',
      sortable: true,
      width: '18%',
    },
    {
      key: 'date',
      label: 'Date',
      sortable: true,
      width: '15%',
      render: (value) => new Date(value).toLocaleDateString(),
    },
    {
      key: 'checkInTime',
      label: 'Check-In',
      width: '12%',
      render: (value) => value ? new Date(value).toLocaleTimeString() : '-',
    },
    {
      key: 'checkOutTime',
      label: 'Check-Out',
      width: '12%',
      render: (value) => value ? new Date(value).toLocaleTimeString() : '-',
    },
    {
      key: 'lateMinutes',
      label: 'Late (min)',
      width: '10%',
      render: (value) => value > 0 ? `${value}m` : '-',
    },
    {
      key: 'overtimeMinutes',
      label: 'Overtime (min)',
      width: '12%',
      render: (value) => value > 0 ? `${value}m` : '-',
    },
    {
      key: 'status',
      label: 'Status',
      width: '12%',
      render: (value) => (
        <Badge variant={value === 'present' ? 'default' : value === 'absent' ? 'destructive' : 'secondary'}>
          {value}
        </Badge>
      ),
    },
    {
      key: 'isApproved',
      label: 'Approved',
      width: '8%',
      render: (value) => value ? 'Yes' : 'No',
    },
  ]
  const isOwner = user?.role === 'owner' || user?.role === 'saas_admin'
  const canApproveAttendance = isOwner || hasPermission('canApproveHRAttendance') || hasPermission(['canRecordHRAttendance', 'canEditHRAttendance', 'canDeleteHRAttendance', 'canImportHRAttendance', 'canConfigureHRAttendance', 'canApproveHRAttendance'])
  const canDeleteAttendance = isOwner || hasPermission('canDeleteHRAttendance') || hasPermission(['canRecordHRAttendance', 'canEditHRAttendance', 'canDeleteHRAttendance', 'canImportHRAttendance', 'canConfigureHRAttendance', 'canApproveHRAttendance'])
  const canGenerateQr = isOwner || hasPermission('canViewHRAttendance') || hasPermission('canConfigureHRAttendance') || hasPermission('canViewHR')
  const [qrOpen, setQrOpen] = useState(false)
  const [qrEmployees, setQrEmployees] = useState<Array<{ id: string; firstName?: string; lastName?: string; employeeNumber?: string }>>([])
  const [qrEmployeeId, setQrEmployeeId] = useState('')
  const [qrBadge, setQrBadge] = useState<{ employeeName: string; employeeNumber?: string; url: string; qrDataUrl: string } | null>(null)
  const [qrLoading, setQrLoading] = useState(false)

  const openQrDialog = async () => {
    setQrOpen(true)
    setQrBadge(null)
    setQrEmployeeId('')
    try {
      const res = await apiFetch('/api/hr/attendance/qr-options')
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.message || 'Could not load employees for QR codes.')
      const rows = Array.isArray(body.data) ? body.data : []
      setQrEmployees(rows)
      setQrEmployeeId(rows[0]?.id || '')
    } catch (error) {
      toast({ title: 'QR codes unavailable', description: (error as Error).message, variant: 'destructive' })
      setQrEmployees([])
    }
  }

  const generateQr = async () => {
    if (!qrEmployeeId) return
    setQrLoading(true)
    try {
      const res = await apiFetch(`/api/hr/attendance/qr/${encodeURIComponent(qrEmployeeId)}`)
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.message || 'Could not create the QR code.')
      const employee = body.data.employee
      const employeeName = [employee.firstName, employee.lastName].filter(Boolean).join(' ') || 'Employee'
      // Error correction level H tolerates ~30% damage; wide margin keeps the
      // quiet zone scanners require; large render keeps print crisp.
      const qrDataUrl = await QRCode.toDataURL(body.data.url, {
        width: 640,
        margin: 4,
        errorCorrectionLevel: 'H',
        color: { dark: '#000000', light: '#ffffff' },
      })
      setQrBadge({ employeeName, employeeNumber: employee.employeeNumber, url: body.data.url, qrDataUrl })
    } catch (error) {
      toast({ title: 'QR code failed', description: (error as Error).message, variant: 'destructive' })
      setQrBadge(null)
    } finally {
      setQrLoading(false)
    }
  }

  const printQrBadge = () => {
    if (!qrBadge) return
    const win = window.open('', '_blank', 'width=520,height=760')
    if (!win) { toast({ title: 'Allow pop-ups to print the QR badge.', variant: 'destructive' }); return }
    const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char] as string))
    win.document.write(`<!doctype html><html><head><title>Check-in QR · ${escapeHtml(qrBadge.employeeName)}</title><style>@page{margin:14mm}body{font-family:Arial,sans-serif;margin:0;padding:20px;text-align:center;color:#000}.badge{border:2px solid #000;border-radius:12px;padding:22px;max-width:340px;margin:0 auto}img{width:280px;height:280px;max-width:100%}h1{font-size:24px;margin:14px 0 4px}p{margin:4px 0;font-size:14px}.num{font-size:16px;font-weight:bold;letter-spacing:.06em}.hint{margin-top:16px;font-size:12px;color:#333}@media print{button{display:none}}</style></head><body><div class="badge"><h1>Staff Check-In</h1><img src="${qrBadge.qrDataUrl}" alt="Employee check-in QR code"/><div class="num">${escapeHtml(qrBadge.employeeNumber || '')}</div><h2 style="font-size:18px;margin:8px 0">${escapeHtml(qrBadge.employeeName)}</h2><p class="hint">Scan with your phone camera and sign in to JibuSales.<br>The same code works for check-in and check-out.</p></div><p class="hint">Powered by JibuSales HR</p><button onclick="window.print()" style="padding:10px 22px;margin-top:12px">Print</button><script>window.onload=()=>window.focus()</script></body></html>`)
    win.document.close()
  }

  const fetchRecords = async () => {
    try {
      setLoading(true)
      const params = new URLSearchParams()
      if (filters.employeeId) params.append('employeeId', filters.employeeId)
      if (filters.status !== 'all') params.append('status', filters.status)
      params.append('fromDate', filters.fromDate)
      params.append('toDate', filters.toDate)
      params.append('limit', '100')

      const res = await apiFetch(`/api/hr/attendance?${params.toString()}`)
      if (res.ok) {
        const data = await res.json()
        const nextRecords = data.records || data.data?.records || data.data || []
        setRecords(Array.isArray(nextRecords) ? nextRecords : [])
      } else {
        toast({ title: 'Error', description: 'Failed to load attendance records', variant: 'destructive' })
      }
    } catch (error) {
      toast({ title: 'Error', description: (error as Error).message, variant: 'destructive' })
    } finally {
      setLoading(false)
    }
  }

  const handleApprove = async (recordId: string) => {
    try {
      const res = await apiFetch(`/api/hr/attendance/${recordId}/approve`, {
        method: 'POST',
      })
      if (res.ok) {
        toast({ title: 'Success', description: 'Attendance approved' })
        fetchRecords()
      } else {
        toast({ title: 'Error', description: 'Failed to approve', variant: 'destructive' })
      }
    } catch (error) {
      toast({ title: 'Error', description: (error as Error).message, variant: 'destructive' })
    }
  }

  const handleDelete = async (recordId: string) => {
    if (!(await appConfirm('Delete this record?'))) return
    try {
      const res = await apiFetch(`/api/hr/attendance/${recordId}`, {
        method: 'DELETE',
      })
      if (res.ok) {
        toast({ title: 'Success', description: 'Record deleted' })
        fetchRecords()
      } else {
        toast({ title: 'Error', description: 'Failed to delete', variant: 'destructive' })
      }
    } catch (error) {
      toast({ title: 'Error', description: (error as Error).message, variant: 'destructive' })
    }
  }

  useEffect(() => {
    fetchRecords()
  }, [filters])

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3">
          <CardTitle>Attendance Records</CardTitle>
          {canGenerateQr && (
            <Button variant="outline" size="sm" onClick={openQrDialog}>
              <QrCode className="mr-2 h-4 w-4" /> Check-in QR Codes
            </Button>
          )}
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div>
              <label className="text-sm font-medium">From Date</label>
              <input
                type="date"
                value={filters.fromDate}
                onChange={(e) => setFilters({ ...filters, fromDate: e.target.value })}
                className="w-full border rounded p-2"
              />
            </div>
            <div>
              <label className="text-sm font-medium">To Date</label>
              <input
                type="date"
                value={filters.toDate}
                onChange={(e) => setFilters({ ...filters, toDate: e.target.value })}
                className="w-full border rounded p-2"
              />
            </div>
            <div>
              <label className="text-sm font-medium">Status</label>
              <select
                value={filters.status}
                onChange={(e) => setFilters({ ...filters, status: e.target.value })}
                className="w-full border rounded p-2"
              >
                <option value="all">All</option>
                <option value="present">Present</option>
                <option value="absent">Absent</option>
                <option value="late">Late</option>
              </select>
            </div>
            <div className="flex items-end">
              <Button onClick={fetchRecords} className="w-full">
                Filter
              </Button>
            </div>
          </div>

          <HRTable
            columns={columns}
            data={records}
            loading={loading}
            actions={[
              {
                label: 'Approve',
                onClick: (row) => handleApprove(row.id),
                visible: (row) => canApproveAttendance && !row.isApproved,
                variant: 'default',
              },
              {
                label: 'Delete',
                onClick: (row) => handleDelete(row.id),
                visible: () => canDeleteAttendance,
                variant: 'destructive',
              },
            ]}
          />
        </CardContent>
      </Card>

      <Dialog open={qrOpen} onOpenChange={setQrOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Employee check-in QR codes</DialogTitle>
            <DialogDescription>
              Generate a scannable badge for an employee. The code opens their attendance page where they can check in or check out — sign-in and location rules still apply.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <label className="text-sm font-medium" htmlFor="qr-employee">Employee</label>
              <select
                id="qr-employee"
                value={qrEmployeeId}
                onChange={(event) => { setQrEmployeeId(event.target.value); setQrBadge(null) }}
                className="mt-1 w-full rounded border p-2"
              >
                {qrEmployees.length === 0 && <option value="">No employees available</option>}
                {qrEmployees.map((employee) => (
                  <option key={employee.id} value={employee.id}>
                    {[employee.employeeNumber, employee.firstName, employee.lastName].filter(Boolean).join(' - ')}
                  </option>
                ))}
              </select>
            </div>
            <Button onClick={generateQr} disabled={!qrEmployeeId || qrLoading} className="w-full">
              {qrLoading ? 'Generating…' : 'Generate QR code'}
            </Button>
            {qrBadge && (
              <div className="space-y-3 rounded-lg border p-4 text-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={qrBadge.qrDataUrl} alt={`Check-in QR code for ${qrBadge.employeeName}`} className="mx-auto w-56 rounded bg-white p-2" />
                <div>
                  <p className="font-semibold">{qrBadge.employeeName}</p>
                  {qrBadge.employeeNumber && <p className="text-sm text-muted-foreground">{qrBadge.employeeNumber}</p>}
                </div>
                <p className="break-all text-xs text-muted-foreground">{qrBadge.url}</p>
                <Button onClick={printQrBadge} variant="outline" className="w-full">
                  <Printer className="mr-2 h-4 w-4" /> Print badge
                </Button>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
