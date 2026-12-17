// Shows the on-screen keyboard when editable fields are tapped on touch
// devices (EDC/mPOS terminals and Windows 10/11 touchscreens). On Android the
// keyboard appears automatically on focus; on Windows Chromium browsers the
// VirtualKeyboard API lets us request it explicitly after a touch tap.
// Mouse clicks are ignored so desktop behaviour is unchanged.

const EDITABLE_SELECTOR = [
  'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="file"]):not([type="range"]):not([type="color"]):not([type="image"]):not([type="hidden"])',
  'textarea',
  '[contenteditable]:not([contenteditable="false"])',
].join(',')

interface VirtualKeyboardLike {
  show?: () => void
  overlaysContent?: boolean
}

function editableFrom(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null
  const element = target.closest(EDITABLE_SELECTOR)
  if (!(element instanceof HTMLElement)) return null
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    if (element.disabled || element.readOnly) return null
  }
  if (element.getAttribute('aria-disabled') === 'true') return null
  return element
}

export function installTouchKeyboardAssist() {
  if (typeof window === 'undefined' || typeof PointerEvent === 'undefined') return
  const virtualKeyboard = (navigator as Navigator & { virtualKeyboard?: VirtualKeyboardLike }).virtualKeyboard
  if (!virtualKeyboard || typeof virtualKeyboard.show !== 'function') return

  const showKeyboard = () => {
    try {
      virtualKeyboard.show?.()
    } catch {
      // Keyboard request is best-effort; never break the tap.
    }
  }

  window.addEventListener('pointerup', (event) => {
    if (event.pointerType === 'mouse') return
    const element = editableFrom(event.target)
    if (!element) return
    if (document.activeElement !== element) element.focus()
    showKeyboard()
  }, true)
}
