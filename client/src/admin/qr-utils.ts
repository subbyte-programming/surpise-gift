export function generateStrongPrivateCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const randomValues = new Uint8Array(32)
  globalThis.crypto.getRandomValues(randomValues)
  return Array.from(randomValues, value => alphabet[value & 31]).join('')
}

export function downloadInvitationCardPng(cardSvg: string, fileName: string, onMessage: (message: string) => void) {
  const image = document.createElement('img')
  image.onload = () => {
    const canvas = document.createElement('canvas')
    canvas.width = 1200
    canvas.height = 600
    const context = canvas.getContext('2d')
    if (!context) {
      onMessage('The card PNG could not be rendered in this browser. Download the card SVG instead.')
      return
    }
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    canvas.toBlob(blob => {
      if (!blob) {
        onMessage('The card PNG could not be exported. Download the card SVG instead.')
        return
      }
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = fileName
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    }, 'image/png')
  }
  image.onerror = () => onMessage('The invitation card could not be rendered. Download the card SVG instead.')
  image.src = cardSvg
}

function escapeXml(value: string) {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&apos;'
  })[character] || character)
}

export function createInvitationCardSvg({ recipientName, headline, message, printedDate, qrPng, verificationCode }: {
  recipientName: string
  headline: string
  message: string
  printedDate: string
  qrPng: string
  verificationCode?: string
}) {
  const safeName = escapeXml(recipientName)
  const safeHeadline = escapeXml(headline)
  const safeMessage = escapeXml(message)
  const safeDate = escapeXml(printedDate)
  const safeQr = escapeXml(qrPng)
  const codeGroups = verificationCode?.match(/.{1,4}/g) || []
  const safeCodeLineOne = escapeXml(codeGroups.slice(0, 4).join(' '))
  const safeCodeLineTwo = escapeXml(codeGroups.slice(4, 8).join(' '))
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="600" viewBox="0 0 1200 600">
    <rect width="1200" height="600" rx="34" fill="#fbf8f0"/>
    <rect x="14" y="14" width="1172" height="572" rx="27" fill="none" stroke="#d7c49b" stroke-width="2"/>
    <path d="M840 18 C772 124 889 190 823 291 C778 363 874 443 828 582" fill="none" stroke="#c3a36a" stroke-width="3"/>
    <g fill="none" stroke="#bca477" stroke-width="2" opacity=".8">
      <path d="M42 526 C102 458 96 367 145 298 C177 252 200 209 206 151"/>
      <path d="M97 416 C61 385 56 356 64 335 C94 343 113 368 115 393"/>
      <path d="M125 356 C163 334 178 306 174 282 C144 287 123 310 118 337"/>
      <path d="M155 285 C123 257 119 231 130 210 C157 225 173 249 169 274"/>
      <path d="M177 222 C208 201 219 176 211 154 C184 166 171 189 169 213"/>
      <path d="M82 454 C49 449 30 429 30 408 C56 409 78 425 90 445"/>
      <path d="M51 485 C25 483 9 470 7 452 C29 452 46 463 58 478"/>
      <path d="M198 178 C220 149 224 121 213 102 C190 119 183 146 190 168"/>
      <circle cx="206" cy="112" r="25"/><circle cx="185" cy="128" r="22"/><circle cx="221" cy="137" r="20"/>
      <circle cx="206" cy="129" r="7" fill="#c6a86f"/>
      <path d="M260 180 C245 170 244 150 259 144 C273 140 279 156 260 180Z"/>
      <path d="M275 193 C289 180 309 182 311 197 C313 212 294 216 275 193Z"/>
      <path d="M240 213 C232 196 240 180 255 183 C269 187 263 205 240 213Z"/>
      <path d="M250 232 C269 228 282 240 275 253 C267 265 251 252 250 232Z"/>
      <circle cx="258" cy="207" r="6" fill="#c6a86f"/>
    </g>
    <text x="535" y="205" text-anchor="middle" fill="#9a7a4e" font-family="Georgia,serif" font-size="61" font-style="italic">${safeName}</text>
    <text x="535" y="255" text-anchor="middle" fill="#897452" font-family="Georgia,serif" font-size="24">&amp;</text>
    <text x="535" y="315" text-anchor="middle" fill="#796748" font-family="Georgia,serif" font-size="28">${safeHeadline}</text>
    ${safeMessage ? `<text x="535" y="359" text-anchor="middle" fill="#8a806e" font-family="Georgia,serif" font-size="17">${safeMessage}</text>` : ''}
    <path d="M400 405 H475 M595 405 H670" stroke="#c6aa75" stroke-width="1"/>
    <text x="535" y="411" text-anchor="middle" fill="#9a8055" font-family="Georgia,serif" font-size="16" letter-spacing="5">${safeDate}</text>
    <path d="M505 451 C517 435 535 445 535 458 C535 445 553 435 565 451 C578 468 553 483 535 496 C517 483 492 468 505 451Z" fill="none" stroke="#b59862" stroke-width="2"/>
    <path d="M963 162 C975 148 991 157 991 169 C991 157 1007 148 1019 162 C1032 178 1008 193 991 205 C974 193 950 178 963 162Z" fill="none" stroke="#b59862" stroke-width="2"/>
    <rect x="920" y="225" width="210" height="210" rx="8" fill="#fff" stroke="#bca477" stroke-width="2"/>
    <image href="${safeQr}" x="930" y="235" width="190" height="190" preserveAspectRatio="xMidYMid meet"/>
    ${verificationCode ? `<text x="1025" y="462" text-anchor="middle" fill="#8a7651" font-family="Arial,sans-serif" font-size="10" letter-spacing="1.5">PRIVATE ACCESS CODE</text>
    <text x="1025" y="480" text-anchor="middle" fill="#594936" font-family="monospace" font-size="14">${safeCodeLineOne}</text>
    <text x="1025" y="499" text-anchor="middle" fill="#594936" font-family="monospace" font-size="14">${safeCodeLineTwo}</text>` : ''}
    <path d="M960 518 C988 532 1018 532 1046 518" fill="none" stroke="#bca477" stroke-width="2"/>
    <text x="1003" y="552" text-anchor="middle" fill="#8a7651" font-family="Georgia,serif" font-size="15">A little surprise awaits</text>
  </svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}
