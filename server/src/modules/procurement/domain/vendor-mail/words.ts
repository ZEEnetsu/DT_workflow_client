const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']
const two = (n: number) => n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`
const three = (n: number) => [n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred` : '', n % 100 ? two(n % 100) : ''].filter(Boolean).join(' ')
/** Indian grouping: crore, lakh, thousand, then hundreds. Amounts of a hundred crore or more repeat the crore group. */
function whole(n: number): string {
  if (n >= 1e9) return `${whole(Math.floor(n / 1e7))} Crore${n % 1e7 ? ` ${whole(n % 1e7)}` : ''}`
  const said = ([[Math.floor(n / 1e7), 'Crore'], [Math.floor(n / 1e5) % 100, 'Lakh'], [Math.floor(n / 1e3) % 100, 'Thousand']] as const).filter(([value]) => value).map(([value, word]) => `${two(value)} ${word}`)
  if (n % 1000) said.push(three(n % 1000))
  return said.join(' ') || 'Zero'
}

/** Indian purchase-order style: "Rupees Twenty Nine Thousand Three Hundred Twenty Two and Fifty Paise Only". */
export const inWords = (paise: number) => `Rupees ${whole(Math.floor(paise / 100))}${paise % 100 ? ` and ${two(paise % 100)} Paise` : ''} Only`
