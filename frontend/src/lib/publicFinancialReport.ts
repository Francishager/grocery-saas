export type PublicFinancialReport = {
  title: string
  period: string
  currency: string
  revenue: number | null
  costOfGoodsSold: number | null
  operatingExpenses: number | null
  cashSales: number | null
  creditSales: number | null
  collections: number | null
  additionalFigures: Array<{ label: string; amount: number }>
  assumptions: string[]
}

export type PublicFinancialReportLine = { label: string; amount: number; basis: string; percent?: boolean }

export const formatPublicReportAmount = (amount: number, currency: string, percent = false) => {
  if (percent) return `${(amount * 100).toFixed(2)}%`
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 2 }).format(amount) }
  catch { return `${currency} ${new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(amount)}` }
}

export function getPublicFinancialReportLines(report: PublicFinancialReport): PublicFinancialReportLine[] {
  const lines: PublicFinancialReportLine[] = []
  if (report.revenue !== null) lines.push({ label: 'Revenue / total sales', amount: report.revenue, basis: 'Figure shared by visitor' })
  if (report.cashSales !== null) lines.push({ label: 'Cash sales', amount: report.cashSales, basis: 'Figure shared by visitor; included in revenue if revenue is a total' })
  if (report.creditSales !== null) lines.push({ label: 'Credit sales', amount: report.creditSales, basis: 'Figure shared by visitor; included in revenue if revenue is a total' })
  if (report.collections !== null) lines.push({ label: 'Receivables collected', amount: report.collections, basis: 'Figure shared by visitor; collections are not new revenue' })
  if (report.costOfGoodsSold !== null) lines.push({ label: 'Cost of goods sold', amount: report.costOfGoodsSold, basis: 'Figure shared by visitor' })
  if (report.operatingExpenses !== null) lines.push({ label: 'Operating expenses', amount: report.operatingExpenses, basis: 'Figure shared by visitor' })

  const grossProfit = report.revenue !== null && report.costOfGoodsSold !== null
    ? report.revenue - report.costOfGoodsSold
    : null
  const operatingProfit = grossProfit !== null && report.operatingExpenses !== null
    ? grossProfit - report.operatingExpenses
    : null
  if (grossProfit !== null) {
    lines.push({ label: 'Gross profit', amount: grossProfit, basis: 'Calculated: revenue - cost of goods sold' })
    if (report.revenue > 0) lines.push({ label: 'Gross margin', amount: grossProfit / report.revenue, basis: 'Calculated: gross profit / revenue', percent: true })
  }
  if (operatingProfit !== null) {
    lines.push({ label: 'Operating profit (before tax and interest)', amount: operatingProfit, basis: 'Calculated: gross profit - operating expenses; excludes costs not supplied' })
    if (report.revenue! > 0) lines.push({ label: 'Operating margin (before tax and interest)', amount: operatingProfit / report.revenue!, basis: 'Calculated: operating profit / revenue', percent: true })
  }
  for (const item of report.additionalFigures) lines.push({ label: item.label, amount: item.amount, basis: 'Figure shared by visitor' })
  return lines
}

export async function downloadPublicFinancialReport(report: PublicFinancialReport, format: 'xlsx' | 'pdf') {
  const lines = getPublicFinancialReportLines(report)
  const safeName = report.title.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 60) || 'business-financial-summary'
  if (format === 'xlsx') {
    const XLSX = await import('xlsx')
    const worksheet = XLSX.utils.aoa_to_sheet([
      [report.title],
      ['Reporting period', report.period],
      ['Currency', report.currency],
      [],
      ['Metric', `Amount / rate (${report.currency})`, 'Basis'],
      ...lines.map(line => [line.label, line.amount, line.basis]),
      [],
      ['Assumptions and limitations'],
      ...(report.assumptions.length ? report.assumptions.map(item => [item]) : [['Only figures explicitly shared by the visitor are included.']]),
      ['This report is based on visitor-entered figures and has not been reconciled to accounting records.'],
    ])
    worksheet['!cols'] = [{ wch: 42 }, { wch: 24 }, { wch: 74 }]
    for (let row = 5; row < 5 + lines.length; row += 1) {
      const line = lines[row - 5]
      const cell = worksheet[`B${row + 1}`]
      if (cell && line.percent) cell.z = '0.00%'
      else if (cell) cell.z = '#,##0.00;[Red](#,##0.00)'
    }
    const workbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Financial summary')
    XLSX.writeFile(workbook, `${safeName}.xlsx`)
    return
  }

  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  pdf.setFontSize(17)
  pdf.text(report.title, 14, 18, { maxWidth: 180 })
  pdf.setFontSize(10)
  pdf.text(`Reporting period: ${report.period}`, 14, 27)
  pdf.text(`Currency: ${report.currency}`, 14, 33)
  autoTable(pdf, {
    startY: 40,
    head: [['Metric', 'Amount', 'Basis']],
    body: lines.map(line => [line.label, formatPublicReportAmount(line.amount, report.currency, line.percent), line.basis]),
    styles: { fontSize: 8, cellPadding: 2.5, overflow: 'linebreak' },
    headStyles: { fillColor: [17, 77, 79] },
    columnStyles: { 0: { cellWidth: 49 }, 1: { cellWidth: 37 }, 2: { cellWidth: 'auto' } },
    margin: { left: 14, right: 14 },
  })
  let y = (pdf as any).lastAutoTable.finalY + 9
  pdf.setFontSize(9)
  pdf.text('Assumptions and limitations', 14, y)
  y += 5
  const notes = [...report.assumptions, 'Based only on figures shared by the visitor; not reconciled to accounting records. Operating profit excludes tax, interest and costs not supplied.']
  for (const note of notes) {
    const wrapped = pdf.splitTextToSize(`- ${note}`, 180)
    if (y + wrapped.length * 4 > 282) { pdf.addPage(); y = 18 }
    pdf.text(wrapped, 14, y)
    y += wrapped.length * 4 + 2
  }
  pdf.save(`${safeName}.pdf`)
}
