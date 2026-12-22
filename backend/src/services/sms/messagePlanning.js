// GSM extension characters consume two septets.
const gsmBasic = new Set('@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà')
const gsmExtended = new Set('^{}\\[~]|€\f')

export function planSmsText(text) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('Message text is required.')
  const chars = Array.from(text)
  const gsm = chars.every(char => gsmBasic.has(char) || gsmExtended.has(char))
  const units = gsm ? chars.reduce((n, char) => n + (gsmExtended.has(char) ? 2 : 1), 0) : text.length
  const singleLimit = gsm ? 160 : 70
  const segmentLimit = units <= singleLimit ? singleLimit : gsm ? 153 : 67
  let segments = 1, used = 0
  for (const char of chars) {
    const size = gsm ? (gsmExtended.has(char) ? 2 : 1) : char.length
    if (used + size > segmentLimit) { segments++; used = 0 }
    used += size
  }
  return { encoding: gsm ? 'GSM-7' : 'Unicode', units, segments }
}

// Only retry a submission when the provider explicitly confirms it was not accepted.
export function nextSmsAction(status) {
  switch (status) {
    case 'not_accepted': return 'retry'
    case 'accepted':
    case 'delivered': return 'stop'
    case 'unknown': return 'review'
    default: throw new Error('Unknown provider submission status.')
  }
}
