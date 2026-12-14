import type { ReceiptPreview } from '@/lib/api'
import { getTenantCurrency } from '@/lib/utils'

/**
 * ESC/POS Thermal Printer Integration via Web Serial and Web Bluetooth APIs
 * 
 * Usage:
 *   const printer = new ThermalPrinter()
 *   await printer.connect()        // Opens browser serial port picker
 *   await printer.print(saleData)  // Sends ESC/POS commands
 *   await printer.disconnect()
 */

const BLUETOOTH_PRINTER_PROFILES = [
  {
    service: '000018f0-0000-1000-8000-00805f9b34fb',
    characteristics: ['00002af1-0000-1000-8000-00805f9b34fb'],
  },
  {
    service: '0000ffe0-0000-1000-8000-00805f9b34fb',
    characteristics: ['0000ffe1-0000-1000-8000-00805f9b34fb'],
  },
  {
    service: '0000ff00-0000-1000-8000-00805f9b34fb',
    characteristics: ['0000ff02-0000-1000-8000-00805f9b34fb', '0000ff01-0000-1000-8000-00805f9b34fb'],
  },
  {
    service: '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
    characteristics: ['6e400002-b5a3-f393-e0a9-e50e24dcca9e'],
  },
  {
    service: '49535343-fe7d-4ae5-8fa9-9fafd205e455',
    characteristics: ['49535343-8841-43f4-a8d4-ecbe34729bb3'],
  },
]

const USB_PRINTER_FILTERS = [
  { classCode: 0x07 },
  { classCode: 0xff },
  { vendorId: 0x04b8 }, // Epson
  { vendorId: 0x0416 },
  { vendorId: 0x0483 },
  { vendorId: 0x04f9 }, // Brother
  { vendorId: 0x067b },
  { vendorId: 0x0fe6 },
  { vendorId: 0x1504 },
  { vendorId: 0x1a86 },
  { vendorId: 0x1fc9 },
]

export class ThermalPrinter {
  private port: any | null = null
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null

  async connect(): Promise<boolean> {
    const serial = getSerialApi()
    if (!serial) {
      throw new Error('Web Serial API not supported in this browser. Use Chrome or Edge.')
    }

    try {
      this.port = await serial.requestPort()
      await this.openPort()
      return true
    } catch (err: any) {
      this.port = null
      this.writer = null
      throw new Error(`Printer connection failed: ${err.message}`)
    }
  }

  async connectToKnownPort(): Promise<boolean> {
    const serial = getSerialApi()
    if (!serial?.getPorts) return false

    const ports = await serial.getPorts()
    if (!ports.length) return false

    try {
      this.port = ports[0]
      await this.openPort()
      return true
    } catch {
      this.port = null
      this.writer = null
      return false
    }
  }

  private async openPort() {
    if (!this.port) throw new Error('No printer port selected')

    if (!this.port.writable) {
      await this.port.open({ baudRate: 9600 })
    }

    if (!this.port.writable) {
      throw new Error('Printer port is not writable')
    }

    this.writer = this.port.writable.getWriter()
  }

  async disconnect() {
    try {
      if (this.writer) {
        this.writer.releaseLock()
        this.writer = null
      }
      if (this.port) {
        await this.port.close()
        this.port = null
      }
    } catch {}
  }

  get connected(): boolean {
    return !!this.writer
  }

  /**
   * Print a receipt using ESC/POS commands from the backend
   */
  async printFromCommands(hexCommands: string[]) {
    if (!this.writer) throw new Error('Printer not connected')

    for (const hex of hexCommands) {
      const bytes = hexToBytes(hex)
      await this.writer.write(bytes)
    }
  }

  /**
   * Print a receipt directly from sale data (no backend needed)
   */
  async printReceipt(data: ReceiptData) {
    if (!this.writer) throw new Error('Printer not connected')

    const cmds: number[] = []

    // Initialize
    cmds.push(0x1b, 0x40)

    // Center align
    cmds.push(0x1b, 0x61, 0x01)

    // Header - business name (double height + bold)
    cmds.push(0x1b, 0x21, 0x30) // Double height + width + bold
    cmds.push(...encode(data.businessName))
    cmds.push(0x0a)

    // Reset to normal
    cmds.push(0x1b, 0x21, 0x00)

    if (data.address) {
      cmds.push(...encode(data.address))
      cmds.push(0x0a)
    }
    if (data.phone) {
      cmds.push(...encode(`Tel: ${data.phone}`))
      cmds.push(0x0a)
    }
    cmds.push(0x0a)

    // Left align
    cmds.push(0x1b, 0x61, 0x00)

    // Receipt info
    cmds.push(...encode(`Receipt: ${data.receiptNo}`))
    cmds.push(0x0a)
    cmds.push(...encode(`Date: ${data.date}`))
    cmds.push(0x0a)
    cmds.push(...encode(`Cashier: ${data.cashier}`))
    cmds.push(0x0a)
    cmds.push(...encode(`Payment: ${data.paymentMethod.toUpperCase()}`))
    cmds.push(0x0a)
    cmds.push(0x0a)

    // Separator
    cmds.push(...encode('--------------------------------'))
    cmds.push(0x0a)

    // Items
    cmds.push(...encode('Item               Qty  Price  Total'))
    cmds.push(0x0a)

    for (const item of data.items) {
      const name = item.name.substring(0, 18).padEnd(18)
      const qty = String(item.qty).padStart(3)
      const price = formatNum(item.price).padStart(6)
      const total = formatNum(item.total).padStart(7)
      cmds.push(...encode(`${name}${qty}${price}${total}`))
      cmds.push(0x0a)
    }

    cmds.push(...encode('--------------------------------'))
    cmds.push(0x0a)

    // Totals
    cmds.push(...encode(`Subtotal:${formatNum(data.subtotal).padStart(27)}`))
    cmds.push(0x0a)
    if (data.discount > 0) {
      cmds.push(...encode(`Discount:${formatNum(data.discount).padStart(26)}`))
      cmds.push(0x0a)
    }
    if (data.tax > 0) {
      cmds.push(...encode(`Tax:${formatNum(data.tax).padStart(30)}`))
      cmds.push(0x0a)
    }

    // Total - bold + double height
    cmds.push(0x1b, 0x21, 0x30)
    cmds.push(...encode(`TOTAL:${formatNum(data.total).padStart(28)}`))
    cmds.push(0x0a)
    cmds.push(0x1b, 0x21, 0x00)

    cmds.push(0x0a)

    // Footer - center
    cmds.push(0x1b, 0x61, 0x01)
    cmds.push(...encode(data.receiptFooter?.trim() || 'Thank you for your purchase!'))
    cmds.push(0x0a)
    cmds.push(...encode('Powered by JibuSales'))
    cmds.push(0x0a)

    // Feed and cut
    cmds.push(0x0a, 0x0a, 0x0a, 0x0a)
    cmds.push(0x1d, 0x56, 0x00) // Full cut

    await this.writer.write(new Uint8Array(cmds))
  }
}

export class UsbThermalPrinter {
  private device: any | null = null
  private interfaceNumber: number | null = null
  private endpointNumber: number | null = null
  private packetSize = 64

  async connect(): Promise<boolean> {
    const usb = getUsbApi()
    if (!usb) {
      throw new Error('USB printer access is not supported in this browser.')
    }

    try {
      this.device = await requestUsbPrinterDevice(usb)
      await this.openDevice(this.device)
      return true
    } catch (err: any) {
      await this.disconnect()
      throw new Error(`USB printer connection failed: ${err?.message || 'permission denied'}`)
    }
  }

  async connectToKnownDevice(): Promise<boolean> {
    const usb = getUsbApi()
    if (!usb?.getDevices) return false

    const devices = await usb.getDevices()
    for (const device of devices) {
      try {
        this.device = device
        await this.openDevice(device)
        return true
      } catch {
        await this.disconnect()
      }
    }

    return false
  }

  private async openDevice(device: any) {
    if (!device.opened) {
      await device.open()
    }

    const candidates = findUsbOutEndpointCandidates(device)
    if (!candidates.length) {
      throw new Error('No writable USB printer endpoint found')
    }

    let lastError: any = null
    for (const candidate of candidates) {
      let claimed = false
      try {
        if (!device.configuration || device.configuration.configurationValue !== candidate.configurationValue) {
          await device.selectConfiguration(candidate.configurationValue)
        }

        if (device.isKernelDriverActive) {
          try {
            if (await device.isKernelDriverActive(candidate.interfaceNumber)) {
              await device.detachKernelDriver(candidate.interfaceNumber)
            }
          } catch {}
        }

        await device.claimInterface(candidate.interfaceNumber)
        claimed = true

        if (candidate.alternateSetting && candidate.alternateSetting !== 0 && device.selectAlternateInterface) {
          await device.selectAlternateInterface(candidate.interfaceNumber, candidate.alternateSetting)
        }

        this.interfaceNumber = candidate.interfaceNumber
        this.endpointNumber = candidate.endpointNumber
        this.packetSize = candidate.packetSize || 64
        return
      } catch (error: any) {
        lastError = error
        if (claimed) {
          try {
            await device.releaseInterface(candidate.interfaceNumber)
          } catch {}
        }
      }
    }

    throw new Error(`Unable to open a writable USB printer interface: ${lastError?.message || 'access denied'}`)
  }

  async disconnect() {
    try {
      if (this.device && this.interfaceNumber !== null) {
        await this.device.releaseInterface(this.interfaceNumber)
      }
      if (this.device?.opened) {
        await this.device.close()
      }
    } catch {
    } finally {
      this.device = null
      this.interfaceNumber = null
      this.endpointNumber = null
    }
  }

  get connected(): boolean {
    return !!this.device && this.endpointNumber !== null
  }

  async printFromCommands(hexCommands: string[]) {
    if (!this.device || this.endpointNumber === null) throw new Error('USB printer not connected')

    for (const hex of hexCommands) {
      const bytes = hexToBytes(hex)
      for (const chunk of chunkBytes(bytes, this.packetSize)) {
        const result = await this.device.transferOut(this.endpointNumber, chunk)
        if (result?.status && result.status !== 'ok') {
          throw new Error(`USB printer write failed: ${result.status}`)
        }
        await wait(5)
      }
    }
  }
}

export class BluetoothThermalPrinter {
  private device: any | null = null
  private characteristic: any | null = null

  async connect(): Promise<boolean> {
    const bluetooth = getBluetoothApi()
    if (!bluetooth) {
      throw new Error('Web Bluetooth API not supported in this browser. Use Chrome or Edge.')
    }

    this.device = await bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: BLUETOOTH_PRINTER_PROFILES.map((profile) => profile.service),
    })
    await this.openDevice(this.device)
    return true
  }

  async connectToKnownDevice(): Promise<boolean> {
    const bluetooth = getBluetoothApi()
    if (!bluetooth?.getDevices) return false

    const devices = await bluetooth.getDevices()
    for (const device of devices) {
      try {
        this.device = device
        await this.openDevice(device)
        return true
      } catch {
        this.device = null
        this.characteristic = null
      }
    }

    return false
  }

  private async openDevice(device: any) {
    const server = await device?.gatt?.connect()
    if (!server) throw new Error('Bluetooth printer does not expose a GATT server')

    for (const profile of BLUETOOTH_PRINTER_PROFILES) {
      try {
        const service = await server.getPrimaryService(profile.service)
        for (const characteristicId of profile.characteristics) {
          try {
            const characteristic = await service.getCharacteristic(characteristicId)
            const props = characteristic.properties || {}
            if (props.write || props.writeWithoutResponse || characteristic.writeValue || characteristic.writeValueWithoutResponse) {
              this.characteristic = characteristic
              return
            }
          } catch {}
        }
      } catch {}
    }

    throw new Error('No writable Bluetooth receipt-printer service found')
  }

  async disconnect() {
    try {
      this.characteristic = null
      if (this.device?.gatt?.connected) {
        this.device.gatt.disconnect()
      }
      this.device = null
    } catch {}
  }

  get connected(): boolean {
    return !!this.characteristic
  }

  async printFromCommands(hexCommands: string[]) {
    if (!this.characteristic) throw new Error('Bluetooth printer not connected')

    for (const hex of hexCommands) {
      const bytes = hexToBytes(hex)
      for (const chunk of chunkBytes(bytes, 20)) {
        await writeBluetoothChunk(this.characteristic, chunk)
        await wait(15)
      }
    }
  }
}

function encode(text: string): number[] {
  return Array.from(new TextEncoder().encode(text))
}

function formatNum(n: number): string {
  return (n || 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
}

export function buildEscPosReceiptCommands(receipt: ReceiptPreview): string[] {
  const bytes: number[] = [0x1b, 0x40]
  const text = (value: string) => bytes.push(...encode(value), 0x0a)
  const align = (value: number) => bytes.push(0x1b, 0x61, value)
  const bold = (value: boolean) => bytes.push(0x1b, 0x45, value ? 1 : 0)
  const divider = () => text('--------------------------------')
  const currency = receipt.transactionCurrency || receipt.baseCurrency || receipt.business.currency || getTenantCurrency()

  align(1)
  bold(true)
  text(receipt.business.name || 'Business')
  bold(false)
  for (const detail of [receipt.business.address, receipt.business.phone, receipt.business.email]) {
    if (detail) text(detail)
  }
  divider()
  bold(true)
  text(receipt.documentTitle || 'RECEIPT')
  bold(false)
  text(receipt.receiptNo)
  align(0)
  text(`Date: ${new Date(receipt.createdAt).toLocaleString()}`)
  if (receipt.customerName) text(`Customer: ${receipt.customerName}`)
  if (receipt.cashier && receipt.cashier !== '-') text(`${receipt.cashierLabel || 'Cashier'}: ${receipt.cashier}`)
  if (receipt.paymentMethod) text(`Payment: ${receipt.paymentMethod.toUpperCase()}`)
  divider()

  for (const item of receipt.items || []) {
    for (const part of wrapReceiptText(item.name, 32)) text(part)
    text(`  ${formatNum(item.quantity)} x ${formatNum(item.price)} = ${formatNum(item.total)}`)
  }
  if (receipt.items.length) divider()

  const foreign = currency !== (receipt.baseCurrency || receipt.business.currency || getTenantCurrency())
  const total = foreign ? Number(receipt.foreignTotal ?? receipt.total) : Number(receipt.total)
  text(`${receipt.amountLabel || 'TOTAL'} (${currency}): ${formatNum(total)}`)
  for (const detail of receipt.additionalDetails || []) {
    for (const part of wrapReceiptText(`${detail.label}: ${detail.value}`, 32)) text(part)
  }
  align(1)
  text(receipt.business.receiptFooter?.trim() || 'Thank you for your purchase!')
  text('Powered by JibuSales')
  bytes.push(0x0a, 0x0a, 0x0a, 0x1d, 0x56, 0x00)
  return [bytes.map(byte => byte.toString(16).padStart(2, '0')).join('')]
}

function wrapReceiptText(value: string, width: number): string[] {
  const words = String(value || '').split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let line = ''
  for (const word of words) {
    if (word.length > width) {
      if (line) lines.push(line)
      for (let index = 0; index < word.length; index += width) lines.push(word.slice(index, index + width))
      line = ''
      continue
    }
    const candidate = line ? `${line} ${word}` : word
    if (candidate.length > width) {
      lines.push(line)
      line = word
    } else {
      line = candidate
    }
  }
  if (line) lines.push(line)
  return lines.length ? lines : ['']
}

export interface ReceiptData {
  businessName: string
  address?: string
  phone?: string
  receiptNo: string
  date: string
  cashier: string
  paymentMethod: string
  items: Array<{ name: string; qty: number; price: number; total: number }>
  subtotal: number
  discount: number
  tax: number
  total: number
  receiptFooter?: string
}

/**
 * Check if Web Serial API is available
 */
export function isSerialSupported(): boolean {
  return !!getSerialApi()
}

export function isUsbSupported(): boolean {
  return !!getUsbApi()
}

export function isBluetoothSupported(): boolean {
  return !!getBluetoothApi()
}

export function isThermalPrintingSupported(): boolean {
  return isSerialSupported() || isUsbSupported() || isBluetoothSupported()
}

export function isDirectThermalPrintingAvailable(): boolean {
  return isSerialSupported() || isUsbSupported() || isBluetoothSupported()
}

function getSerialApi(): any | null {
  if (typeof navigator === 'undefined') return null
  return (navigator as any).serial || null
}

function getBluetoothApi(): any | null {
  if (typeof navigator === 'undefined') return null
  return (navigator as any).bluetooth || null
}

function getUsbApi(): any | null {
  if (typeof navigator === 'undefined') return null
  return (navigator as any).usb || null
}

async function requestUsbPrinterDevice(usb: any) {
  try {
    return await usb.requestDevice({ filters: USB_PRINTER_FILTERS })
  } catch (error: any) {
    const message = String(error?.message || '').toLowerCase()
    if (message.includes('filters')) {
      return usb.requestDevice({ filters: [] })
    }
    throw error
  }
}

function findUsbOutEndpointCandidates(device: any): Array<{
  configurationValue: number
  interfaceNumber: number
  alternateSetting: number
  endpointNumber: number
  packetSize: number
  priority: number
}> {
  const configurations = device.configurations?.length
    ? device.configurations
    : device.configuration
      ? [device.configuration]
      : []

  const candidates: Array<{
    configurationValue: number
    interfaceNumber: number
    alternateSetting: number
    endpointNumber: number
    packetSize: number
    priority: number
  }> = []

  for (const configuration of configurations) {
    for (const iface of configuration.interfaces || []) {
      for (const alternate of iface.alternates || []) {
        for (const endpoint of alternate.endpoints || []) {
          if (endpoint.direction !== 'out') continue

          const isPrinterClass = alternate.interfaceClass === 0x07
          const isVendorClass = alternate.interfaceClass === 0xff

          candidates.push({
            configurationValue: configuration.configurationValue || 1,
            interfaceNumber: iface.interfaceNumber,
            alternateSetting: alternate.alternateSetting || 0,
            endpointNumber: endpoint.endpointNumber,
            packetSize: endpoint.packetSize || 64,
            priority: isPrinterClass ? 0 : isVendorClass ? 1 : 2,
          })
        }
      }
    }
  }

  return candidates.sort((a, b) =>
    a.priority - b.priority
    || a.configurationValue - b.configurationValue
    || a.interfaceNumber - b.interfaceNumber
    || a.alternateSetting - b.alternateSetting
  )
}

function hexToBytes(hex: string): Uint8Array {
  return new Uint8Array(
    hex.match(/.{1,2}/g)?.map((byte) => parseInt(byte, 16)) || []
  )
}

function chunkBytes(bytes: Uint8Array, size: number): Uint8Array[] {
  const chunks: Uint8Array[] = []
  for (let index = 0; index < bytes.length; index += size) {
    chunks.push(bytes.slice(index, index + size))
  }
  return chunks
}

async function writeBluetoothChunk(characteristic: any, chunk: Uint8Array) {
  if (characteristic.properties?.writeWithoutResponse && characteristic.writeValueWithoutResponse) {
    await characteristic.writeValueWithoutResponse(chunk)
    return
  }

  if (characteristic.writeValueWithResponse) {
    await characteristic.writeValueWithResponse(chunk)
    return
  }

  await characteristic.writeValue(chunk)
}

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
