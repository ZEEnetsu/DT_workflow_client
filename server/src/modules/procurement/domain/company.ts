/** Company details printed in every vendor email. */
export const COMPANY = {
  name: 'Denso Tech',
  address: 'Plot No: 272, JLPL Industrial Area, Sector 82, Mohali-140308, Punjab, India.',
  /** The letterhead's address line. */
  letterheadAddress: 'Plot No: 272, JLPL Industrial Area, Sector 82, Mohali 140308, Punjab',
  /** Where vendors deliver; a purchase order's "Deliver to". */
  deliverTo: 'Denso Tech, Plot No: 272, JLPL Industrial Area, Sector 82, Mohali 140308',
  /** Short form for RFQs, which name no delivery address yet. */
  deliverToShort: 'Denso Tech, Mohali',
  gstin: '03AANFD5415D1ZV',
  email: 'info@densotech.in',
  website: 'https://densotech.in',
  footerPlace: 'Denso Tech, Mohali, Punjab, India',
  /** The letterhead phone of MFG (Purchase) emails. */
  mfgPhones: ['+91 7696872936'], // saini sir
  /** The letterhead phone of STD (Purchase) emails. */
  stdPhone: '+91 75089-58518', // garima maam
} as const
