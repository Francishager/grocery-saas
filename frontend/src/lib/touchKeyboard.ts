// Shows the on-screen keyboard when editable fields are tapped on touch
// devices (EDC/mPOS terminals and Windows 10/11 touchscreens).
//
// Strategy:
//  - Ensure the tapped field is actually focused (covers browsers where the
//    tap does not focus the field, e.g. custom widgets or older WebViews).
//  - When the VirtualKeyboard API is available (Chromium on Windows/Android,
//    secure contexts only) explicitly request the keyboard after the tap.
//  - Also request it when a field receives focus shortly after any touch,
//    which covers label taps and programmatic focus inside freshly opened
//    dialogs/modals — a common POS flow.
//  - Mouse clicks are ignored so desktop behaviour is unchanged.

const EDITABLE_SELECTOR = [
  'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="file"]):not([type="range"]):not([type="color"]):not([type="image"]):not([type="hidden"])',
  'textarea',
  '[contenteditable]:not([contenteditable="false"])',
].join(',')

const FOCUS_AFTER_TOUCH_MS = 1500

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
  if (typeof window === 'undefined' || typeof document === 'undefined') return

  const virtualKeyboard = (navigator as Navigator & { virtualKeyboard?: VirtualKeyboardLike }).virtualKeyboard
  const canRequestKeyboard = typeof virtualKeyboard?.show === 'function'

  let lastTouchAt = 0
  const noteTouch = () => { lastTouchAt = Date.now() }

  const requestKeyboard = () => {
    if (!canRequestKeyboard) return
    try {
      virtualKeyboard.show?.()
    } catch {
      // Keyboard request is best-effort; never break the interaction.
    }
  }

  const handleEditableTap = (target: EventTarget | null) => {
    const element = editableFrom(target)
    if (!element) return
    if (document.activeElement !== element) element.focus()
    requestKeyboard()
  }

  if (typeof PointerEvent !== 'undefined') {
    window.addEventListener('pointerdown', (event) => {
      if (event.pointerType !== 'mouse') noteTouch()
    }, { capture: true, passive: true })
    window.addEventListener('pointerup', (event) => {
      if (event.pointerType === 'mouse') return
      handleEditableTap(event.target)
    }, true)
  }

  // Fallback for browsers without PointerEvent and extra coverage for taps.
  window.addEventListener('touchstart', noteTouch, { capture: true, passive: true })
  window.addEventListener('touchend', (event) => handleEditableTap(event.target), { capture: true, passive: true })

  // Covers label taps and programmatic focus (e.g. autoFocus inside a dialog)
  // that happen right after a touch interaction.
  window.addEventListener('focusin', (event) => {
    if (!canRequestKeyboard) return
    if (Date.now() - lastTouchAt > FOCUS_AFTER_TOUCH_MS) return
    if (editableFrom(event.target)) requestKeyboard()
  }, true)
}
